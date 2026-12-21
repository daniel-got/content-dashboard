import type { SupabaseClient } from "@supabase/supabase-js";
import { extractDriveFileId, resolveItemPrefix } from "./codes";
import {
  checkAccountMatchesItemLane,
  checkPublicationAllowedForCampaign,
  isValidDriveUrl,
  isValidHttpUrl,
} from "./guardrails";
import type { AssetKind, DomainResult } from "./types";

export interface CreateItemInput {
  laneCode: string;
  title: string;
  variant?: string | null;
  subtype?: string | null;
  code?: string | null;
  actorPersonId?: string | null;
  actorLabel?: string | null;
  fields?: Record<string, unknown>;
  assignments?: Array<{ person_id: string; role: string }>;
}

export async function createItem(
  supabase: SupabaseClient,
  input: CreateItemInput,
): Promise<DomainResult<Record<string, unknown>>> {
  const title = input.title.trim();
  if (!title) {
    return {
      ok: false,
      error: {
        code: "TITLE_REQUIRED",
        message: "Judul item wajib diisi.",
      },
    };
  }

  const laneCode = input.laneCode.trim().toUpperCase();
  const normalizedVariant =
    (input.variant ?? (typeof input.fields?.variant === "string" ? input.fields.variant : null))
      ?.trim()
      .toUpperCase() || null;

  let prefix: string;
  try {
    prefix = resolveItemPrefix(laneCode, normalizedVariant, input.subtype);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "INVALID_LANE_PREFIX",
        message: err instanceof Error ? err.message : "Lane tidak valid.",
      },
    };
  }

  // Guardrail 1: Lane must exist and not be paused (including MC).
  const { data: lane, error: laneErr } = await supabase
    .from("lanes")
    .select("code, is_paused")
    .eq("code", laneCode)
    .maybeSingle();

  if (laneErr || !lane) {
    return {
      ok: false,
      error: {
        code: "INVALID_LANE",
        message: `Lane "${laneCode}" tidak ditemukan.`,
      },
    };
  }

  if (lane.is_paused || lane.code === "MC") {
    return {
      ok: false,
      error: {
        code: "LANE_PAUSED",
        message: `Lane ${lane.code} sedang dijeda (paused) dan tidak menerima item baru.`,
        details: { laneCode: lane.code },
      },
    };
  }

  const fields: Record<string, unknown> = { ...(input.fields ?? {}) };
  if (normalizedVariant) {
    fields.variant = normalizedVariant;
  }

  // Restrict initial status to draft or intake (default draft).
  const rawStatus =
    typeof fields.status === "string" ? fields.status.trim().toLowerCase() : "";
  if (rawStatus && rawStatus !== "draft" && rawStatus !== "intake") {
    return {
      ok: false,
      error: {
        code: "INVALID_INITIAL_STATUS",
        message: "Item baru hanya boleh dimulai dengan status draft atau intake.",
      },
    };
  }
  fields.status = rawStatus || "draft";

  // Guardrail 2: Campaign with requires_product_link cannot be assigned to new items.
  const campaignId =
    typeof fields.campaign_id === "string" ? fields.campaign_id.trim() : "";
  if (campaignId) {
    const { data: campaign, error: campErr } = await supabase
      .from("campaigns")
      .select("id, requires_product_link")
      .eq("id", campaignId)
      .maybeSingle();

    if (campErr || !campaign) {
      return {
        ok: false,
        error: {
          code: "CAMPAIGN_NOT_FOUND",
          message: "Kampanye yang dipilih tidak ditemukan.",
        },
      };
    }

    if (campaign.requires_product_link) {
      return {
        ok: false,
        error: {
          code: "PRODUCT_LINK_CAMPAIGN_BLOCKED",
          message:
            "Kampanye dengan kewajiban tautan produk (requires_product_link) ditolak untuk item baru.",
          details: { campaignId: campaign.id },
        },
      };
    }
  }

  // Guardrail 3: Variant B requires parent_item_id (same lane) and variant_diff_notes.
  if (normalizedVariant === "B") {
    const parentId =
      typeof fields.parent_item_id === "string" ? fields.parent_item_id.trim() : "";
    const diffNotes =
      typeof fields.variant_diff_notes === "string"
        ? fields.variant_diff_notes.trim()
        : "";

    if (!parentId || !diffNotes) {
      return {
        ok: false,
        error: {
          code: "VARIANT_B_INCOMPLETE",
          message:
            "Varian B wajib menyertakan parent item (varian A di lane yang sama) dan catatan perbedaan varian (variant_diff_notes).",
        },
      };
    }

    const { data: parentItem, error: parentErr } = await supabase
      .from("items")
      .select("id, code, lane_code, variant")
      .eq("id", parentId)
      .maybeSingle();

    if (parentErr || !parentItem) {
      return {
        ok: false,
        error: {
          code: "INVALID_PARENT_ITEM",
          message: "Parent item untuk varian B tidak ditemukan.",
        },
      };
    }

    if (parentItem.lane_code !== laneCode) {
      return {
        ok: false,
        error: {
          code: "PARENT_LANE_MISMATCH",
          message: `Parent item (${parentItem.code}) harus berada di lane yang sama (${laneCode}).`,
        },
      };
    }
  }

  const manualCode = input.code?.trim() ? input.code.trim().toUpperCase() : null;

  const { data, error } = await supabase.rpc("create_item_atomic", {
    p_lane_code: laneCode,
    p_title: title,
    p_prefix: prefix,
    p_code: manualCode,
    p_actor_person_id: input.actorPersonId ?? null,
    p_actor_label: input.actorLabel ?? null,
    p_fields: fields,
    p_assignments: input.assignments ?? [],
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_ITEM_CODE",
          message: manualCode
            ? `Kode item "${manualCode}" sudah digunakan. Gunakan kode lain atau kosongkan untuk generate otomatis.`
            : "Kode item sudah digunakan. Silakan coba lagi.",
          details: { dbCode: error.code, code: manualCode },
        },
      };
    }
    return {
      ok: false,
      error: {
        code: "DB_CREATE_ITEM_ERROR",
        message: `Gagal membuat item: ${error.message}`,
        details: { dbCode: error.code },
      },
    };
  }

  return { ok: true, value: data as Record<string, unknown> };
}

export interface RegisterAssetInput {
  itemId: string;
  kind: AssetKind;
  driveUrl: string;
  provenanceNote?: string | null;
  uploadedBy?: string | null;
  meta?: Record<string, unknown>;
}

export async function registerAsset(
  supabase: SupabaseClient,
  input: RegisterAssetInput,
): Promise<DomainResult<Record<string, unknown>>> {
  if (!isValidDriveUrl(input.driveUrl)) {
    return {
      ok: false,
      error: {
        code: "INVALID_DRIVE_URL",
        message:
          "Aset wajib berupa tautan Google Drive (drive.google.com atau docs.google.com).",
        details: { driveUrl: input.driveUrl },
      },
    };
  }

  const driveFileId = extractDriveFileId(input.driveUrl);

  const { data, error } = await supabase.rpc("register_asset_atomic", {
    p_item_id: input.itemId,
    p_kind: input.kind,
    p_drive_url: input.driveUrl.trim(),
    p_drive_file_id: driveFileId,
    p_provenance_note: input.provenanceNote ?? null,
    p_uploaded_by: input.uploadedBy ?? null,
    p_meta: input.meta ?? {},
  });

  if (error) {
    return {
      ok: false,
      error: {
        code: "DB_REGISTER_ASSET_ERROR",
        message: `Gagal menyimpan aset Drive: ${error.message}`,
        details: { dbCode: error.code },
      },
    };
  }

  return { ok: true, value: data as Record<string, unknown> };
}

export interface RegisterPublicationInput {
  itemId: string;
  platform: string;
  accountId: string;
  publishedUrl: string;
  publishedAt?: string | null;
  actorPersonId?: string | null;
  actorLabel?: string | null;
  notes?: string | null;
}

export async function registerPublication(
  supabase: SupabaseClient,
  input: RegisterPublicationInput,
): Promise<DomainResult<Record<string, unknown>>> {
  const trimmedUrl = input.publishedUrl.trim();
  if (!trimmedUrl) {
    return {
      ok: false,
      error: {
        code: "PUBLISHED_URL_REQUIRED",
        message: "URL publikasi wajib diisi.",
      },
    };
  }

  if (!isValidHttpUrl(trimmedUrl)) {
    return {
      ok: false,
      error: {
        code: "INVALID_PUBLISHED_URL",
        message: "URL publikasi harus berupa tautan http:// atau https:// yang valid.",
        details: { publishedUrl: trimmedUrl },
      },
    };
  }

  const [{ data: item, error: itemErr }, { data: account, error: accErr }] =
    await Promise.all([
      supabase
        .from("items")
        .select("id, lane_code, campaign_id")
        .eq("id", input.itemId)
        .maybeSingle(),
      supabase
        .from("accounts")
        .select("id, platform, lane_codes, is_active")
        .eq("id", input.accountId)
        .maybeSingle(),
    ]);

  if (itemErr || !item) {
    return {
      ok: false,
      error: {
        code: "ITEM_NOT_FOUND",
        message: "Item tidak ditemukan.",
      },
    };
  }

  if (accErr || !account) {
    return {
      ok: false,
      error: {
        code: "ACCOUNT_NOT_FOUND",
        message: "Akun tujuan tidak ditemukan.",
      },
    };
  }

  if (item.campaign_id) {
    const { data: campaign } = await supabase
      .from("campaigns")
      .select("id, requires_product_link")
      .eq("id", item.campaign_id)
      .maybeSingle();

    const campaignErr = checkPublicationAllowedForCampaign(
      campaign
        ? {
            id: campaign.id as string,
            requires_product_link: Boolean(campaign.requires_product_link),
          }
        : null,
    );
    if (campaignErr) return { ok: false, error: campaignErr };
  }

  const laneErr = checkAccountMatchesItemLane(
    {
      id: account.id as string,
      lane_codes: (account.lane_codes as string[] | null) ?? [],
      is_active: account.is_active as boolean | null,
    },
    item.lane_code as string,
  );
  if (laneErr) return { ok: false, error: laneErr };

  const { data, error } = await supabase.rpc("register_publication_atomic", {
    p_item_id: input.itemId,
    p_platform: input.platform.trim(),
    p_account_id: input.accountId,
    p_published_url: trimmedUrl,
    p_actor_person_id: input.actorPersonId ?? null,
    p_actor_label: input.actorLabel ?? null,
    p_notes: input.notes ?? null,
  });

  if (error) {
    const isDuplicate = error.code === "23505";
    return {
      ok: false,
      error: {
        code: isDuplicate ? "DUPLICATE_PUBLICATION" : "DB_REGISTER_PUBLICATION_ERROR",
        message: isDuplicate
          ? "Publikasi ganda terdeteksi: item sudah pernah dipublikasikan ke akun/platform ini atau URL sudah terdaftar."
          : `Gagal menyimpan publikasi: ${error.message}`,
        details: { dbCode: error.code },
      },
    };
  }

  const pubRecord = data as Record<string, unknown>;
  if (input.publishedAt && pubRecord.id) {
    const { data: updated } = await supabase
      .from("publications")
      .update({ published_at: input.publishedAt })
      .eq("id", pubRecord.id)
      .select("*")
      .maybeSingle();
    if (updated) return { ok: true, value: updated as Record<string, unknown> };
  }

  return { ok: true, value: pubRecord };
}

export interface RegisterSubmissionInput {
  itemId: string;
  campaignId: string;
  submittedBy?: string | null;
  submittedAt?: string | null;
  reviewStatus?: string;
  externalRef?: string | null;
  proofUrl?: string | null;
  notes?: string | null;
  actorLabel?: string | null;
}

export async function registerSubmission(
  supabase: SupabaseClient,
  input: RegisterSubmissionInput,
): Promise<DomainResult<Record<string, unknown>>> {
  const { data, error } = await supabase.rpc("register_submission_atomic", {
    p_item_id: input.itemId,
    p_campaign_id: input.campaignId,
    p_submitted_by: input.submittedBy ?? null,
    p_review_status: input.reviewStatus ?? "pending",
    p_external_ref: input.externalRef ?? null,
    p_proof_url: input.proofUrl ?? null,
    p_notes: input.notes ?? null,
    p_actor_label: input.actorLabel ?? null,
  });

  if (error) {
    const isDuplicate = error.code === "23505";
    return {
      ok: false,
      error: {
        code: isDuplicate ? "DUPLICATE_SUBMISSION" : "DB_REGISTER_SUBMISSION_ERROR",
        message: isDuplicate
          ? "Submission ganda terdeteksi: item ini sudah pernah disubmit ke kampanye tersebut."
          : `Gagal menyimpan submission: ${error.message}`,
        details: { dbCode: error.code },
      },
    };
  }

  const subRecord = data as Record<string, unknown>;
  if (input.submittedAt && subRecord.id) {
    const { data: updated } = await supabase
      .from("submissions")
      .update({ submitted_at: input.submittedAt })
      .eq("id", subRecord.id)
      .select("*")
      .maybeSingle();
    if (updated) return { ok: true, value: updated as Record<string, unknown> };
  }

  return { ok: true, value: subRecord };
}
