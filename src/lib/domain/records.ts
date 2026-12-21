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
  if (!input.title.trim()) {
    return {
      ok: false,
      error: {
        code: "TITLE_REQUIRED",
        message: "Judul item wajib diisi.",
      },
    };
  }

  let prefix: string;
  try {
    prefix = resolveItemPrefix(input.laneCode, input.variant, input.subtype);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "INVALID_LANE_PREFIX",
        message: err instanceof Error ? err.message : "Lane tidak valid.",
      },
    };
  }

  const { data, error } = await supabase.rpc("create_item_atomic", {
    p_lane_code: input.laneCode,
    p_title: input.title.trim(),
    p_prefix: prefix,
    p_code: input.code ?? null,
    p_actor_person_id: input.actorPersonId ?? null,
    p_actor_label: input.actorLabel ?? null,
    p_fields: input.fields ?? {},
    p_assignments: input.assignments ?? [],
  });

  if (error) {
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
