"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/server";

export interface AdminActionResult {
  ok: boolean;
  error?: string;
}

export interface CreateAgentTokenResult extends AdminActionResult {
  rawToken?: string;
}

const ALLOWED_SCOPES = new Set(["read", "write:own-queue", "write:all"]);
const ALLOWED_ROLES = new Set([
  "owner",
  "manager",
  "production",
  "publisher",
  "viewer",
]);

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

export async function toggleLanePauseAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner") {
    return {
      ok: false,
      error: "Hanya Owner yang dapat menjeda atau mengaktifkan kembali lane.",
    };
  }

  const laneCode = String(formData.get("lane_code") ?? "").trim();
  const nextPaused = String(formData.get("next_paused") ?? "") === "true";

  if (!laneCode) {
    return { ok: false, error: "Kode lane tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase
    .from("lanes")
    .update({ is_paused: nextPaused })
    .eq("code", laneCode);

  if (error) {
    return { ok: false, error: `Gagal memperbarui status lane: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "toggle_lane_pause", {
    lane_code: laneCode,
    is_paused: nextPaused,
  });

  revalidatePath("/admin");
  revalidatePath("/");
  revalidatePath("/board");
  return { ok: true };
}

export async function createAgentTokenAction(
  formData: FormData,
): Promise<CreateAgentTokenResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat membuat token agent.",
    };
  }

  const personId = String(formData.get("person_id") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();
  const rawScopes = formData
    .getAll("scopes")
    .map((s) => String(s).trim())
    .filter((s) => ALLOWED_SCOPES.has(s));

  if (!personId || !label) {
    return { ok: false, error: "Person dan label token wajib diisi." };
  }

  if (rawScopes.length === 0) {
    return { ok: false, error: "Pilih minimal satu scope token." };
  }

  if (actor.system_role !== "owner" && rawScopes.includes("write:all")) {
    return {
      ok: false,
      error: "Hanya Owner yang dapat membuat token dengan scope write:all.",
    };
  }

  const supabase = createServiceRoleClient();
  const { data: targetPerson, error: targetErr } = await supabase
    .from("people")
    .select("id, name, system_role")
    .eq("id", personId)
    .maybeSingle();

  if (targetErr || !targetPerson) {
    return { ok: false, error: "Person tujuan tidak ditemukan." };
  }

  if (
    actor.system_role !== "owner" &&
    targetPerson.system_role === "owner"
  ) {
    return {
      ok: false,
      error: "Hanya Owner yang dapat membuat token untuk akun Owner.",
    };
  }

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto
    .createHash("sha256")
    .update(rawToken, "utf8")
    .digest("hex");

  const { data: inserted, error } = await supabase
    .from("agent_tokens")
    .insert({
      person_id: personId,
      label,
      token_hash: tokenHash,
      scopes: rawScopes,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: `Gagal menyimpan token agent: ${error.message}` };
  }

  // Never log raw token or token_hash in activity_log.
  await writeActivityLog(supabase, actor, "create_agent_token", {
    token_id: inserted?.id ?? null,
    target_person_id: personId,
    target_person_name: targetPerson.name,
    label,
    scopes: rawScopes,
  });

  revalidatePath("/admin");
  return { ok: true, rawToken };
}

export async function revokeAgentTokenAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat mencabut token agent.",
    };
  }

  const tokenId = String(formData.get("token_id") ?? "").trim();
  if (!tokenId) {
    return { ok: false, error: "ID token tidak valid." };
  }

  const supabase = createServiceRoleClient();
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
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function updatePersonAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner") {
    return {
      ok: false,
      error: "Hanya Owner yang dapat mengubah role atau status aktif person.",
    };
  }

  const personId = String(formData.get("person_id") ?? "").trim();
  const systemRole = String(formData.get("system_role") ?? "").trim();
  const isActive = String(formData.get("is_active") ?? "") === "true";

  if (!personId || !ALLOWED_ROLES.has(systemRole)) {
    return { ok: false, error: "Data person atau role tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase
    .from("people")
    .update({ system_role: systemRole, is_active: isActive })
    .eq("id", personId);

  if (error) {
    return { ok: false, error: `Gagal memperbarui person: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "update_person", {
    target_person_id: personId,
    system_role: systemRole,
    is_active: isActive,
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function updateLaneQuotaAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat mengubah kuota/slot lane.",
    };
  }

  const laneCode = String(formData.get("lane_code") ?? "").trim();
  const dailyQuotaRaw = String(formData.get("daily_quota") ?? "").trim();
  const publishSlotsRaw = String(formData.get("publish_slots") ?? "").trim();

  if (!laneCode) {
    return { ok: false, error: "Kode lane tidak valid." };
  }

  let dailyQuota: unknown = null;
  let publishSlots: unknown = null;

  try {
    if (dailyQuotaRaw) dailyQuota = JSON.parse(dailyQuotaRaw);
  } catch {
    return { ok: false, error: "Format JSON daily_quota tidak valid." };
  }

  try {
    if (publishSlotsRaw) publishSlots = JSON.parse(publishSlotsRaw);
  } catch {
    return { ok: false, error: "Format JSON publish_slots tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase
    .from("lanes")
    .update({ daily_quota: dailyQuota, publish_slots: publishSlots })
    .eq("code", laneCode);

  if (error) {
    return { ok: false, error: `Gagal memperbarui kuota lane: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "update_lane_quota", {
    lane_code: laneCode,
    daily_quota: dailyQuota,
    publish_slots: publishSlots,
  });

  revalidatePath("/admin");
  revalidatePath("/");
  return { ok: true };
}

export async function createAccountAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat menambah akun tujuan.",
    };
  }

  const platform = String(formData.get("platform") ?? "").trim();
  const handle = String(formData.get("handle") ?? "").trim();
  const displayName = String(formData.get("display_name") ?? "").trim() || null;
  const laneCodesRaw = String(formData.get("lane_codes") ?? "").trim();
  const laneCodes = laneCodesRaw
    ? laneCodesRaw
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
    : [];

  if (!platform || !handle) {
    return { ok: false, error: "Platform dan handle wajib diisi." };
  }

  const supabase = createServiceRoleClient();
  const { data: inserted, error } = await supabase
    .from("accounts")
    .insert({
      platform,
      handle,
      display_name: displayName,
      lane_codes: laneCodes,
      is_active: true,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: `Gagal menambah akun tujuan: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "create_account", {
    account_id: inserted?.id ?? null,
    platform,
    handle,
    lane_codes: laneCodes,
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function toggleAccountActiveAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat mengubah status akun tujuan.",
    };
  }

  const accountId = String(formData.get("account_id") ?? "").trim();
  const nextActive = String(formData.get("next_active") ?? "") === "true";

  if (!accountId) {
    return { ok: false, error: "ID akun tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase
    .from("accounts")
    .update({ is_active: nextActive })
    .eq("id", accountId);

  if (error) {
    return { ok: false, error: `Gagal memperbarui status akun: ${error.message}` };
  }

  await writeActivityLog(supabase, actor, "toggle_account_active", {
    account_id: accountId,
    is_active: nextActive,
  });

  revalidatePath("/admin");
  return { ok: true };
}
