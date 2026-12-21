import { describe, expect, it } from "vitest";
import {
  canRecordPublication,
  checkAccountMatchesItemLane,
  checkPublicationAllowedForCampaign,
  isValidHttpUrl,
  validateTransition,
  type TransitionContext,
} from "@/lib/domain";

function makeBaseCtx(overrides: Partial<TransitionContext> = {}): TransitionContext {
  return {
    item: {
      id: "item-1",
      code: "NC-024",
      lane_code: "NC-CF",
      status: "published",
      version: 1,
      current_owner_id: "person-1",
    },
    actor: {
      personId: "person-1",
      role: "manager",
      label: "Manager",
    },
    lane: {
      code: "NC-CF",
      is_paused: false,
    },
    campaign: null,
    assets: [],
    hasPublisherAssigned: true,
    publicationCount: 0,
    ...overrides,
  };
}

describe("M8 publication & submission guardrails", () => {
  it("validates http/https URLs", () => {
    expect(isValidHttpUrl("https://www.tiktok.com/@muse/video/123")).toBe(true);
    expect(isValidHttpUrl("http://youtu.be/abc")).toBe(true);
    expect(isValidHttpUrl("ftp://example.com/file")).toBe(false);
    expect(isValidHttpUrl("not-a-url")).toBe(false);
    expect(isValidHttpUrl("")).toBe(false);
  });

  it("canRecordPublication allows manager, owner, and assigned publisher; rejects production on others", () => {
    const item = { current_owner_id: "person-pub" };
    const assignments = [
      { person_id: "person-prod", role_in_item: "production" },
      { person_id: "person-pub", role_in_item: "publisher" },
    ];

    expect(canRecordPublication({ id: "person-mgr", role: "manager" }, item, assignments)).toBe(true);
    expect(canRecordPublication({ id: "person-own", role: "owner" }, item, assignments)).toBe(true);
    expect(canRecordPublication({ id: "person-pub", role: "publisher" }, item, assignments)).toBe(true);
    expect(canRecordPublication({ id: "person-other-pub", role: "publisher" }, item, assignments)).toBe(false);
    expect(canRecordPublication({ id: "person-prod", role: "production" }, item, assignments)).toBe(false);
    expect(canRecordPublication({ id: "person-other-prod", role: "production" }, item, assignments)).toBe(false);
  });

  it("checkAccountMatchesItemLane rejects mismatched lane or inactive account", () => {
    expect(
      checkAccountMatchesItemLane({ id: "a1", lane_codes: ["NC-CF", "CF"], is_active: true }, "NC-CF"),
    ).toBeNull();

    const mismatch = checkAccountMatchesItemLane(
      { id: "a2", lane_codes: ["SFE"], is_active: true },
      "NC-CF",
    );
    expect(mismatch?.code).toBe("ACCOUNT_LANE_MISMATCH");

    const inactive = checkAccountMatchesItemLane(
      { id: "a3", lane_codes: ["NC-CF"], is_active: false },
      "NC-CF",
    );
    expect(inactive?.code).toBe("ACCOUNT_INACTIVE");
  });

  it("checkPublicationAllowedForCampaign blocks product-link campaigns", () => {
    expect(checkPublicationAllowedForCampaign(null)).toBeNull();
    expect(
      checkPublicationAllowedForCampaign({ id: "c1", requires_product_link: false }),
    ).toBeNull();

    const blocked = checkPublicationAllowedForCampaign({
      id: "c2",
      requires_product_link: true,
    });
    expect(blocked?.code).toBe("PRODUCT_LINK_CAMPAIGN_BLOCKED");
  });

  it("allows published -> reviewing only when at least one publication is recorded", () => {
    const blocked = validateTransition(makeBaseCtx({ publicationCount: 0 }), {
      toStatus: "reviewing",
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe("PUBLICATION_REQUIRED_FOR_REVIEWING");
    }

    const allowed = validateTransition(makeBaseCtx({ publicationCount: 1 }), {
      toStatus: "reviewing",
    });
    expect(allowed.ok).toBe(true);
  });
});
