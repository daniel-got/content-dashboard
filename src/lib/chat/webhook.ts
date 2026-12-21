import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const WEBHOOK_SIGNATURE_PREFIX = "sha256=";
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_TIMEOUT_MS = 5000;
const RETRY_DELAYS_MS = [200, 500];

export interface MentionWebhookPayload {
  event: "chat.mention";
  mention_id: string;
  message_id: string;
  channel_id: string;
  channel_name: string | null;
  mentioned_person_id: string;
  author_name: string | null;
  body: string;
  created_at: string;
}

export interface DispatchMentionItem {
  id: string;
  message_id: string;
  mentioned_person_id: string;
  channel_id: string;
  channel_name?: string | null;
  author_name?: string | null;
  body: string;
  created_at: string;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`;
}

export function validateWebhookUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "URL webhook wajib diisi." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Format URL webhook tidak valid." };
  }

  const isHttps = parsed.protocol === "https:";
  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");

  if (!isHttps && !isLocalHttp) {
    return {
      ok: false,
      error: "URL webhook harus menggunakan HTTPS (atau http://localhost untuk pengujian lokal).",
    };
  }

  return { ok: true, url: parsed.toString() };
}

export function signWebhookPayload(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  return `${WEBHOOK_SIGNATURE_PREFIX}${digest}`;
}

export function verifyWebhookSignature(
  secret: string,
  timestamp: string | null,
  rawBody: string,
  signatureHeader: string | null,
  options?: { maxSkewSeconds?: number; nowMs?: number },
): { ok: true } | { ok: false; reason: string } {
  if (!secret || !timestamp || !signatureHeader) {
    return { ok: false, reason: "MISSING_HEADERS" };
  }

  if (!signatureHeader.startsWith(WEBHOOK_SIGNATURE_PREFIX)) {
    return { ok: false, reason: "INVALID_PREFIX" };
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) {
    return { ok: false, reason: "INVALID_TIMESTAMP" };
  }

  const maxSkew = options?.maxSkewSeconds ?? 300;
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - tsNum) > maxSkew) {
    return { ok: false, reason: "TIMESTAMP_OUT_OF_RANGE" };
  }

  const expected = signWebhookPayload(secret, timestamp, rawBody);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader, "utf8");

  if (expectedBuf.length !== actualBuf.length) {
    return { ok: false, reason: "SIGNATURE_MISMATCH" };
  }

  if (!timingSafeEqual(expectedBuf, actualBuf)) {
    return { ok: false, reason: "SIGNATURE_MISMATCH" };
  }

  return { ok: true };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface DispatchOptions {
  maxRetries?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Dispatches optional per-actor mention webhooks with HMAC-SHA256 signature,
 * DB-level mention_id deduplication, and bounded retries.
 */
export async function dispatchMentionWebhooks(
  supabase: SupabaseClient,
  mentions: DispatchMentionItem[],
  options?: DispatchOptions,
): Promise<{ delivered: number; skipped: number; failed: number }> {
  if (mentions.length === 0) {
    return { delivered: 0, skipped: 0, failed: 0 };
  }

  const personIds = Array.from(new Set(mentions.map((m) => m.mentioned_person_id)));
  const { data: hooks, error: hookErr } = await supabase
    .from("actor_mention_webhooks")
    .select("person_id, webhook_url, webhook_secret, is_active")
    .in("person_id", personIds)
    .eq("is_active", true);

  if (hookErr || !hooks || hooks.length === 0) {
    return { delivered: 0, skipped: mentions.length, failed: 0 };
  }

  const hookByPerson = new Map(
    hooks.map((h) => [
      h.person_id as string,
      {
        url: h.webhook_url as string,
        secret: h.webhook_secret as string,
      },
    ]),
  );

  const maxRetries = Math.max(1, options?.maxRetries ?? DEFAULT_MAX_RETRIES);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchFn = options?.fetchImpl ?? fetch;

  let delivered = 0;
  let skipped = 0;
  let failed = 0;

  for (const mention of mentions) {
    const hook = hookByPerson.get(mention.mentioned_person_id);
    if (!hook) {
      skipped++;
      continue;
    }

    // DB-level dedupe by mention_id: if already claimed, never send again.
    const { error: claimErr } = await supabase
      .from("mention_webhook_deliveries")
      .insert({
        mention_id: mention.id,
        person_id: mention.mentioned_person_id,
        status: "pending",
        attempts: 0,
      });

    if (claimErr) {
      if (claimErr.code === "23505") {
        skipped++;
        continue;
      }
      console.error("Failed to claim webhook delivery:", claimErr.message);
      failed++;
      continue;
    }

    const payload: MentionWebhookPayload = {
      event: "chat.mention",
      mention_id: mention.id,
      message_id: mention.message_id,
      channel_id: mention.channel_id,
      channel_name: mention.channel_name ?? null,
      mentioned_person_id: mention.mentioned_person_id,
      author_name: mention.author_name ?? null,
      body: mention.body,
      created_at: mention.created_at,
    };
    const rawBody = JSON.stringify(payload);

    let lastStatusCode: number | null = null;
    let lastError: string | null = null;
    let succeeded = false;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      attempts = attempt;
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = signWebhookPayload(hook.secret, timestamp, rawBody);

      try {
        const res = await fetchFn(hook.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Muse-Event": "chat.mention",
            "X-Muse-Mention-Id": mention.id,
            "X-Muse-Timestamp": timestamp,
            "X-Muse-Signature": signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(timeoutMs),
        });

        lastStatusCode = res.status;
        if (res.ok) {
          succeeded = true;
          lastError = null;
          break;
        }
        lastError = `HTTP ${res.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Network error";
      }

      if (attempt < maxRetries) {
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 500);
      }
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from("mention_webhook_deliveries")
      .update({
        status: succeeded ? "delivered" : "failed",
        attempts,
        last_status_code: lastStatusCode,
        last_error: lastError,
        delivered_at: succeeded ? nowIso : null,
        updated_at: nowIso,
      })
      .eq("mention_id", mention.id);

    await supabase
      .from("actor_mention_webhooks")
      .update({
        ...(succeeded ? { last_delivered_at: nowIso, last_error: null } : { last_error: lastError }),
        updated_at: nowIso,
      })
      .eq("person_id", mention.mentioned_person_id);

    if (succeeded) {
      delivered++;
    } else {
      failed++;
    }
  }

  return { delivered, skipped, failed };
}
