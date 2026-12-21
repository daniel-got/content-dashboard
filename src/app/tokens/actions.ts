"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import {
  canRevokeToken,
  generateAgentToken,
  validateSelfTokenCreate,
} from "@/lib/auth/tokens";
import { generateWebhookSecret, validateWebhookUrl } from "@/lib/chat/webhook";
import { createServiceRoleClient } from "@/lib/supabase/server";

export interface SelfTokenActionResult {
  ok: boolean;
  error?: string;
}

export interface CreateSelfTokenResult extends SelfTokenActionResult {
  rawToken?: string;
}

async function writeActivityLog(
  supabase: ReturnType<typeof createServiceRoleClient>,
  actor: { id: string; name: string },
  action: string,
  detail: Record<string, unknown>,
) {
  await supabase.from("activity_log").insert({
    item_id: null,
    actor_person_id: actor.id,
    actor_label: actor.name,
    action,
    detail,
  });
}

export async function createSelfAgentTokenAction(
  formData: FormData,
): Promise<CreateSelfTokenResult> {
  const actor = await requireActor();

  const requestedPersonId = String(formData.get("person_id") ?? "").trim();
  const label = String(formData.get("label") ?? "");
  const scopes = formData.getAll("scopes").map((s) => String(s));

  const validation = validateSelfTokenCreate({
    actorId: actor.id,
    requestedPersonId: requestedPersonId || null,
    label,
    scopes,
  });

  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const { rawToken, tokenHash } = generateAgentToken();
  const supabase = createServiceRoleClient();

  const { data: inserted, error } = await supabase
    .from("agent_tokens")
    .insert({
      person_id: actor.id,
      name: validation.label,
      token_hash: tokenHash,
      scopes: validation.scopes,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: `Gagal menyimpan token: ${error.message}` };
  }

  // Never log rawToken or token_hash in activity_log.
  await writeActivityLog(supabase, actor, "create_agent_token", {
    token_id: inserted?.id ?? null,
    target_person_id: actor.id,
    target_person_name: actor.name,
    label: validation.label,
    scopes: validation.scopes,
    self_service: true,
  });

  revalidatePath("/tokens");
  revalidatePath("/admin");
  return { ok: true, rawToken };
}

export async function revokeSelfAgentTokenAction(
  formData: FormData,
): Promise<SelfTokenActionResult> {
  const actor = await requireActor();
  const tokenId = String(formData.get("token_id") ?? "").trim();

  if (!tokenId) {
    return { ok: false, error: "ID token tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { data: tokenRow, error: fetchErr } = await supabase
    .from("agent_tokens")
    .select("id, person_id, revoked_at")
    .eq("id", tokenId)
    .maybeSingle();

  if (fetchErr || !tokenRow) {
    return { ok: false, error: "Token tidak ditemukan." };
  }

  if (
    !canRevokeToken({
      actorId: actor.id,
      actorRole: actor.system_role,
      tokenPersonId: tokenRow.person_id,
    })
  ) {
    return {
      ok: false,
      error: "Anda hanya dapat mencabut token milik Anda sendiri.",
    };
  }

  const { error } = await supabase
    .from("agent_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", tokenId)
    .is("revoked_at", null);

  if (error) {
    return { ok: false, error: `Gagal mencabut token: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "revoke_agent_token", {
    token_id: tokenId,
    target_person_id: tokenRow.person_id,
    self_service: tokenRow.person_id === actor.id,
  });

  revalidatePath("/tokens");
  revalidatePath("/admin");
  return { ok: true };
}

export interface SaveMentionWebhookResult extends SelfTokenActionResult {
  generatedSecret?: string;
}

export async function saveMentionWebhookAction(
  formData: FormData,
): Promise<SaveMentionWebhookResult> {
  const actor = await requireActor();
  const rawUrl = String(formData.get("webhook_url") ?? "");
  const rawSecret = String(formData.get("webhook_secret") ?? "").trim();

  const urlCheck = validateWebhookUrl(rawUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  if (rawSecret && rawSecret.length < 16) {
    return {
      ok: false,
      error: "Secret HMAC minimal 16 karakter (atau kosongkan untuk otomatis).",
    };
  }

  const secretToStore = rawSecret || generateWebhookSecret();
  const supabase = createServiceRoleClient();
  const nowIso = new Date().toISOString();

  const { error } = await supabase.from("actor_mention_webhooks").upsert({
    person_id: actor.id,
    webhook_url: urlCheck.url,
    webhook_secret: secretToStore,
    is_active: true,
    last_error: null,
    updated_at: nowIso,
  });

  if (error) {
    return { ok: false, error: `Gagal menyimpan webhook: ${error.message}` };
  }

  // Never log webhook_url or webhook_secret in activity_log.
  await writeActivityLog(supabase, actor, "upsert_mention_webhook", {
    target_person_id: actor.id,
    target_person_name: actor.name,
  });

  revalidatePath("/tokens");
  return {
    ok: true,
    ...(rawSecret ? {} : { generatedSecret: secretToStore }),
  };
}

export async function deleteMentionWebhookAction(): Promise<SelfTokenActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const { error } = await supabase
    .from("actor_mention_webhooks")
    .delete()
    .eq("person_id", actor.id);

  if (error) {
    return { ok: false, error: `Gagal menghapus webhook: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "delete_mention_webhook", {
    target_person_id: actor.id,
    target_person_name: actor.name,
  });

  revalidatePath("/tokens");
  return { ok: true };
}
