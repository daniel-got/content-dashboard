import type { SupabaseClient } from "@supabase/supabase-js";
import {
  checkHandoffQcAssets,
  checkPausedLane,
  checkProductLinkCampaign,
  checkPublishedToReviewing,
  checkQcPassPermission,
  checkQcRejectNotes,
  checkRevisionResubmit,
  checkTerminalOrHoldReasons,
  checkToonPublisher,
  checkVariantBRequirements,
} from "./guardrails";
import type {
  DomainResult,
  ItemStatus,
  QcDecision,
  TransitionContext,
  TransitionRequest,
  TransitionValidationSuccess,
} from "./types";

/**
 * Authoritative §7.2 state machine transition matrix.
 * Non-terminal items may also transition to `blocked`, `held`, or `dropped`.
 */
export const ALLOWED_TRANSITIONS: Record<ItemStatus, readonly ItemStatus[]> = {
  intake: ["assigned", "draft", "blocked", "held", "dropped"],
  assigned: ["production", "blocked", "held", "dropped"],
  production: ["handoff_qc", "blocked", "held", "dropped"],
  handoff_qc: ["ready_to_publish", "revision", "production", "blocked", "held", "dropped"],
  revision: ["handoff_qc", "production", "blocked", "held", "dropped"],
  ready_to_publish: ["publishing", "revision", "blocked", "held", "dropped"],
  publishing: ["published", "blocked", "held", "dropped"],
  published: ["submitted", "reviewing", "finished", "blocked", "held", "dropped"],
  draft: ["intake", "submitted", "production", "blocked", "held", "dropped"],
  submitted: ["reviewing", "revision", "blocked", "held", "dropped"],
  reviewing: ["finished", "revision", "blocked", "held", "dropped"],
  finished: [],
  blocked: [
    "intake",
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
    "held",
    "dropped",
  ],
  held: [
    "intake",
    "assigned",
    "production",
    "handoff_qc",
    "revision",
    "ready_to_publish",
    "draft",
    "dropped",
  ],
  dropped: [],
};

/**
 * Pure transition validator enforcing §7.2 matrix and all hard guardrails.
 */
export function validateTransition(
  ctx: TransitionContext,
  req: TransitionRequest,
): DomainResult<TransitionValidationSuccess> {
  const fromStatus = ctx.item.status;
  const toStatus = req.toStatus;

  if (fromStatus === toStatus) {
    return {
      ok: false,
      error: {
        code: "SAME_STATUS",
        message: `Item sudah berada pada status ${toStatus}.`,
      },
    };
  }

  const allowed = ALLOWED_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    return {
      ok: false,
      error: {
        code: "INVALID_TRANSITION",
        message: `Transisi status dari ${fromStatus} ke ${toStatus} tidak diizinkan.`,
        details: { fromStatus, toStatus },
      },
    };
  }

  // Hard guardrails
  const checks = [
    checkPausedLane(ctx, toStatus),
    checkProductLinkCampaign(ctx, toStatus),
    checkToonPublisher(ctx, toStatus),
    checkVariantBRequirements(ctx, toStatus),
    checkTerminalOrHoldReasons(req),
  ];

  for (const err of checks) {
    if (err) return { ok: false, error: err };
  }

  let qcDecision: QcDecision | null = req.qcDecision ?? null;
  let qcAssetVersion: number | null = req.qcAssetVersion ?? null;

  if (fromStatus === "production" && toStatus === "handoff_qc") {
    const err = checkHandoffQcAssets(ctx);
    if (err) return { ok: false, error: err };
  }

  if (fromStatus === "revision" && toStatus === "handoff_qc") {
    const err = checkRevisionResubmit(ctx);
    if (err) return { ok: false, error: err };
  }

  if (fromStatus === "handoff_qc" && toStatus === "ready_to_publish") {
    const err = checkQcPassPermission(ctx);
    if (err) return { ok: false, error: err };
    qcDecision = "pass";
    const finalVideo = ctx.assets.find(
      (a) => a.kind === "final_video" && a.is_current,
    );
    qcAssetVersion = qcAssetVersion ?? finalVideo?.version ?? null;
  }

  if (
    fromStatus === "handoff_qc" &&
    (toStatus === "revision" || toStatus === "production")
  ) {
    const err = checkQcRejectNotes(req);
    if (err) return { ok: false, error: err };
    qcDecision = qcDecision ?? "revise";
    const finalVideo = ctx.assets.find(
      (a) => a.kind === "final_video" && a.is_current,
    );
    qcAssetVersion = qcAssetVersion ?? finalVideo?.version ?? null;
  }

  if (fromStatus === "published" && toStatus === "reviewing") {
    const err = checkPublishedToReviewing(ctx);
    if (err) return { ok: false, error: err };
  }

  return {
    ok: true,
    value: {
      fromStatus,
      toStatus,
      qcDecision,
      qcAssetVersion,
    },
  };
}

/**
 * Validate transition in the domain layer and execute it atomically via Postgres RPC.
 */
export async function executeTransition(
  supabase: SupabaseClient,
  ctx: TransitionContext,
  req: TransitionRequest,
): Promise<DomainResult<Record<string, unknown>>> {
  const validation = validateTransition(ctx, req);
  if (!validation.ok) return validation;

  const { data, error } = await supabase.rpc("transition_item_atomic", {
    p_item_id: ctx.item.id,
    p_expected_version: req.expectedVersion ?? ctx.item.version,
    p_to_status: validation.value.toStatus,
    p_actor_person_id: ctx.actor.personId,
    p_actor_label: ctx.actor.label ?? null,
    p_next_owner_id: req.nextOwnerId ?? null,
    p_next_action: req.nextAction ?? null,
    p_note: req.note ?? null,
    p_qc_decision: validation.value.qcDecision,
    p_qc_notes: req.qcNotes ?? null,
    p_qc_asset_version: validation.value.qcAssetVersion,
    p_blocked_reason: req.blockedReason ?? null,
    p_blocked_owner_id: req.blockedOwnerId ?? null,
    p_dropped_reason: req.droppedReason ?? null,
    p_held_reason: req.heldReason ?? null,
    p_detail: req.detail ?? {},
  });

  if (error) {
    const isConflict =
      error.code === "40001" || error.message.includes("VERSION_CONFLICT");
    return {
      ok: false,
      error: {
        code: isConflict ? "VERSION_CONFLICT" : "DB_TRANSITION_ERROR",
        message: isConflict
          ? "Item telah diubah oleh pengguna lain. Muat ulang data lalu coba lagi."
          : `Gagal mengubah status item: ${error.message}`,
        details: { dbCode: error.code },
      },
    };
  }

  return { ok: true, value: data as Record<string, unknown> };
}
