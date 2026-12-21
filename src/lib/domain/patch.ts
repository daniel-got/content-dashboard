import type { DomainError, DomainResult, ItemStatus, SystemRole } from "./types";

export const PATCH_ALLOWED_ROLES = new Set<SystemRole>(["manager", "owner"]);

export const FORBIDDEN_PATCH_FIELDS = new Set<string>([
  "status",
  "blocked_reason",
  "dropped_reason",
  "held_reason",
]);

export const ALLOWED_PATCH_FIELDS = new Set<string>([
  "title",
  "priority",
  "source_creator",
  "source_url",
  "source_timestamp_text",
  "angle_hook",
  "brief_text",
  "caption_text",
  "rights_credit",
  "saturation_check",
  "variant_diff_notes",
  "drive_folder_url",
  "target_date",
  "internal_deadline_at",
  "scheduled_publish_at",
  "subtype",
  "campaign_id",
  "parent_item_id",
  "variant",
  "current_owner_id",
  "next_action",
]);

export interface PatchItemSnapshot {
  id: string;
  code: string;
  lane_code: string;
  status: ItemStatus;
  version: number;
  variant?: string | null;
  parent_item_id?: string | null;
  variant_diff_notes?: string | null;
  current_owner_id?: string | null;
  [key: string]: unknown;
}

export interface PatchValidationContext {
  item: PatchItemSnapshot;
  actorRole: SystemRole;
  actorPersonId?: string | null;
  lane: {
    code: string;
    is_paused: boolean;
  };
  campaign?: {
    id: string;
    requires_product_link: boolean;
  } | null;
}

export interface PatchFieldDiff {
  field: string;
  old: unknown;
  new: unknown;
}

export interface ValidatedItemPatch {
  expectedVersion: number;
  fields: Record<string, unknown>;
  diffs: PatchFieldDiff[];
}

function normalizeValue(val: unknown): unknown {
  if (val === undefined || val === "") return null;
  return val;
}

export function canRolePatchItem(role: SystemRole): boolean {
  return PATCH_ALLOWED_ROLES.has(role);
}

export function computePatchDiff(
  current: Record<string, unknown>,
  patchFields: Record<string, unknown>,
): PatchFieldDiff[] {
  const diffs: PatchFieldDiff[] = [];
  for (const [field, nextRaw] of Object.entries(patchFields)) {
    const prev = normalizeValue(current[field]);
    const next = normalizeValue(nextRaw);
    if (prev !== next) {
      diffs.push({ field, old: prev, new: next });
    }
  }
  return diffs;
}

export function validateItemPatch(
  ctx: PatchValidationContext,
  body: Record<string, unknown>,
): DomainResult<ValidatedItemPatch> {
  const isManagerOrOwner = canRolePatchItem(ctx.actorRole);

  if (!isManagerOrOwner) {
    const isProductionOrPublisher =
      ctx.actorRole === "production" || ctx.actorRole === "publisher";
    const isCurrentOwner =
      Boolean(ctx.actorPersonId) &&
      ctx.item.current_owner_id === ctx.actorPersonId;

    if (!isProductionOrPublisher || !isCurrentOwner) {
      return {
        ok: false,
        error: {
          code: "FORBIDDEN_PATCH_ROLE",
          message:
            "Hanya manager/owner atau current_owner (untuk caption) yang dapat mengubah data item.",
          details: { role: ctx.actorRole },
        },
      };
    }

    const nonVersionKeys = Object.keys(body).filter((k) => k !== "version");
    const disallowedForOwner = nonVersionKeys.filter(
      (k) => k !== "caption_text",
    );
    if (disallowedForOwner.length > 0) {
      return {
        ok: false,
        error: {
          code: "FORBIDDEN_PATCH_ROLE",
          message:
            "Role produksi/publisher hanya boleh mengubah field caption_text pada item miliknya sendiri.",
          details: { role: ctx.actorRole, fields: disallowedForOwner },
        },
      };
    }
  }

  const forbiddenUsed = Object.keys(body).filter((k) =>
    FORBIDDEN_PATCH_FIELDS.has(k),
  );
  if (forbiddenUsed.length > 0) {
    return {
      ok: false,
      error: {
        code: "FORBIDDEN_PATCH_FIELD",
        message: `Field berikut tidak boleh diubah lewat PATCH; gunakan endpoint /transition: ${forbiddenUsed.join(", ")}.`,
        details: { fields: forbiddenUsed },
      },
    };
  }

  const expectedVersion = body.version;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion)) {
    return {
      ok: false,
      error: {
        code: "VERSION_REQUIRED",
        message: "Field version (integer) wajib disertakan untuk optimistic locking.",
      },
    };
  }

  const patchFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "version") continue;
    if (ALLOWED_PATCH_FIELDS.has(key)) {
      patchFields[key] = value;
    }
  }

  if (Object.keys(patchFields).length === 0) {
    return {
      ok: false,
      error: {
        code: "NO_VALID_FIELDS",
        message: "Tidak ada field valid yang dikirim untuk diperbarui.",
      },
    };
  }

  // Merge effective values for guardrail checks
  const nextVariant = String(
    ("variant" in patchFields ? patchFields.variant : ctx.item.variant) ?? "",
  ).toUpperCase();
  const nextParentId =
    "parent_item_id" in patchFields
      ? patchFields.parent_item_id
      : ctx.item.parent_item_id;
  const nextDiffNotes =
    "variant_diff_notes" in patchFields
      ? patchFields.variant_diff_notes
      : ctx.item.variant_diff_notes;
  const nextOwnerId =
    "current_owner_id" in patchFields
      ? patchFields.current_owner_id
      : ctx.item.current_owner_id;

  const guardrailError = checkPatchGuardrails(ctx, {
    nextVariant,
    nextParentId: normalizeValue(nextParentId) as string | null,
    nextDiffNotes: normalizeValue(nextDiffNotes) as string | null,
    nextOwnerId: normalizeValue(nextOwnerId) as string | null,
  });
  if (guardrailError) {
    return { ok: false, error: guardrailError };
  }

  const diffs = computePatchDiff(ctx.item, patchFields);
  return {
    ok: true,
    value: {
      expectedVersion,
      fields: patchFields,
      diffs,
    },
  };
}

function checkPatchGuardrails(
  ctx: PatchValidationContext,
  next: {
    nextVariant: string;
    nextParentId: string | null;
    nextDiffNotes: string | null;
    nextOwnerId: string | null;
  },
): DomainError | null {
  // Paused lane (MC) must remain held or dropped
  if (
    (ctx.lane.is_paused || ctx.item.lane_code === "MC") &&
    ctx.item.status !== "held" &&
    ctx.item.status !== "dropped"
  ) {
    return {
      code: "LANE_PAUSED",
      message: `Lane ${ctx.item.lane_code} sedang dijeda (paused). Item harus tetap berstatus held atau dropped sampai owner mengaktifkan kembali lane.`,
      details: { laneCode: ctx.item.lane_code, status: ctx.item.status },
    };
  }

  // Variant B requires parent_item_id and variant_diff_notes
  if (
    next.nextVariant === "B" &&
    (!next.nextParentId || !next.nextDiffNotes?.trim())
  ) {
    return {
      code: "VARIANT_B_INCOMPLETE",
      message:
        "Varian B wajib memiliki parent_item_id dan variant_diff_notes.",
      details: { itemCode: ctx.item.code },
    };
  }

  // Campaign with requires_product_link must not get a current_owner_id
  if (ctx.campaign?.requires_product_link && next.nextOwnerId) {
    return {
      code: "PRODUCT_LINK_CAMPAIGN_BLOCKED",
      message:
        "Kampanye dengan kewajiban tautan produk tidak boleh memiliki current_owner_id.",
      details: { campaignId: ctx.campaign.id },
    };
  }

  return null;
}
