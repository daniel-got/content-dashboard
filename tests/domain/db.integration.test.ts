import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createItem,
  executeTransition,
  registerAsset,
  registerPublication,
  registerSubmission,
  type ItemStatus,
  type TransitionContext,
} from "../../src/lib/domain";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const MARKER = `M1TEST-${Date.now()}`;

function loadEnvLocal(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const content = readFileSync(envPath, "utf8");
  const vars: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    vars[key] = val;
  }
  return vars;
}

const fileEnv = loadEnvLocal();
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY ?? "";

const canRunIntegration =
  supabaseUrl.includes(DEV_PROJECT_REF) && Boolean(serviceRoleKey);

if (!canRunIntegration) {
  console.warn(
    `Skipping db.integration.test.ts: requires NEXT_PUBLIC_SUPABASE_URL targeting dev project ref "${DEV_PROJECT_REF}" and SUPABASE_SERVICE_ROLE_KEY.`,
  );
}

describe.skipIf(!canRunIntegration)("M1 DB integration tests (dev cloud)", () => {
  let supabase: SupabaseClient;
  let personId: string;
  let accountId: string;
  let campaignId: string;
  const createdItemIds: string[] = [];

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: person, error: personErr } = await supabase
      .from("people")
      .select("id")
      .limit(1)
      .single();
    if (personErr || !person) throw new Error("No seeded person found.");
    personId = person.id as string;

    const { data: account, error: accErr } = await supabase
      .from("accounts")
      .select("id")
      .eq("is_active", true)
      .contains("lane_codes", ["CF"])
      .limit(1)
      .single();
    if (accErr || !account) throw new Error("No seeded account found.");
    accountId = account.id as string;

    const { data: campaign, error: campErr } = await supabase
      .from("campaigns")
      .select("id")
      .eq("requires_product_link", false)
      .limit(1)
      .single();
    if (campErr || !campaign) throw new Error("No seeded non-product-link campaign found.");
    campaignId = campaign.id as string;
  });

  afterAll(async () => {
    if (createdItemIds.length === 0) return;
    await supabase.from("activity_log").delete().in("item_id", createdItemIds);
    await supabase.from("qc_reviews").delete().in("item_id", createdItemIds);
    await supabase.from("publications").delete().in("item_id", createdItemIds);
    await supabase.from("submissions").delete().in("item_id", createdItemIds);
    await supabase.from("assets").delete().in("item_id", createdItemIds);
    await supabase.from("item_assignments").delete().in("item_id", createdItemIds);
    await supabase.from("items").delete().in("id", createdItemIds);
  });

  it("AC-02: two concurrent createItem calls for CD produce distinct sequential CD-xxx codes", async () => {
    const [a, b] = await Promise.all([
      createItem(supabase, {
        laneCode: "CD",
        title: `${MARKER}-concurrent-A`,
        actorPersonId: personId,
        actorLabel: "test",
      }),
      createItem(supabase, {
        laneCode: "CD",
        title: `${MARKER}-concurrent-B`,
        actorPersonId: personId,
        actorLabel: "test",
      }),
    ]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    createdItemIds.push(a.value.id as string, b.value.id as string);

    const codeA = a.value.code as string;
    const codeB = b.value.code as string;
    expect(codeA).toMatch(/^CD-\d{3,}$/);
    expect(codeB).toMatch(/^CD-\d{3,}$/);
    expect(codeA).not.toBe(codeB);

    const numA = Number(codeA.replace("CD-", ""));
    const numB = Number(codeB.replace("CD-", ""));
    expect(Math.abs(numA - numB)).toBe(1);
  });

  it("registerAsset increments version and keeps only one is_current = true", async () => {
    const created = await createItem(supabase, {
      laneCode: "SFE",
      title: `${MARKER}-asset-version`,
      actorPersonId: personId,
      actorLabel: "test",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const itemId = created.value.id as string;
    createdItemIds.push(itemId);

    const v1 = await registerAsset(supabase, {
      itemId,
      kind: "final_video",
      driveUrl: "https://drive.google.com/file/d/m1test_v1/view",
      uploadedBy: personId,
    });
    const v2 = await registerAsset(supabase, {
      itemId,
      kind: "final_video",
      driveUrl: "https://drive.google.com/file/d/m1test_v2/view",
      uploadedBy: personId,
    });

    expect(v1.ok).toBe(true);
    expect(v2.ok).toBe(true);
    if (!v1.ok || !v2.ok) return;

    expect(v1.value.version).toBe(1);
    expect(v2.value.version).toBe(2);

    const { data: rows } = await supabase
      .from("assets")
      .select("version, is_current")
      .eq("item_id", itemId)
      .eq("kind", "final_video")
      .order("version", { ascending: true });

    expect(rows).toEqual([
      { version: 1, is_current: false },
      { version: 2, is_current: true },
    ]);
  });

  it("executeTransition updates status + qc_reviews + activity_log atomically and rejects stale version", async () => {
    const created = await createItem(supabase, {
      laneCode: "SFE",
      title: `${MARKER}-transition`,
      actorPersonId: personId,
      actorLabel: "test",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const itemId = created.value.id as string;
    const itemCode = created.value.code as string;
    createdItemIds.push(itemId);

    // Move item straight to handoff_qc via DB setup so we can test QC PASS RPC atomically
    await supabase
      .from("items")
      .update({ status: "handoff_qc" })
      .eq("id", itemId);

    const ctx: TransitionContext = {
      item: {
        id: itemId,
        code: itemCode,
        lane_code: "SFE",
        status: "handoff_qc" as ItemStatus,
        version: created.value.version as number,
      },
      actor: { personId, role: "owner", label: "Isnt" },
      lane: { code: "SFE", is_paused: false },
      assets: [
        {
          kind: "final_video",
          version: 1,
          is_current: true,
          drive_url: "https://drive.google.com/file/d/m1test_qc/view",
        },
      ],
      hasPublisherAssigned: true,
    };

    const passRes = await executeTransition(supabase, ctx, {
      toStatus: "ready_to_publish",
      expectedVersion: created.value.version as number,
      qcNotes: "OK",
    });
    expect(passRes.ok).toBe(true);

    const { data: qcRows } = await supabase
      .from("qc_reviews")
      .select("decision")
      .eq("item_id", itemId);
    expect(qcRows?.length).toBe(1);
    expect(qcRows?.[0]?.decision).toBe("pass");

    const { data: logRows } = await supabase
      .from("activity_log")
      .select("action, from_status, to_status")
      .eq("item_id", itemId)
      .eq("action", "transition");
    expect(logRows?.length).toBe(1);
    expect(logRows?.[0]).toEqual({
      action: "transition",
      from_status: "handoff_qc",
      to_status: "ready_to_publish",
    });

    // Stale version conflict
    const staleRes = await executeTransition(
      supabase,
      {
        ...ctx,
        item: { ...ctx.item, status: "ready_to_publish" },
      },
      {
        toStatus: "publishing",
        expectedVersion: created.value.version as number, // stale!
      },
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) expect(staleRes.error.code).toBe("VERSION_CONFLICT");
  });

  it("AC-08: rejects duplicate publications and duplicate submissions", async () => {
    const created = await createItem(supabase, {
      laneCode: "CF",
      title: `${MARKER}-antidup`,
      actorPersonId: personId,
      actorLabel: "test",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const itemId = created.value.id as string;
    createdItemIds.push(itemId);

    const pubUrl = `https://www.tiktok.com/@muse/video/${MARKER}`;
    const pub1 = await registerPublication(supabase, {
      itemId,
      platform: "tiktok",
      accountId,
      publishedUrl: pubUrl,
      actorPersonId: personId,
      actorLabel: "test",
    });
    expect(pub1.ok).toBe(true);

    const pubDup = await registerPublication(supabase, {
      itemId,
      platform: "tiktok",
      accountId,
      publishedUrl: `${pubUrl}-2`,
      actorPersonId: personId,
      actorLabel: "test",
    });
    expect(pubDup.ok).toBe(false);
    if (!pubDup.ok) expect(pubDup.error.code).toBe("DUPLICATE_PUBLICATION");

    const sub1 = await registerSubmission(supabase, {
      itemId,
      campaignId,
      submittedBy: personId,
      actorLabel: "test",
    });
    expect(sub1.ok).toBe(true);

    const subDup = await registerSubmission(supabase, {
      itemId,
      campaignId,
      submittedBy: personId,
      actorLabel: "test",
    });
    expect(subDup.ok).toBe(false);
    if (!subDup.ok) expect(subDup.error.code).toBe("DUPLICATE_SUBMISSION");
  });
});
