import type {
  DomainError,
  ItemStatus,
  SystemRole,
  TransitionAssetRef,
  TransitionContext,
  TransitionRequest,
} from "./types";

const ALLOWED_DRIVE_HOSTS = new Set([
  "drive.google.com",
  "docs.google.com",
]);

const CLIPPING_LANES = new Set(["CF", "CD", "NC-CF", "NC-CD"]);
const VIDEO_LANES = new Set(["CF", "CD", "NC-CF", "NC-CD", "SFE", "TOON", "MC"]);

const ACTIVE_STATUSES_AFTER_INTAKE = new Set<ItemStatus>([
  "assigned",
  "production",
  "handoff_qc",
  "revision",
  "ready_to_publish",
  "publishing",
  "published",
  "draft",
  "submitted",
  "reviewing",
  "finished",
]);

const PAUSED_ALLOWED_STATUSES = new Set<ItemStatus>(["held", "dropped"]);

const QC_PASS_ROLES = new Set(["manager", "owner"]);

export function isValidDriveUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function isValidHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function canRecordPublication(
  actor: { id: string; role: SystemRole },
  item: { current_owner_id?: string | null },
  assignments: Array<{ person_id: string; role_in_item?: string | null; role?: string | null }>,
): boolean {
  if (actor.role === "manager" || actor.role === "owner") {
    return true;
  }
  if (actor.role === "publisher") {
    return (
      item.current_owner_id === actor.id ||
      assignments.some((a) => a.person_id === actor.id)
    );
  }
  return assignments.some(
    (a) =>
      a.person_id === actor.id &&
      (a.role_in_item === "publisher" || a.role === "publisher"),
  );
}

export function checkAccountMatchesItemLane(
  account: { id?: string; lane_codes?: string[] | null; is_active?: boolean | null },
  itemLaneCode: string,
): DomainError | null {
  if (account.is_active === false) {
    return {
      code: "ACCOUNT_INACTIVE",
      message: "Akun tujuan tidak aktif dan tidak dapat digunakan untuk publikasi.",
      details: { accountId: account.id },
    };
  }
  const laneCodes = account.lane_codes ?? [];
  if (!laneCodes.includes(itemLaneCode)) {
    return {
      code: "ACCOUNT_LANE_MISMATCH",
      message: `Akun tujuan tidak termasuk dalam lane item ini (${itemLaneCode}).`,
      details: { accountId: account.id, itemLaneCode, accountLaneCodes: laneCodes },
    };
  }
  return null;
}

export function checkPublicationAllowedForCampaign(
  campaign: { id: string; requires_product_link: boolean } | null,
): DomainError | null {
  if (campaign?.requires_product_link) {
    return {
      code: "PRODUCT_LINK_CAMPAIGN_BLOCKED",
      message:
        "Kampanye dengan kewajiban tautan produk tidak diperbolehkan mencatat publikasi.",
      details: { campaignId: campaign.id },
    };
  }
  return null;
}

export function checkPublishedToReviewing(
  ctx: TransitionContext,
): DomainError | null {
  if (ctx.publicationCount !== undefined && ctx.publicationCount < 1) {
    return {
      code: "PUBLICATION_REQUIRED_FOR_REVIEWING",
      message:
        "Minimal satu publikasi harus tercatat sebelum transisi dari Published ke Reviewing.",
      details: { itemCode: ctx.item.code, publicationCount: ctx.publicationCount },
    };
  }
  return null;
}

function getCurrentAsset(
  assets: TransitionAssetRef[],
  kind: TransitionAssetRef["kind"],
): TransitionAssetRef | undefined {
  return assets.find((a) => a.kind === kind && a.is_current);
}

export function checkProductLinkCampaign(
  ctx: TransitionContext,
  toStatus: ItemStatus,
): DomainError | null {
  if (
    ctx.campaign?.requires_product_link &&
    ACTIVE_STATUSES_AFTER_INTAKE.has(toStatus)
  ) {
    return {
      code: "PRODUCT_LINK_CAMPAIGN_BLOCKED",
      message:
        "Kampanye dengan kewajiban tautan produk tidak boleh masuk status assigned atau tahap aktif berikutnya.",
      details: { campaignId: ctx.campaign.id, toStatus },
    };
  }
  return null;
}

export function checkPausedLane(
  ctx: TransitionContext,
  toStatus: ItemStatus,
): DomainError | null {
  if (
    (ctx.lane.is_paused || ctx.item.lane_code === "MC") &&
    !PAUSED_ALLOWED_STATUSES.has(toStatus)
  ) {
    return {
      code: "LANE_PAUSED",
      message: `Lane ${ctx.item.lane_code} sedang dijeda (paused). Item hanya boleh berstatus held atau dropped sampai owner mengaktifkan kembali lane.`,
      details: { laneCode: ctx.item.lane_code, toStatus },
    };
  }
  return null;
}

export function checkToonPublisher(
  ctx: TransitionContext,
  toStatus: ItemStatus,
): DomainError | null {
  if (
    ctx.item.lane_code === "TOON" &&
    toStatus === "publishing" &&
    !ctx.hasPublisherAssigned
  ) {
    return {
      code: "TOON_NO_PUBLISHER",
      message:
        "Lane TOON belum memiliki publisher yang ditugaskan. Item berhenti di ready_to_publish hingga publisher ditetapkan.",
      details: { laneCode: ctx.item.lane_code, toStatus },
    };
  }
  return null;
}

export function checkVariantBRequirements(
  ctx: TransitionContext,
  toStatus: ItemStatus,
): DomainError | null {
  if (
    toStatus === "ready_to_publish" &&
    ctx.item.variant?.toUpperCase() === "B" &&
    (!ctx.item.parent_item_id || !ctx.item.variant_diff_notes?.trim())
  ) {
    return {
      code: "VARIANT_B_INCOMPLETE",
      message:
        "Varian B wajib memiliki parent_item_id dan variant_diff_notes sebelum masuk ready_to_publish.",
      details: { itemCode: ctx.item.code },
    };
  }
  return null;
}

export function checkHandoffQcAssets(
  ctx: TransitionContext,
): DomainError | null {
  const finalVideo = getCurrentAsset(ctx.assets, "final_video");
  if (!finalVideo) {
    return {
      code: "MISSING_FINAL_VIDEO",
      message:
        "Item wajib memiliki aset Drive final_video aktif sebelum masuk handoff_qc.",
      details: { itemCode: ctx.item.code },
    };
  }
  if (!isValidDriveUrl(finalVideo.drive_url)) {
    return {
      code: "INVALID_DRIVE_URL",
      message: "Tautan final_video harus berupa URL Google Drive yang valid.",
      details: { driveUrl: finalVideo.drive_url },
    };
  }

  if (VIDEO_LANES.has(ctx.item.lane_code)) {
    const caption = getCurrentAsset(ctx.assets, "caption_txt");
    if (!caption) {
      return {
        code: "MISSING_CAPTION_TEXT",
        message:
          "Lane video wajib memiliki aset Drive caption_txt aktif sebelum masuk handoff_qc.",
        details: { laneCode: ctx.item.lane_code },
      };
    }
  }

  if (CLIPPING_LANES.has(ctx.item.lane_code)) {
    const srt = getCurrentAsset(ctx.assets, "srt");
    if (!srt) {
      return {
        code: "MISSING_SRT",
        message:
          "Lane clipping (CF, CD, NC-CF, NC-CD) wajib memiliki aset Drive srt aktif sebelum masuk handoff_qc.",
        details: { laneCode: ctx.item.lane_code },
      };
    }
  }

  if (ctx.item.code.toUpperCase().startsWith("MSI-")) {
    const hasProvenance = ctx.assets.some(
      (a) => a.is_current && Boolean(a.provenance_note?.trim()),
    );
    if (!hasProvenance) {
      return {
        code: "MISSING_PROVENANCE_NOTE",
        message:
          "Item Microstock Image (MSI) wajib memiliki provenance_note pada aset aktif sebelum masuk handoff_qc.",
        details: { itemCode: ctx.item.code },
      };
    }
  }

  return null;
}

export function checkRevisionResubmit(
  ctx: TransitionContext,
): DomainError | null {
  const finalVideo = getCurrentAsset(ctx.assets, "final_video");
  if (!finalVideo) {
    return {
      code: "MISSING_FINAL_VIDEO",
      message:
        "Item wajib memiliki aset Drive final_video aktif sebelum diajukan ulang ke handoff_qc.",
    };
  }

  if (
    ctx.lastFailedQcAssetVersion != null &&
    finalVideo.version <= ctx.lastFailedQcAssetVersion
  ) {
    return {
      code: "REVISION_NEEDS_NEW_ASSET_VERSION",
      message: `Pengajuan ulang ke handoff_qc membutuhkan versi final_video lebih baru dari versi yang gagal QC (v${ctx.lastFailedQcAssetVersion}).`,
      details: {
        currentVersion: finalVideo.version,
        lastFailedVersion: ctx.lastFailedQcAssetVersion,
      },
    };
  }

  return null;
}

export function checkQcPassPermission(
  ctx: TransitionContext,
): DomainError | null {
  if (!QC_PASS_ROLES.has(ctx.actor.role)) {
    return {
      code: "QC_PASS_FORBIDDEN",
      message:
        "Hanya role manager atau owner yang boleh meluluskan QC (handoff_qc ke ready_to_publish).",
      details: { role: ctx.actor.role },
    };
  }
  return null;
}

export function checkQcRejectNotes(req: TransitionRequest): DomainError | null {
  if (!req.qcNotes?.trim()) {
    return {
      code: "QC_NOTES_REQUIRED",
      message:
        "Catatan QC wajib diisi saat mengembalikan item dari handoff_qc ke revision atau production.",
    };
  }
  return null;
}

export function checkTerminalOrHoldReasons(
  req: TransitionRequest,
): DomainError | null {
  if (req.toStatus === "blocked") {
    if (!req.blockedReason?.trim() || !req.blockedOwnerId?.trim()) {
      return {
        code: "BLOCKED_REASON_REQUIRED",
        message:
          "Status blocked wajib menyertakan alasan (blocked_reason) dan penanggung jawab (blocked_owner_id).",
      };
    }
  }
  if (req.toStatus === "dropped" && !req.droppedReason?.trim()) {
    return {
      code: "DROPPED_REASON_REQUIRED",
      message: "Status dropped wajib menyertakan alasan (dropped_reason).",
    };
  }
  if (req.toStatus === "held" && !req.heldReason?.trim()) {
    return {
      code: "HELD_REASON_REQUIRED",
      message: "Status held wajib menyertakan alasan (held_reason).",
    };
  }
  return null;
}
