import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `M10TEST-${Date.now()}`;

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

function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeRawToken(): string {
  return `mcos_m10_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M10 Create Item integration tests", () => {
  let supabase: SupabaseClient;
  let managerId: string;
  let productionId: string;
  let productLinkCampaignId: string | null = null;

  let managerToken: string;
  let productionToken: string;

  const createdTokenIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [{ data: people }, { data: blockedCampaigns }] = await Promise.all([
      supabase
        .from("people")
        .select("id, name, system_role")
        .eq("is_active", true),
      supabase
        .from("campaigns")
        .select("id")
        .eq("requires_product_link", true)
        .limit(1),
    ]);

    const mgr = (people ?? []).find(
      (p) => p.system_role === "manager" || p.system_role === "owner",
    );
    const prod = (people ?? []).find((p) => p.system_role === "production");
    if (!mgr || !prod) {
      throw new Error("Expected active manager/owner and production people in dev DB");
    }

    managerId = mgr.id as string;
    productionId = prod.id as string;
    productLinkCampaignId = (blockedCampaigns?.[0]?.id as string) ?? null;

    managerToken = makeRawToken();
    productionToken = makeRawToken();

    for (const [personId, label, raw] of [
      [managerId, `${MARKER}-mgr`, managerToken],
      [productionId, `${MARKER}-prod`, productionToken],
    ] as const) {
      const { data, error } = await supabase
        .from("agent_tokens")
        .insert({
          person_id: personId,
          name: label,
          token_hash: sha256(raw),
          scopes: ["read", "write:all"],
        })
        .select("id")
        .single();
      if (error) throw new Error(`Seed token failed: ${error.message}`);
      createdTokenIds.push(data.id as string);
    }
  });

  afterAll(async () => {
    if (createdItemIds.length > 0) {
      for (const itemId of createdItemIds) {
        await supabase
          .from("chat_messages")
          .delete()
          .eq("dedupe_key", `item_created:${itemId}`);
      }
      await supabase.from("activity_log").delete().in("item_id", createdItemIds);
      await supabase.from("items").delete().in("id", createdItemIds);
    }
    if (createdIdempotencyKeys.length > 0) {
      await supabase
        .from("idempotency_keys")
        .delete()
        .in("key", createdIdempotencyKeys);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
  });

  it("creates item with auto-generated code, activity_log, lane chat mention, and idempotency", async () => {
    const idemKey = `${MARKER}-create-auto`;
    createdIdempotencyKeys.push(idemKey);

    const payload = JSON.stringify({
      lane_code: "NC-CF",
      title: `Uji Auto Code ${MARKER}`,
      current_owner_id: productionId,
      priority: "high",
      angle_hook: "Hook uji M10",
    });

    const res1 = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: payload,
    });
    expect(res1.status).toBe(201);
    const json1 = (await res1.json()) as {
      item: { id: string; code: string; status: string; lane_code: string };
    };
    createdItemIds.push(json1.item.id);

    expect(json1.item.code).toMatch(/^NC-\d{3,}$/);
    expect(json1.item.status).toBe("draft");
    expect(json1.item.lane_code).toBe("NC-CF");

    // Idempotent replay returns same item without creating a duplicate
    const res2 = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: payload,
    });
    expect(res2.status).toBe(201);
    const json2 = (await res2.json()) as { item: { id: string; code: string } };
    expect(json2.item.id).toBe(json1.item.id);
    expect(json2.item.code).toBe(json1.item.code);

    // Verify activity_log + lane system chat message + mention for owner
    const [{ data: logs }, { data: chatMsgs }] = await Promise.all([
      supabase
        .from("activity_log")
        .select("action, to_status")
        .eq("item_id", json1.item.id),
      supabase
        .from("chat_messages")
        .select("id, body, chat_mentions(mentioned_person_id)")
        .eq("dedupe_key", `item_created:${json1.item.id}`),
    ]);

    expect((logs ?? []).some((l) => l.action === "create_item")).toBe(true);
    expect(chatMsgs?.length).toBe(1);
    expect(chatMsgs![0].body).toContain(`#${json1.item.code}`);
    const mentions = (chatMsgs![0].chat_mentions ?? []) as Array<{
      mentioned_person_id: string;
    }>;
    expect(mentions.some((m) => m.mentioned_person_id === productionId)).toBe(
      true,
    );
  });

  it("supports optional manual code and rejects duplicate manual code with 409", async () => {
    const manualCode = `NC-${String(Date.now()).slice(-5)}`;

    const res1 = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "NC-CF",
        title: `Uji Manual Code ${MARKER}`,
        code: manualCode,
      }),
    });
    expect(res1.status).toBe(201);
    const json1 = (await res1.json()) as { item: { id: string; code: string } };
    createdItemIds.push(json1.item.id);
    expect(json1.item.code).toBe(manualCode);

    const resDup = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "NC-CF",
        title: `Uji Dobel Manual Code ${MARKER}`,
        code: manualCode,
      }),
    });
    expect(resDup.status).toBe(409);
    const dupJson = (await resDup.json()) as { error: { code: string } };
    expect(dupJson.error.code).toBe("DUPLICATE_ITEM_CODE");
  });

  it("enforces guardrails: paused MC, variant B without parent/diff, product-link campaign, and production 403", async () => {
    // 1. Paused lane MC rejected
    const mcRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "MC",
        title: `Uji MC Paused ${MARKER}`,
      }),
    });
    expect(mcRes.status).toBe(422);
    const mcJson = (await mcRes.json()) as { error: { code: string } };
    expect(mcJson.error.code).toBe("LANE_PAUSED");

    // 2. Variant B without parent_item_id / variant_diff_notes rejected
    const varBRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "CD",
        title: `Uji Varian B Tanpa Parent ${MARKER}`,
        variant: "B",
      }),
    });
    expect(varBRes.status).toBe(422);
    const varBJson = (await varBRes.json()) as { error: { code: string } };
    expect(varBJson.error.code).toBe("VARIANT_B_INCOMPLETE");

    // 3. Campaign requires_product_link rejected (if present in DB)
    if (productLinkCampaignId) {
      const campRes = await fetch(`${BASE_URL}/api/v1/items`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${managerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          lane_code: "CF",
          title: `Uji Product Link Campaign ${MARKER}`,
          campaign_id: productLinkCampaignId,
        }),
      });
      expect(campRes.status).toBe(422);
      const campJson = (await campRes.json()) as { error: { code: string } };
      expect(campJson.error.code).toBe("PRODUCT_LINK_CAMPAIGN_BLOCKED");
    }

    // 4. Production role rejected with 403 even with write:all token
    const prodRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${productionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "NC-CF",
        title: `Uji Production Forbidden ${MARKER}`,
      }),
    });
    expect(prodRes.status).toBe(403);
    const prodJson = (await prodRes.json()) as { error: { code: string } };
    expect(prodJson.error.code).toBe("FORBIDDEN");
  });
});
