import { describe, expect, it } from "vitest";
import {
  extractDriveFileId,
  isValidDriveUrl,
  resolveItemPrefix,
  validateTransition,
  type TransitionContext,
} from "../../src/lib/domain";

const DRIVE_VIDEO = "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view";
const DRIVE_CAPTION = "https://docs.google.com/document/d/1CapTionDocId123456789/edit";
const DRIVE_SRT = "https://drive.google.com/file/d/1SrtFileId123456789/view";

function makeCtx(overrides?: Partial<TransitionContext>): TransitionContext {
  return {
    item: {
      id: "item-1",
      code: "CF-101",
      lane_code: "CF",
      status: "production",
      version: 1,
      variant: "A",
    },
    actor: {
      personId: "person-1",
      role: "production",
      label: "Kipli",
    },
    lane: {
      code: "CF",
      is_paused: false,
    },
    campaign: null,
    assets: [],
    hasPublisherAssigned: true,
    lastFailedQcAssetVersion: null,
    ...overrides,
  };
}

describe("codes & Drive helpers", () => {
  it("resolves canonical prefixes per lane, variant, and subtype", () => {
    expect(resolveItemPrefix("MC")).toBe("MC-");
    expect(resolveItemPrefix("CF")).toBe("CF-");
    expect(resolveItemPrefix("CD", "A")).toBe("CD-");
    expect(resolveItemPrefix("CD", "B")).toBe("KK-");
    expect(resolveItemPrefix("NC-CF")).toBe("NC-");
    expect(resolveItemPrefix("NC-CD")).toBe("NC-");
    expect(resolveItemPrefix("MICROSTOCK", null, "VIDEO")).toBe("MSV-");
    expect(resolveItemPrefix("MICROSTOCK", null, "IMAGE")).toBe("MSI-");
    expect(resolveItemPrefix("SFE")).toBe("SFE-");
    expect(resolveItemPrefix("TOON")).toBe("TE-");
  });

  it("extracts Google Drive file IDs and validates Drive URLs", () => {
    expect(extractDriveFileId(DRIVE_VIDEO)).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(extractDriveFileId("https://drive.google.com/open?id=abc_123-XYZ")).toBe(
      "abc_123-XYZ",
    );
    expect(extractDriveFileId("https://drive.google.com/drive/folders/folder999")).toBe(
      "folder999",
    );
    expect(isValidDriveUrl(DRIVE_VIDEO)).toBe(true);
    expect(isValidDriveUrl(DRIVE_CAPTION)).toBe(true);
    expect(isValidDriveUrl("https://example.com/video.mp4")).toBe(false);
    expect(isValidDriveUrl("not-a-url")).toBe(false);
  });
});

describe("§7.2 transition matrix", () => {
  it("rejects invalid transitions with INVALID_TRANSITION", () => {
    const res = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "intake" } }),
      { toStatus: "published" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("INVALID_TRANSITION");
  });

  it("allows §7.2 draft -> intake and published -> submitted/reviewing transitions", () => {
    const draftToIntake = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "draft" } }),
      { toStatus: "intake" },
    );
    expect(draftToIntake.ok).toBe(true);

    const pubToSubmitted = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "published" } }),
      { toStatus: "submitted" },
    );
    expect(pubToSubmitted.ok).toBe(true);

    const pubToReviewing = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "published" } }),
      { toStatus: "reviewing" },
    );
    expect(pubToReviewing.ok).toBe(true);
  });

  it("rejects jump transitions draft->ready, production->published, ready->reviewing", () => {
    const cases: Array<[string, string]> = [
      ["draft", "ready_to_publish"],
      ["production", "published"],
      ["ready_to_publish", "reviewing"],
    ];
    for (const [from, to] of cases) {
      const res = validateTransition(
        makeCtx({ item: { ...makeCtx().item, status: from as never } }),
        { toStatus: to as never },
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("INVALID_TRANSITION");
    }
  });

  it("rejects transitioning out of terminal dropped/finished status", () => {
    const dropped = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "dropped" } }),
      { toStatus: "intake" },
    );
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) expect(dropped.error.code).toBe("INVALID_TRANSITION");

    const finished = validateTransition(
      makeCtx({ item: { ...makeCtx().item, status: "finished" } }),
      { toStatus: "published" },
    );
    expect(finished.ok).toBe(false);
    if (!finished.ok) expect(finished.error.code).toBe("INVALID_TRANSITION");
  });
});

describe("AC-03: QC separation of duties", () => {
  it("blocks production from skipping QC (production -> ready_to_publish)", () => {
    const res = validateTransition(makeCtx(), { toStatus: "ready_to_publish" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("INVALID_TRANSITION");
  });

  it("blocks production from QC PASS (handoff_qc -> ready_to_publish)", () => {
    const res = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "handoff_qc" },
        actor: { personId: "p-1", role: "production" },
      }),
      { toStatus: "ready_to_publish" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("QC_PASS_FORBIDDEN");
  });

  it("allows manager and owner to QC PASS", () => {
    const managerRes = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "handoff_qc" },
        actor: { personId: "p-2", role: "manager" },
        assets: [
          { kind: "final_video", version: 1, is_current: true, drive_url: DRIVE_VIDEO },
        ],
      }),
      { toStatus: "ready_to_publish" },
    );
    expect(managerRes.ok).toBe(true);
    if (managerRes.ok) {
      expect(managerRes.value.qcDecision).toBe("pass");
      expect(managerRes.value.qcAssetVersion).toBe(1);
    }

    const ownerRes = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "handoff_qc" },
        actor: { personId: "p-3", role: "owner" },
      }),
      { toStatus: "ready_to_publish" },
    );
    expect(ownerRes.ok).toBe(true);
  });
});

describe("AC-04: handoff_qc asset guardrails", () => {
  it("fails without final_video, caption_text (video lanes), and srt (clipping lanes)", () => {
    const noVideo = validateTransition(makeCtx({ assets: [] }), {
      toStatus: "handoff_qc",
    });
    expect(noVideo.ok).toBe(false);
    if (!noVideo.ok) expect(noVideo.error.code).toBe("MISSING_FINAL_VIDEO");

    const noCaption = validateTransition(
      makeCtx({
        assets: [
          { kind: "final_video", version: 1, is_current: true, drive_url: DRIVE_VIDEO },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(noCaption.ok).toBe(false);
    if (!noCaption.ok) expect(noCaption.error.code).toBe("MISSING_CAPTION_TEXT");

    const noSrt = validateTransition(
      makeCtx({
        assets: [
          { kind: "final_video", version: 1, is_current: true, drive_url: DRIVE_VIDEO },
          { kind: "caption_txt", version: 1, is_current: true, drive_url: DRIVE_CAPTION },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(noSrt.ok).toBe(false);
    if (!noSrt.ok) expect(noSrt.error.code).toBe("MISSING_SRT");

    const complete = validateTransition(
      makeCtx({
        assets: [
          { kind: "final_video", version: 1, is_current: true, drive_url: DRIVE_VIDEO },
          { kind: "caption_txt", version: 1, is_current: true, drive_url: DRIVE_CAPTION },
          { kind: "srt", version: 1, is_current: true, drive_url: DRIVE_SRT },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(complete.ok).toBe(true);
  });

  it("requires provenance_note for MSI items", () => {
    const missing = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, code: "MSI-001", lane_code: "MICROSTOCK" },
        lane: { code: "MICROSTOCK", is_paused: false },
        assets: [
          { kind: "final_video", version: 1, is_current: true, drive_url: DRIVE_VIDEO },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("MISSING_PROVENANCE_NOTE");

    const ok = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, code: "MSI-001", lane_code: "MICROSTOCK" },
        lane: { code: "MICROSTOCK", is_paused: false },
        assets: [
          {
            kind: "final_video",
            version: 1,
            is_current: true,
            drive_url: DRIVE_VIDEO,
            provenance_note: "Original vector export from Illustrator",
          },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(ok.ok).toBe(true);
  });
});

describe("AC-05: QC revision & resubmit version check", () => {
  it("requires non-empty QC notes when returning to revision or production", () => {
    const res = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "handoff_qc" },
        actor: { personId: "p-2", role: "manager" },
      }),
      { toStatus: "revision", qcNotes: "   " },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("QC_NOTES_REQUIRED");

    const ok = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "handoff_qc" },
        actor: { personId: "p-2", role: "manager" },
      }),
      { toStatus: "revision", qcNotes: "Potong intro 2 detik" },
    );
    expect(ok.ok).toBe(true);
  });

  it("blocks resubmit from revision unless final_video version is newer than failed QC", () => {
    const stale = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "revision" },
        lastFailedQcAssetVersion: 2,
        assets: [
          { kind: "final_video", version: 2, is_current: true, drive_url: DRIVE_VIDEO },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_NEEDS_NEW_ASSET_VERSION");

    const newer = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "revision" },
        lastFailedQcAssetVersion: 2,
        assets: [
          { kind: "final_video", version: 3, is_current: true, drive_url: DRIVE_VIDEO },
        ],
      }),
      { toStatus: "handoff_qc" },
    );
    expect(newer.ok).toBe(true);
  });
});

describe("AC-06, AC-07, Variant B, and hold/drop/block reasons", () => {
  it("blocks requires_product_link campaigns from assigned (AC-06)", () => {
    const res = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, status: "intake" },
        campaign: { id: "camp-1", requires_product_link: true },
      }),
      { toStatus: "assigned" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("PRODUCT_LINK_CAMPAIGN_BLOCKED");
  });

  it("blocks paused MC lane except held/dropped (AC-07)", () => {
    const blocked = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, code: "MC-001", lane_code: "MC", status: "held" },
        lane: { code: "MC", is_paused: true },
      }),
      { toStatus: "production" },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("LANE_PAUSED");

    const dropOk = validateTransition(
      makeCtx({
        item: { ...makeCtx().item, code: "MC-001", lane_code: "MC", status: "held" },
        lane: { code: "MC", is_paused: true },
      }),
      { toStatus: "dropped", droppedReason: "Lane MC dijeda" },
    );
    expect(dropOk.ok).toBe(true);
  });

  it("blocks TOON publishing when no publisher is assigned (AC-07)", () => {
    const res = validateTransition(
      makeCtx({
        item: {
          ...makeCtx().item,
          code: "TE-001",
          lane_code: "TOON",
          status: "ready_to_publish",
        },
        lane: { code: "TOON", is_paused: false },
        hasPublisherAssigned: false,
      }),
      { toStatus: "publishing" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("TOON_NO_PUBLISHER");
  });

  it("requires parent_item_id and variant_diff_notes for Variant B ready_to_publish", () => {
    const res = validateTransition(
      makeCtx({
        item: {
          ...makeCtx().item,
          code: "KK-001",
          lane_code: "CD",
          status: "handoff_qc",
          variant: "B",
          parent_item_id: null,
          variant_diff_notes: null,
        },
        actor: { personId: "p-2", role: "manager" },
        lane: { code: "CD", is_paused: false },
      }),
      { toStatus: "ready_to_publish" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VARIANT_B_INCOMPLETE");
  });

  it("requires reasons for blocked, dropped, and held", () => {
    const blocked = validateTransition(makeCtx(), { toStatus: "blocked" });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("BLOCKED_REASON_REQUIRED");

    const dropped = validateTransition(makeCtx(), { toStatus: "dropped" });
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) expect(dropped.error.code).toBe("DROPPED_REASON_REQUIRED");

    const held = validateTransition(makeCtx(), { toStatus: "held" });
    expect(held.ok).toBe(false);
    if (!held.ok) expect(held.error.code).toBe("HELD_REASON_REQUIRED");
  });
});
