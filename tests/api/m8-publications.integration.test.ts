import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `M8TEST-${Date.now()}`;

function loadEnvLocal(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const vars: Record<string, string> = {};
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    vars[trimmed.slice(0, idx).trim()] = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return vars;
}

const fileEnv = loadEnvLocal();
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY ?? "";

const hasDevEnv =
  supabaseUrl.includes(DEV_PROJECT_REF) && Boolean(serviceRoleKey);

let serverReachable = false;
if (hasDevEnv) {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/items`);
    serverReachable = res.status > 0;
  } catch {
    serverReachable = false;
  }
}

const canRun = hasDevEnv && serverReachable;

if (!canRun) {
  console.warn(
    `Skipping m8-publications.integration.test.ts: devEnv=${hasDevEnv}, serverReachable=${serverReachable} (${BASE_URL}).`,
  );
}

function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeRawToken(): string {
  return `mcos_m8_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M8 publications, submissions, and assets integration tests", () => {
  let supabase: SupabaseClient;
  let managerId: string;
  let productionId: string;
  let managerToken: string;
  let productionToken: string;

  let testLaneAccountId: string;
  let otherLaneAccountId: string;
  let normalCampaignId: string;
  let productLinkCampaignId: string;

  let testItemId: string;
  let testItemCode: string;
  let plItemId: string;
  let plItemCode: string;

  const createdTokenIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdCampaignIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: people } = await supabase
      .from("people")
      .select("id, name, system_role")
      .eq("is_active", true);

    const mgr = (people ?? []).find(
      (p) => p.system_role === "manager" || p.system_role === "owner",
    );
    const prod = (people ?? []).find((p) => p.system_role === "production");
    if (!mgr || !prod) {
      throw new Error("Missing active manager/owner or production actor in dev DB");
    }
    managerId = mgr.id as string;
    productionId = prod.id as string;

    managerToken = makeRawToken();
    productionToken = makeRawToken();

    const { data: tokRows, error: tokErr } = await supabase
      .from("agent_tokens")
      .insert([
        {
          person_id: managerId,
          name: `${MARKER}-mgr`,
          token_hash: sha256(managerToken),
          scopes: ["read", "write:own-queue"],
        },
        {
          person_id: productionId,
          name: `${MARKER}-prod`,
          token_hash: sha256(productionToken),
          scopes: ["read", "write:own-queue"],
        },
      ])
      .select("id");
    if (tokErr) throw tokErr;
    for (const r of tokRows ?? []) createdTokenIds.push(r.id as string);

    // Find an active account in NC-CF (or SFE) and an account NOT in that lane
    const { data: accounts } = await supabase
      .from("accounts")
      .select("id, platform, lane_codes")
      .eq("is_active", true);

    const targetLane = "NC-CF";
    const matchingAcc = (accounts ?? []).find((a) =>
      ((a.lane_codes as string[]) ?? []).includes(targetLane),
    );
    const nonMatchingAcc = (accounts ?? []).find(
      (a) => !((a.lane_codes as string[]) ?? []).includes(targetLane),
    );
    if (!matchingAcc || !nonMatchingAcc) {
      throw new Error("Need at least one matching and one non-matching active account");
    }
    testLaneAccountId = matchingAcc.id as string;
    otherLaneAccountId = nonMatchingAcc.id as string;

    // Create two test campaigns: one normal, one requires_product_link = true
    const { data: campRows, error: campErr } = await supabase
      .from("campaigns")
      .insert([
        {
          source: "konten_com",
          title: `${MARKER} Normal Campaign`,
          requires_product_link: false,
        },
        {
          source: "trybuzzer",
          title: `${MARKER} Product Link Campaign`,
          requires_product_link: true,
        },
      ])
      .select("id, requires_product_link");
    if (campErr) throw campErr;
    for (const c of campRows ?? []) {
      createdCampaignIds.push(c.id as string);
      if (c.requires_product_link) productLinkCampaignId = c.id as string;
      else normalCampaignId = c.id as string;
    }

    // Create two test items
    testItemCode = `M8T-${Date.now().toString().slice(-5)}`;
    plItemCode = `M8P-${Date.now().toString().slice(-5)}`;

    const { data: itemRows, error: itemErr } = await supabase
      .from("items")
      .insert([
        {
          code: testItemCode,
          lane_code: targetLane,
          campaign_id: normalCampaignId,
          title: `${MARKER} Normal Item`,
          status: "publishing",
          current_owner_id: managerId,
        },
        {
          code: plItemCode,
          lane_code: targetLane,
          campaign_id: productLinkCampaignId,
          title: `${MARKER} Product Link Item`,
          status: "intake",
          current_owner_id: managerId,
        },
      ])
      .select("id, code");
    if (itemErr) throw itemErr;
    for (const row of itemRows ?? []) {
      createdItemIds.push(row.id as string);
      if (row.code === testItemCode) testItemId = row.id as string;
      else plItemId = row.id as string;
    }

    // Assign production actor as production (NOT publisher) on testItem
    await supabase.from("item_assignments").insert({
      item_id: testItemId,
      person_id: productionId,
      role_in_item: "production",
    });
  });

  afterAll(async () => {
    if (!supabase) return;
    if (createdItemIds.length > 0) {
      await supabase.from("chat_message_items").delete().in("item_id", createdItemIds);
      const { data: msgs } = await supabase
        .from("chat_messages")
        .select("id")
        .or(
          createdItemIds
            .map((id) => `dedupe_key.like.publication:%,dedupe_key.like.submission:%`)
            .join(","),
        );
      // Clean up system messages referencing our test item codes
      await supabase
        .from("chat_messages")
        .delete()
        .or(`body.ilike.%#${testItemCode}%,body.ilike.%#${plItemCode}%`);
      void msgs;
      await supabase.from("activity_log").delete().in("item_id", createdItemIds);
      await supabase.from("items").delete().in("id", createdItemIds);
    }
    if (createdCampaignIds.length > 0) {
      await supabase.from("campaigns").delete().in("id", createdCampaignIds);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
    if (createdIdempotencyKeys.length > 0) {
      await supabase
        .from("api_idempotency")
        .delete()
        .in("idempotency_key", createdIdempotencyKeys);
    }
  });

  it("rejects production actor recording publication on item where they are not publisher", async () => {
    const key = `${MARKER}-prod-pub`;
    createdIdempotencyKeys.push(key);
    const res = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/publications`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${productionToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({
        platform: "TikTok",
        account_id: testLaneAccountId,
        published_url: `https://www.tiktok.com/@test/video/${Date.now()}1`,
      }),
    });
    expect(res.status).toBe(403);
  });

  it("rejects account from a different lane and rejects product-link campaign", async () => {
    const key1 = `${MARKER}-wrong-lane`;
    createdIdempotencyKeys.push(key1);
    const resLane = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/publications`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key1,
      },
      body: JSON.stringify({
        platform: "TikTok",
        account_id: otherLaneAccountId,
        published_url: `https://www.tiktok.com/@test/video/${Date.now()}2`,
      }),
    });
    expect(resLane.status).toBe(422);

    const key2 = `${MARKER}-pl-camp`;
    createdIdempotencyKeys.push(key2);
    const resPl = await fetch(`${BASE_URL}/api/v1/items/${plItemCode}/publications`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key2,
      },
      body: JSON.stringify({
        platform: "TikTok",
        account_id: testLaneAccountId,
        published_url: `https://www.tiktok.com/@test/video/${Date.now()}3`,
      }),
    });
    expect(resPl.status).toBe(422);
  });

  it("records publication, emits exact 1 system message, and rejects duplicate URL", async () => {
    const pubUrl = `https://www.tiktok.com/@m8test/video/${Date.now()}`;
    const key1 = `${MARKER}-pub-ok`;
    createdIdempotencyKeys.push(key1);

    const res = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/publications`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key1,
      },
      body: JSON.stringify({
        platform: "TikTok",
        account_id: testLaneAccountId,
        published_url: pubUrl,
        published_at: new Date().toISOString(),
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.publication.published_url).toBe(pubUrl);

    // Exact 1 system message for this publication
    const { data: sysMsgs } = await supabase
      .from("chat_messages")
      .select("id, body")
      .eq("dedupe_key", `publication:${body.publication.id}`);
    expect(sysMsgs?.length).toBe(1);

    // Duplicate URL rejected
    const key2 = `${MARKER}-pub-dup`;
    createdIdempotencyKeys.push(key2);
    const resDup = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/publications`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key2,
      },
      body: JSON.stringify({
        platform: "TikTok",
        account_id: testLaneAccountId,
        published_url: pubUrl,
      }),
    });
    expect(resDup.status).toBe(409);
  }, 15000);

  it("records submission, emits exact 1 system message, and rejects duplicate submission", async () => {
    const key1 = `${MARKER}-sub-ok`;
    createdIdempotencyKeys.push(key1);

    const res = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/submissions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key1,
      },
      body: JSON.stringify({
        campaign_id: normalCampaignId,
        review_status: "pending",
        submitted_at: new Date().toISOString(),
        notes: "Test submission M8",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.submission.campaign_id).toBe(normalCampaignId);

    const { data: sysMsgs } = await supabase
      .from("chat_messages")
      .select("id, body")
      .eq("dedupe_key", `submission:${body.submission.id}`);
    expect(sysMsgs?.length).toBe(1);

    // Duplicate submission rejected
    const key2 = `${MARKER}-sub-dup`;
    createdIdempotencyKeys.push(key2);
    const resDup = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/submissions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key2,
      },
      body: JSON.stringify({
        campaign_id: normalCampaignId,
        review_status: "pending",
      }),
    });
    expect(resDup.status).toBe(409);
  });

  it("registers Drive asset (caption_txt) and activates is_current", async () => {
    const key = `${MARKER}-asset-ok`;
    createdIdempotencyKeys.push(key);
    const res = await fetch(`${BASE_URL}/api/v1/items/${testItemCode}/assets`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({
        kind: "caption_txt",
        drive_url: "https://drive.google.com/file/d/1M8TestCaptionFileId/view",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.asset.kind).toBe("caption_txt");
    expect(body.asset.is_current).toBe(true);
  });
});
