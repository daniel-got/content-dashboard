export const ITEM_STATUSES = [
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
  "finished",
  "blocked",
  "held",
  "dropped",
] as const;

export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const SYSTEM_ROLES = [
  "owner",
  "manager",
  "production",
  "publisher",
  "viewer",
] as const;

export type SystemRole = (typeof SYSTEM_ROLES)[number];

export const ASSET_KINDS = [
  "brief",
  "raw_video",
  "working_project",
  "final_video",
  "cover",
  "caption_txt",
  "srt",
  "svg_vector",
  "proof_screenshot",
  "other",
] as const;

export type AssetKind = (typeof ASSET_KINDS)[number];

export type QcDecision = "pass" | "revise" | "reject";

export interface DomainError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type DomainResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError };

export interface TransitionAssetRef {
  kind: AssetKind;
  version: number;
  is_current: boolean;
  drive_url: string;
  provenance_note?: string | null;
}

export interface TransitionItemSnapshot {
  id: string;
  code: string;
  lane_code: string;
  status: ItemStatus;
  previous_status?: ItemStatus | null;
  version: number;
  variant?: "A" | "B" | string | null;
  subtype?: string | null;
  parent_item_id?: string | null;
  variant_diff_notes?: string | null;
  current_owner_id?: string | null;
  next_action?: string | null;
}

export interface TransitionContext {
  item: TransitionItemSnapshot;
  actor: {
    personId: string;
    role: SystemRole;
    label?: string;
  };
  lane: {
    code: string;
    is_paused: boolean;
  };
  campaign?: {
    id: string;
    requires_product_link: boolean;
  } | null;
  assets: TransitionAssetRef[];
  hasPublisherAssigned: boolean;
  lastFailedQcAssetVersion?: number | null;
  publicationCount?: number;
}

export interface TransitionRequest {
  toStatus: ItemStatus;
  expectedVersion?: number;
  nextOwnerId?: string | null;
  nextAction?: string | null;
  note?: string | null;
  qcDecision?: QcDecision | null;
  qcNotes?: string | null;
  qcAssetVersion?: number | null;
  blockedReason?: string | null;
  blockedOwnerId?: string | null;
  droppedReason?: string | null;
  heldReason?: string | null;
  detail?: Record<string, unknown>;
}

export interface TransitionRule {
  from: ItemStatus;
  to: ItemStatus;
  allowedRoles?: SystemRole[];
}

export interface TransitionValidationSuccess {
  fromStatus: ItemStatus;
  toStatus: ItemStatus;
  qcDecision: QcDecision | null;
  qcAssetVersion: number | null;
}
