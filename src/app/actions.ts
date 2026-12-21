"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  canRecordPublication,
  createItem,
  executeTransition,
  registerAsset,
  registerPublication,
  registerSubmission,
  validateItemPatch,
  type AssetKind,
  type ItemStatus,
  type QcDecision,
  type TransitionAssetRef,
  type TransitionContext,
} from "@/lib/domain";
import {
  emitItemCreatedSystemMessage,
  emitPublicationSystemMessage,
  emitSubmissionSystemMessage,
  emitTransitionSystemMessages,
} from "@/lib/chat/service";
import { requireActor } from "@/lib/auth/session";
import { fromWibDateTimeLocal } from "@/lib/format";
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

export interface CreateItemActionResult extends ActionResult {
  code?: string;
  itemId?: string;
}

export async function createItemAction(
  formData: FormData,
): Promise<CreateItemActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "manager" && actor.system_role !== "owner") {
    return {
      ok: false,
      error: "Hanya role manager atau owner yang boleh membuat item baru.",
    };
  }

  const laneCode = String(formData.get("lane_code") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const manualCode = String(formData.get("code") ?? "").trim() || null;
  const variant = String(formData.get("variant") ?? "").trim() || null;
  const status = String(formData.get("status") ?? "draft").trim() || "draft";
  const parentItemId = String(formData.get("parent_item_id") ?? "").trim() || null;
  const variantDiffNotes =
    String(formData.get("variant_diff_notes") ?? "").trim() || null;
  const campaignId = String(formData.get("campaign_id") ?? "").trim() || null;
  const currentOwnerId =
    String(formData.get("current_owner_id") ?? "").trim() || null;
  const priority = String(formData.get("priority") ?? "normal").trim() || "normal";
  const targetDate = String(formData.get("target_date") ?? "").trim() || null;
  const scheduledPublishRaw = String(
    formData.get("scheduled_publish_at") ?? "",
  ).trim();
  const internalDeadlineRaw = String(
    formData.get("internal_deadline_at") ?? "",
  ).trim();
  const angleHook = String(formData.get("angle_hook") ?? "").trim() || null;
  const briefText = String(formData.get("brief_text") ?? "").trim() || null;
  const captionText = String(formData.get("caption_text") ?? "").trim() || null;

  const scheduledPublishIso = scheduledPublishRaw
    ? fromWibDateTimeLocal(scheduledPublishRaw)
    : null;
  const internalDeadlineIso = internalDeadlineRaw
    ? fromWibDateTimeLocal(internalDeadlineRaw)
    : null;

  const supabase = createServiceRoleClient();
  const res = await createItem(supabase, {
    laneCode,
    title,
    variant,
    code: manualCode,
    actorPersonId: actor.id,
    actorLabel: actor.name,
    fields: {
      status,
      variant,
      parent_item_id: parentItemId,
      variant_diff_notes: variantDiffNotes,
      campaign_id: campaignId,
      current_owner_id: currentOwnerId,
      priority,
      target_date: targetDate,
      scheduled_publish_at: scheduledPublishIso,
      internal_deadline_at: internalDeadlineIso,
      angle_hook: angleHook,
      brief_text: briefText,
      caption_text: captionText,
    },
  });

  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }

  const created = res.value;
  await emitItemCreatedSystemMessage(supabase, {
    item: {
      id: String(created.id),
      code: String(created.code),
      title: String(created.title),
      lane_code: String(created.lane_code),
      current_owner_id: (created.current_owner_id as string | null) ?? null,
    },
    actorName: actor.name,
  });

  revalidatePath("/");
  revalidatePath("/items");
  revalidatePath("/board");
  return {
    ok: true,
    code: String(created.code),
    itemId: String(created.id),
  };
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

  const [laneRes, campaignRes, assignmentsRes, assetsRes, failedQcRes, pubsRes] =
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
        .select("person_id, role_in_item")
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
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("publications")
        .select("id", { count: "exact", head: true })
        .eq("item_id", item.id),
    ]);

  const hasPublisherAssigned = (assignmentsRes.data ?? []).some(
    (a) => a.role_in_item === "publisher",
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
    publicationCount: pubsRes.count ?? 0,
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

export async function editItemAction(formData: FormData): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const versionRaw = formData.get("version");
  const expectedVersion = versionRaw ? Number(versionRaw) : NaN;

  if (!itemId) {
    return { ok: false, error: "ID item tidak valid." };
  }

  const { data: item, error: itemErr } = await supabase
    .from("items")
    .select("*")
    .eq("id", itemId)
    .maybeSingle();

  if (itemErr || !item) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  const [laneRes, campaignRes] = await Promise.all([
    supabase
      .from("lanes")
      .select("code, is_paused")
      .eq("code", item.lane_code)
      .maybeSingle(),
    item.campaign_id
      ? supabase
          .from("campaigns")
          .select("id, requires_product_link")
          .eq("id", item.campaign_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const body: Record<string, unknown> = {
    version: expectedVersion,
    title: String(formData.get("title") ?? "").trim(),
    angle_hook: String(formData.get("angle_hook") ?? "").trim() || null,
    brief_text: String(formData.get("brief_text") ?? "").trim() || null,
    caption_text: String(formData.get("caption_text") ?? "").trim() || null,
    current_owner_id: String(formData.get("current_owner_id") ?? "").trim() || null,
    scheduled_publish_at: fromWibDateTimeLocal(
      String(formData.get("scheduled_publish_at") ?? ""),
    ),
    internal_deadline_at: fromWibDateTimeLocal(
      String(formData.get("internal_deadline_at") ?? ""),
    ),
    target_date: String(formData.get("target_date") ?? "").trim() || null,
    priority: String(formData.get("priority") ?? "").trim() || null,
    next_action: String(formData.get("next_action") ?? "").trim() || null,
  };

  if (!body.title) {
    return { ok: false, error: "Judul item wajib diisi." };
  }

  const validation = validateItemPatch(
    {
      item: {
        ...item,
        status: item.status as ItemStatus,
      },
      actorRole: actor.system_role,
      lane: laneRes.data ?? {
        code: item.lane_code as string,
        is_paused: item.lane_code === "MC",
      },
      campaign: campaignRes.data
        ? {
            id: campaignRes.data.id as string,
            requires_product_link: Boolean(
              campaignRes.data.requires_product_link,
            ),
          }
        : null,
    },
    body,
  );

  if (!validation.ok) {
    return { ok: false, error: validation.error.message };
  }

  if (validation.value.diffs.length === 0) {
    return { ok: true };
  }

  const { error: rpcErr } = await supabase.rpc("patch_item_atomic", {
    p_item_id: item.id,
    p_expected_version: validation.value.expectedVersion,
    p_fields: validation.value.fields,
    p_actor_person_id: actor.id,
    p_actor_label: actor.name,
  });

  if (rpcErr) {
    if (
      rpcErr.code === "40001" ||
      rpcErr.message.includes("VERSION_CONFLICT")
    ) {
      return {
        ok: false,
        error:
          "Item telah diubah oleh pengguna lain. Muat ulang halaman lalu coba lagi.",
      };
    }
    if (
      rpcErr.message.includes("LANE_PAUSED") ||
      rpcErr.message.includes("VARIANT_B_INCOMPLETE") ||
      rpcErr.message.includes("PRODUCT_LINK_CAMPAIGN_BLOCKED")
    ) {
      return {
        ok: false,
        error: `Perubahan ditolak oleh aturan sistem: ${rpcErr.message}`,
      };
    }
    return {
      ok: false,
      error: `Gagal memperbarui item: ${rpcErr.message}`,
    };
  }

  revalidatePath("/");
  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}

export async function registerPublicationAction(
  formData: FormData,
): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const platform = String(formData.get("platform") ?? "").trim();
  const accountId = String(formData.get("account_id") ?? "").trim();
  const publishedUrl = String(formData.get("published_url") ?? "").trim();
  const publishedAtWib = String(formData.get("published_at_wib") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim() || null;

  if (!itemId || !platform || !accountId || !publishedUrl) {
    return {
      ok: false,
      error: "Platform, akun tujuan, dan URL publikasi wajib diisi.",
    };
  }

  const [{ data: item, error: itemErr }, { data: assignments }] =
    await Promise.all([
      supabase
        .from("items")
        .select("id, code, lane_code, current_owner_id")
        .eq("id", itemId)
        .maybeSingle(),
      supabase
        .from("item_assignments")
        .select("person_id, role_in_item")
        .eq("item_id", itemId),
    ]);

  if (itemErr || !item) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  if (
    !canRecordPublication(
      { id: actor.id, role: actor.system_role },
      item,
      assignments ?? [],
    )
  ) {
    return {
      ok: false,
      error:
        "Hanya publisher item, manager, atau owner yang dapat mencatat publikasi.",
    };
  }

  const publishedAt = publishedAtWib ? fromWibDateTimeLocal(publishedAtWib) : null;

  const res = await registerPublication(supabase, {
    itemId,
    platform,
    accountId,
    publishedUrl,
    publishedAt,
    actorPersonId: actor.id,
    actorLabel: actor.name,
    notes,
  });

  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }

  const { data: accountRow } = await supabase
    .from("accounts")
    .select("handle, display_name")
    .eq("id", accountId)
    .maybeSingle();

  await emitPublicationSystemMessage(supabase, {
    item: {
      id: item.id as string,
      code: item.code as string,
      lane_code: item.lane_code as string,
    },
    publication: {
      id: res.value.id as string,
      platform: (res.value.platform as string) ?? platform,
      published_url: (res.value.published_url as string) ?? publishedUrl,
      account_label:
        (accountRow?.handle as string | null) ??
        (accountRow?.display_name as string | null) ??
        null,
    },
    actorName: actor.name,
  });

  revalidatePath("/");
  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}

export async function registerSubmissionAction(
  formData: FormData,
): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const campaignId = String(formData.get("campaign_id") ?? "").trim();
  const reviewStatus = String(formData.get("review_status") ?? "pending").trim();
  const submittedAtWib = String(formData.get("submitted_at_wib") ?? "").trim();
  const proofUrl = String(formData.get("proof_url") ?? "").trim() || null;
  const notes = String(formData.get("notes") ?? "").trim() || null;

  if (!itemId || !campaignId) {
    return { ok: false, error: "Item dan campaign wajib diisi." };
  }

  const { data: item, error: itemErr } = await supabase
    .from("items")
    .select("id, code, lane_code, campaign_id")
    .eq("id", itemId)
    .maybeSingle();

  if (itemErr || !item) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  const submittedAt = submittedAtWib ? fromWibDateTimeLocal(submittedAtWib) : null;

  const res = await registerSubmission(supabase, {
    itemId,
    campaignId,
    submittedBy: actor.id,
    submittedAt,
    reviewStatus,
    proofUrl,
    notes,
    actorLabel: actor.name,
  });

  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }

  const { data: campaignRow } = await supabase
    .from("campaigns")
    .select("title")
    .eq("id", campaignId)
    .maybeSingle();

  await emitSubmissionSystemMessage(supabase, {
    item: {
      id: item.id as string,
      code: item.code as string,
      lane_code: item.lane_code as string,
    },
    submission: {
      id: res.value.id as string,
      review_status: (res.value.review_status as string) ?? reviewStatus,
    },
    campaignTitle: (campaignRow?.title as string | null) ?? campaignId,
    actorName: actor.name,
  });

  revalidatePath("/");
  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}

export async function registerAssetAction(
  formData: FormData,
): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const kind = String(formData.get("kind") ?? "").trim() as AssetKind;
  const driveUrl = String(formData.get("drive_url") ?? "").trim();
  const provenanceNote =
    String(formData.get("provenance_note") ?? "").trim() || null;

  if (!itemId || !kind || !driveUrl) {
    return {
      ok: false,
      error: "Jenis asset dan tautan Google Drive wajib diisi.",
    };
  }

  const { data: itemRow, error: itemFetchErr } = await supabase
    .from("items")
    .select("id, current_owner_id")
    .eq("id", itemId)
    .maybeSingle();

  if (itemFetchErr || !itemRow) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  const isManagerOrOwner =
    actor.system_role === "manager" || actor.system_role === "owner";
  if (!isManagerOrOwner && itemRow.current_owner_id !== actor.id) {
    return {
      ok: false,
      error:
        "Anda hanya dapat mendaftarkan asset pada item yang menjadi milik Anda (current_owner).",
    };
  }

  const res = await registerAsset(supabase, {
    itemId,
    kind,
    driveUrl,
    provenanceNote,
    uploadedBy: actor.id,
  });

  if (!res.ok) {
    return { ok: false, error: res.error.message };
  }

  revalidatePath("/qc");
  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}

export async function updateItemCaptionAction(
  formData: FormData,
): Promise<ActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const itemId = String(formData.get("item_id") ?? "").trim();
  const itemCode = String(formData.get("item_code") ?? "").trim();
  const versionRaw = formData.get("version");
  const expectedVersion = versionRaw ? Number(versionRaw) : NaN;
  const captionText = String(formData.get("caption_text") ?? "").trim();

  if (!itemId || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return { ok: false, error: "Data item atau versi tidak valid." };
  }

  const { data: item, error: itemErr } = await supabase
    .from("items")
    .select("id, code, lane_code, status, version, current_owner_id, caption_text")
    .eq("id", itemId)
    .maybeSingle();

  if (itemErr || !item) {
    return { ok: false, error: "Item tidak ditemukan." };
  }

  const isManagerOrOwner =
    actor.system_role === "manager" || actor.system_role === "owner";
  if (!isManagerOrOwner && item.current_owner_id !== actor.id) {
    return {
      ok: false,
      error:
        "Anda hanya dapat mengubah caption pada item yang menjadi milik Anda (current_owner).",
    };
  }

  const { error: rpcErr } = await supabase.rpc("patch_item_atomic", {
    p_item_id: item.id,
    p_expected_version: expectedVersion,
    p_fields: { caption_text: captionText || null },
    p_actor_person_id: actor.id,
    p_actor_label: actor.name,
  });

  if (rpcErr) {
    if (
      rpcErr.code === "40001" ||
      rpcErr.message.includes("VERSION_CONFLICT")
    ) {
      return {
        ok: false,
        error:
          "Item telah diubah oleh pengguna lain. Muat ulang halaman lalu coba lagi.",
      };
    }
    return {
      ok: false,
      error: `Gagal menyimpan caption: ${rpcErr.message}`,
    };
  }

  revalidatePath("/items");
  if (itemCode) revalidatePath(`/items/${itemCode}`);
  return { ok: true };
}
