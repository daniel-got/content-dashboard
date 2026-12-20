import { describe, expect, it } from "vitest";
import {
  canRolePatchItem,
  computePatchDiff,
  validateItemPatch,
  type PatchValidationContext,
} from "../../src/lib/domain";

function makeCtx(
  overrides: Partial<PatchValidationContext> = {},
): PatchValidationContext {
  return {
    item: {
      id: "item-1",
      code: "SFE-001",
      lane_code: "SFE",
      status: "assigned",
      version: 2,
      variant: "A",
      parent_item_id: null,
      variant_diff_notes: null,
      current_owner_id: null,
      title: "Judul Lama",
      priority: "P2",
      angle_hook: "Hook lama",
      brief_text: "Brief lama",
      caption_text: "Caption lama",
      scheduled_publish_at: null,
      internal_deadline_at: null,
      target_date: "2026-12-21",
      next_action: "Kerjakan",
      ...overrides.item,
    },
    actorRole: overrides.actorRole ?? "manager",
    lane: overrides.lane ?? { code: "SFE", is_paused: false },
    campaign: overrides.campaign ?? null,
  };
}

describe("M7.1 item patch domain validation", () => {
  it("allows manager and owner roles to patch target fields", () => {
    expect(canRolePatchItem("manager")).toBe(true);
    expect(canRolePatchItem("owner")).toBe(true);

    const res = validateItemPatch(makeCtx({ actorRole: "manager" }), {
      version: 2,
      title: "Judul Baru",
      angle_hook: "Hook baru",
      brief_text: "Brief baru",
      caption_text: "Caption baru",
      current_owner_id: "person-1",
      scheduled_publish_at: "2026-12-25T10:00:00Z",
      internal_deadline_at: "2026-12-24T10:00:00Z",
      target_date: "2026-12-25",
      priority: "P1",
      next_action: "Review manager",
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.expectedVersion).toBe(2);
    expect(Object.keys(res.value.fields)).toHaveLength(10);
    expect(res.value.diffs.length).toBe(10);
  });

  it("rejects production, publisher, and viewer with FORBIDDEN_PATCH_ROLE", () => {
    for (const role of ["production", "publisher", "viewer"] as const) {
      expect(canRolePatchItem(role)).toBe(false);
      const res = validateItemPatch(makeCtx({ actorRole: role }), {
        version: 2,
        title: "Coba ubah",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("FORBIDDEN_PATCH_ROLE");
        expect(res.error.message).toMatch(/manager|owner/i);
      }
    }
  });

  it("rejects missing or non-integer version", () => {
    const missing = validateItemPatch(makeCtx(), { title: "Baru" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("VERSION_REQUIRED");

    const floatVer = validateItemPatch(makeCtx(), {
      version: 2.5,
      title: "Baru",
    });
    expect(floatVer.ok).toBe(false);
    if (!floatVer.ok) expect(floatVer.error.code).toBe("VERSION_REQUIRED");
  });

  it("rejects forbidden status/reason fields", () => {
    const res = validateItemPatch(makeCtx(), {
      version: 2,
      status: "published",
      held_reason: "test",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN_PATCH_FIELD");
  });

  it("computes old -> new diffs only for changed fields", () => {
    const diffs = computePatchDiff(
      { title: "Sama", priority: "P2", next_action: null },
      { title: "Sama", priority: "P1", next_action: "Kirim ke QC" },
    );
    expect(diffs).toEqual([
      { field: "priority", old: "P2", new: "P1" },
      { field: "next_action", old: null, new: "Kirim ke QC" },
    ]);
  });

  it("enforces Variant B requires parent_item_id and variant_diff_notes", () => {
    const noParent = validateItemPatch(makeCtx(), {
      version: 2,
      variant: "B",
      variant_diff_notes: "Beda hook",
    });
    expect(noParent.ok).toBe(false);
    if (!noParent.ok) expect(noParent.error.code).toBe("VARIANT_B_INCOMPLETE");

    const noNotes = validateItemPatch(makeCtx(), {
      version: 2,
      variant: "B",
      parent_item_id: "parent-1",
      variant_diff_notes: "   ",
    });
    expect(noNotes.ok).toBe(false);
    if (!noNotes.ok) expect(noNotes.error.code).toBe("VARIANT_B_INCOMPLETE");

    const validB = validateItemPatch(makeCtx(), {
      version: 2,
      variant: "B",
      parent_item_id: "parent-1",
      variant_diff_notes: "Beda hook pembuka",
    });
    expect(validB.ok).toBe(true);
  });

  it("enforces paused lane (MC) remains held or dropped", () => {
    const blockedMc = validateItemPatch(
      makeCtx({
        item: {
          id: "mc-1",
          code: "MC-001",
          lane_code: "MC",
          status: "production",
          version: 1,
        },
        lane: { code: "MC", is_paused: true },
      }),
      { version: 1, title: "Ubah MC" },
    );
    expect(blockedMc.ok).toBe(false);
    if (!blockedMc.ok) expect(blockedMc.error.code).toBe("LANE_PAUSED");

    const heldMc = validateItemPatch(
      makeCtx({
        item: {
          id: "mc-1",
          code: "MC-001",
          lane_code: "MC",
          status: "held",
          version: 1,
        },
        lane: { code: "MC", is_paused: true },
      }),
      { version: 1, title: "Ubah MC held" },
    );
    expect(heldMc.ok).toBe(true);
  });

  it("blocks assigning current_owner_id on requires_product_link campaigns", () => {
    const res = validateItemPatch(
      makeCtx({
        campaign: { id: "camp-1", requires_product_link: true },
      }),
      { version: 2, current_owner_id: "person-1" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("PRODUCT_LINK_CAMPAIGN_BLOCKED");
    }
  });
});
