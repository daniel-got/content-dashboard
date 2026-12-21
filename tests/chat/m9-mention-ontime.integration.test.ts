import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dispatchMentionWebhooks,
  generateWebhookSecret,
  verifyWebhookSignature,
} from "@/lib/chat/webhook";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `M9TEST-${Date.now()}`;

function loadEnvLocal(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const vars: Record<string, string> = {};
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    vars[trimmed.slice(0, idx).trim()] = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return vars;
}

const fileEnv = loadEnvLocal();
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const anonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  fileEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY ?? "";

const hasDevEnv =
  supabaseUrl.includes(DEV_PROJECT_REF) && Boolean(serviceRoleKey);

let serverReachable = false;
if (hasDevEnv) {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/chat/channels`);
    serverReachable = res.status > 0;
  } catch {
    serverReachable = false;
  }
}

const canRun = hasDevEnv && serverReachable;

function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeRawToken(): string {
  return `mcos_m9_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M9 Mention Ontime integration tests", () => {
  let supabase: SupabaseClient;
  let kipliId: string;
  let mumunId: string;
  let umumChannelId: string;

  let kipliToken: string;
  let mumunToken: string;

  const createdTokenIds: string[] = [];
  const createdMessageIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];
  let webhookServer: Server | null = null;

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [{ data: people }, { data: channels }] = await Promise.all([
      supabase.from("people").select("id, name").in("name", ["Kipli", "Mumun"]),
      supabase.from("chat_channels").select("id, name").eq("name", "umum"),
    ]);

    const pByName = new Map(
      (people ?? []).map((p) => [p.name as string, p.id as string]),
    );
    kipliId = pByName.get("Kipli")!;
    mumunId = pByName.get("Mumun")!;
    umumChannelId = channels![0].id as string;

    kipliToken = makeRawToken();
    mumunToken = makeRawToken();

    for (const [personId, label, raw] of [
      [kipliId, `${MARKER}-kipli`, kipliToken],
      [mumunId, `${MARKER}-mumun`, mumunToken],
    ] as const) {
      const { data, error } = await supabase
        .from("agent_tokens")
        .insert({
          person_id: personId,
          name: label,
          token_hash: sha256(raw),
          scopes: ["read", "write:own-queue"],
        })
        .select("id")
        .single();
      if (error) throw new Error(`Seed token failed: ${error.message}`);
      createdTokenIds.push(data.id as string);
    }
  });

  afterAll(async () => {
    if (webhookServer) {
      await new Promise<void>((resolveClose) => webhookServer!.close(() => resolveClose()));
    }
    if (mumunId) {
      await supabase.from("actor_mention_webhooks").delete().eq("person_id", mumunId);
    }
    if (createdMessageIds.length > 0) {
      await supabase.from("chat_messages").delete().in("id", createdMessageIds);
    }
    if (createdIdempotencyKeys.length > 0) {
      await supabase
        .from("idempotency_keys")
        .delete()
        .in("key", createdIdempotencyKeys);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
  });

  it("supports ETag/304, cursor pagination, live mention -> idempotent reply -> mark read, and token isolation", async () => {
    // 1. Initial poll gets 200 + ETag
    const poll1 = await fetch(`${BASE_URL}/api/v1/chat/mentions?unread=true`, {
      headers: { Authorization: `Bearer ${mumunToken}` },
    });
    expect(poll1.status).toBe(200);
    const etag1 = poll1.headers.get("etag");
    expect(etag1).toBeTruthy();

    // 2. Second poll with If-None-Match gets 304 Not Modified (empty body)
    const poll304 = await fetch(`${BASE_URL}/api/v1/chat/mentions?unread=true`, {
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "If-None-Match": etag1!,
      },
    });
    expect(poll304.status).toBe(304);
    expect(await poll304.text()).toBe("");

    // 3. Invalid cursor returns 422
    const badCursor = await fetch(
      `${BASE_URL}/api/v1/chat/mentions?unread=true&after=not-a-date`,
      { headers: { Authorization: `Bearer ${mumunToken}` } },
    );
    expect(badCursor.status).toBe(422);

    const beforeMentionIso = new Date(Date.now() - 1000).toISOString();
    const startedAt = Date.now();

    // 4. Kipli mentions @Mumun
    const postRes = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: `@Mumun tolong cek ${MARKER}`,
      }),
    });
    expect(postRes.status).toBe(201);
    const postJson = (await postRes.json()) as { message: { id: string } };
    const mentionMsgId = postJson.message.id;
    createdMessageIds.push(mentionMsgId);

    // 5. Mumun polls with old ETag -> 200 (cache invalidated) and detects mention <60s
    const poll2 = await fetch(
      `${BASE_URL}/api/v1/chat/mentions?unread=true&after=${encodeURIComponent(beforeMentionIso)}`,
      {
        headers: {
          Authorization: `Bearer ${mumunToken}`,
          "If-None-Match": etag1!,
        },
      },
    );
    expect(poll2.status).toBe(200);
    expect(Date.now() - startedAt).toBeLessThan(60_000);
    const poll2Json = (await poll2.json()) as {
      mentions: Array<{ id: string; message_id: string }>;
      next_cursor: string | null;
      count: number;
    };
    const found = poll2Json.mentions.find((m) => m.message_id === mentionMsgId);
    expect(found).toBeTruthy();
    expect(poll2Json.next_cursor).toBeTruthy();

    // 6. Negative: Kipli's token MUST NOT see Mumun's mention or mark it read
    const kipliPoll = await fetch(`${BASE_URL}/api/v1/chat/mentions?unread=true`, {
      headers: { Authorization: `Bearer ${kipliToken}` },
    });
    expect(kipliPoll.status).toBe(200);
    const kipliJson = (await kipliPoll.json()) as {
      mentions: Array<{ id: string }>;
    };
    expect(kipliJson.mentions.some((m) => m.id === found!.id)).toBe(false);

    const kipliReadAttempt = await fetch(
      `${BASE_URL}/api/v1/chat/mentions/${found!.id}/read`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${kipliToken}` },
      },
    );
    expect(kipliReadAttempt.status).toBe(404);

    // 7. Mumun replies with Idempotency-Key; replay returns same message without duplicate
    const idemKey = `reply-mention-${found!.id}`;
    createdIdempotencyKeys.push(idemKey);

    const replyBody = JSON.stringify({
      channel_id: umumChannelId,
      reply_to_id: mentionMsgId,
      body: `Siap @Kipli, diproses (${MARKER})`,
    });

    const reply1 = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: replyBody,
    });
    expect(reply1.status).toBe(201);
    const reply1Json = (await reply1.json()) as { message: { id: string } };
    createdMessageIds.push(reply1Json.message.id);

    const reply2 = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: replyBody,
    });
    expect(reply2.status).toBe(201);
    const reply2Json = (await reply2.json()) as { message: { id: string } };
    expect(reply2Json.message.id).toBe(reply1Json.message.id);

    // 8. Mumun marks mention read AFTER reply -> no longer in unread list
    const readRes = await fetch(
      `${BASE_URL}/api/v1/chat/mentions/${found!.id}/read`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${mumunToken}` },
      },
    );
    expect(readRes.status).toBe(200);

    const pollAfterRead = await fetch(
      `${BASE_URL}/api/v1/chat/mentions?unread=true`,
      { headers: { Authorization: `Bearer ${mumunToken}` } },
    );
    const afterJson = (await pollAfterRead.json()) as {
      mentions: Array<{ id: string }>;
    };
    expect(afterJson.mentions.some((m) => m.id === found!.id)).toBe(false);
  }, 20_000);

  it("delivers HMAC-signed webhook with retry and dedupes replay by mention_id", async () => {
    const secret = generateWebhookSecret();
    const received: Array<{
      rawBody: string;
      signature: string | null;
      timestamp: string | null;
      mentionId: string | null;
    }> = [];
    let callCount = 0;

    webhookServer = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        callCount++;
        received.push({
          rawBody: body,
          signature: (req.headers["x-muse-signature"] as string) ?? null,
          timestamp: (req.headers["x-muse-timestamp"] as string) ?? null,
          mentionId: (req.headers["x-muse-mention-id"] as string) ?? null,
        });
        // Fail first attempt to prove bounded retry works
        if (callCount === 1) {
          res.writeHead(500);
          res.end("temporary error");
          return;
        }
        res.writeHead(200);
        res.end("ok");
      });
    });

    await new Promise<void>((resolveListen) => {
      webhookServer!.listen(0, "127.0.0.1", () => resolveListen());
    });
    const port = (webhookServer.address() as AddressInfo).port;
    const webhookUrl = `http://127.0.0.1:${port}/hook`;

    const { error: hookErr } = await supabase.from("actor_mention_webhooks").upsert({
      person_id: mumunId,
      webhook_url: webhookUrl,
      webhook_secret: secret,
      is_active: true,
    });
    expect(hookErr).toBeNull();

    // Post mention to Mumun -> triggers webhook delivery
    const postRes = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: `@Mumun webhook test ${MARKER}`,
      }),
    });
    expect(postRes.status).toBe(201);
    const postJson = (await postRes.json()) as { message: { id: string } };
    createdMessageIds.push(postJson.message.id);

    // Attempt 1 returned 500, attempt 2 returned 200
    expect(callCount).toBe(2);
    const lastDelivery = received[received.length - 1];
    expect(lastDelivery.mentionId).toBeTruthy();

    // Verify valid HMAC signature passes
    expect(
      verifyWebhookSignature(
        secret,
        lastDelivery.timestamp,
        lastDelivery.rawBody,
        lastDelivery.signature,
      ),
    ).toEqual({ ok: true });

    // Negative: wrong secret MUST be rejected
    expect(
      verifyWebhookSignature(
        "whsec_wrong_secret_value",
        lastDelivery.timestamp,
        lastDelivery.rawBody,
        lastDelivery.signature,
      ).ok,
    ).toBe(false);

    // Negative: replay dispatch for same mention_id MUST be deduped (0 extra calls)
    const replayResult = await dispatchMentionWebhooks(supabase, [
      {
        id: lastDelivery.mentionId!,
        message_id: postJson.message.id,
        mentioned_person_id: mumunId,
        channel_id: umumChannelId,
        body: `@Mumun webhook test ${MARKER}`,
        created_at: new Date().toISOString(),
      },
    ]);
    expect(replayResult.skipped).toBe(1);
    expect(replayResult.delivered).toBe(0);
    expect(callCount).toBe(2);
  }, 20_000);

  it("blocks anon access to chat_mentions and actor_mention_webhooks", async () => {
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [{ error: mentionsErr }, { error: hooksErr }] = await Promise.all([
      anonClient.from("chat_mentions").select("id").limit(1),
      anonClient.from("actor_mention_webhooks").select("person_id").limit(1),
    ]);

    expect(mentionsErr).toBeTruthy();
    expect(hooksErr).toBeTruthy();
  });
});
