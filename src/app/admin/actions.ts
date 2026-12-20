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

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto
    .createHash("sha256")
    .update(rawToken, "utf8")
    .digest("hex");

  const supabase = createServiceRoleClient();
  const { error } = await supabase.from("agent_tokens").insert({
    person_id: personId,
    label,
    token_hash: tokenHash,
    scopes: rawScopes,
  });

  if (error) {
    return { ok: false, error: `Gagal menyimpan token agent: ${error.message}` };
  }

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

  revalidatePath("/admin");
  return { ok: true };
}
