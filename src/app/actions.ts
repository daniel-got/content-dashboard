"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  executeTransition,
  type ItemStatus,
  type QcDecision,
  type TransitionAssetRef,
  type TransitionContext,
} from "@/lib/domain";
import { emitTransitionSystemMessages } from "@/lib/chat/service";
import { requireActor } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createSsrSupabaseClient } from "@/lib/supabase/ssr";

export async function loginAction(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const nextPath = String(formData.get("next") ?? "/");

  if (!email || !password) {
    return { error: "Email dan kata sandi wajib diisi." };
  }

  const supabase = await createSsrSupabaseClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: "Email atau kata sandi tidak valid." };
  }

  const safeNext = nextPath.startsWith("/") ? nextPath : "/";
  redirect(safeNext);
}

export async function logoutAction(): Promise<void> {
  const supabase = await createSsrSupabaseClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function transitionItemAction(
  formData: FormData,
): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const toStatus = String(formData.get("to_status") ?? "").trim() as ItemStatus;
  const expectedVersionRaw = formData.get("version");
  const expectedVersion = expectedVersionRaw
    ? Number(expectedVersionRaw)
    : undefined;

  if (!itemId || !toStatus) {
    return { ok: false, error: "Data transisi tidak lengkap." };
  }

  const { data: item, error: itemErr } = await supabase
    .from("items")
    .select("*")
    .eq("id", itemId)
    .maybeSingle();

  if (itemErr || !item) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  const [laneRes, campaignRes, assignmentsRes, assetsRes, failedQcRes] =
    await Promise.all([
      supabase
        .from("lanes")
        .select("code, is_paused")
        .eq("code", item.lane_code)
        .single(),
      item.campaign_id
        ? supabase
            .from("campaigns")
            .select("id, requires_product_link")
            .eq("id", item.campaign_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from("item_assignments")
        .select("person_id, role")
        .eq("item_id", item.id),
      supabase
        .from("assets")
        .select("kind, version, is_current, drive_url, provenance_note")
        .eq("item_id", item.id),
      supabase
        .from("qc_reviews")
        .select("asset_version_reviewed")
        .eq("item_id", item.id)
        .in("decision", ["revise", "reject"])
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  const hasPublisherAssigned = (assignmentsRes.data ?? []).some(
    (a) => a.role === "publisher",
  );

  const ctx: TransitionContext = {
    item: {
      id: item.id as string,
      code: item.code as string,
      lane_code: item.lane_code as string,
      status: item.status as ItemStatus,
      previous_status: (item.previous_status as ItemStatus | null) ?? null,
      version: item.version as number,
      variant: item.variant as string | null,
      subtype: item.subtype as string | null,
      parent_item_id: item.parent_item_id as string | null,
      variant_diff_notes: item.variant_diff_notes as string | null,
      current_owner_id: item.current_owner_id as string | null,
      next_action: item.next_action as string | null,
    },
    actor: {
      personId: actor.id,
      role: actor.system_role,
      label: actor.name,
    },
    lane: {
      code: (laneRes.data?.code as string) ?? (item.lane_code as string),
      is_paused: Boolean(laneRes.data?.is_paused),
    },
    campaign: campaignRes.data
      ? {
          id: campaignRes.data.id as string,
          requires_product_link: Boolean(
            campaignRes.data.requires_product_link,
          ),
        }
      : null,
    assets: (assetsRes.data ?? []) as TransitionAssetRef[],
    hasPublisherAssigned,
    lastFailedQcAssetVersion:
      (failedQcRes.data?.asset_version_reviewed as number | null) ?? null,
  };

  const qcDecisionRaw = String(formData.get("qc_decision") ?? "").trim();
  const res = await executeTransition(supabase, ctx, {
    toStatus,
    expectedVersion: Number.isFinite(expectedVersion)
      ? expectedVersion
      : undefined,
    qcDecision: qcDecisionRaw ? (qcDecisionRaw as QcDecision) : null,
    qcNotes: String(formData.get("qc_notes") ?? "").trim() || null,
    blockedReason: String(formData.get("blocked_reason") ?? "").trim() || null,
    blockedOwnerId:
      String(formData.get("blocked_owner_id") ?? "").trim() || null,
    droppedReason: String(formData.get("dropped_reason") ?? "").trim() || null,
    heldReason: String(formData.get("held_reason") ?? "").trim() || null,
    nextOwnerId: String(formData.get("next_owner_id") ?? "").trim() || null,
    nextAction: String(formData.get("next_action") ?? "").trim() || null,
  });

  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }

  await emitTransitionSystemMessages(supabase, {
    item: {
      id: item.id as string,
      code: item.code as string,
      title: item.title as string | null,
      lane_code: item.lane_code as string,
      current_owner_id: (res.value.current_owner_id as string | null) ?? (item.current_owner_id as string | null),
    },
    toStatus,
    newVersion: Number(res.value.version ?? item.version + 1),
    blockedOwnerId: String(formData.get("blocked_owner_id") ?? "").trim() || null,
    blockedReason: String(formData.get("blocked_reason") ?? "").trim() || null,
  });

  revalidatePath("/");
  revalidatePath("/qc");
  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  revalidatePath(`/queue/${encodeURIComponent(actor.name)}`);
  return { ok: true };
}

export async function addNoteAction(formData: FormData): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const noteType = String(formData.get("note_type") ?? "note").trim();

  if (!itemId || !body) {
    return { ok: false, error: "Isi catatan wajib diisi." };
  }

  const { error } = await supabase.rpc("add_item_note_atomic", {
    p_item_id: itemId,
    p_author_id: actor.id,
    p_note_type: noteType,
    p_body: body,
    p_actor_label: actor.name,
  });

  if (error) {
    return { ok: false, error: `Gagal menyimpan catatan: ${error.message}` };
  }

  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}
