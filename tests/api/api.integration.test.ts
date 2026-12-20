import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `M2TEST-${Date.now()}`;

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
    `Skipping api.integration.test.ts: devEnv=${hasDevEnv}, serverReachable=${serverReachable} (${BASE_URL}).`,
  );
}

function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeRawToken(): string {
  return `mcos_test_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M2 API integration tests (dev cloud + local server)", () => {
  let supabase: SupabaseClient;
  let kupluId: string;
  let mumunId: string;
  let kipliId: string;

  let kupluToken: string;
  let mumunToken: string;
  let kipliToken: string;
  let revokedToken: string;

  const createdTokenIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: people, error } = await supabase
      .from("people")
      .select("id, name")
      .in("name", ["Kuplu", "Mumun", "Kipli"]);
    if (error || !people) throw new Error("Failed to load seeded people");

    const byName = new Map(people.map((p) => [p.name as string, p.id as string]));
    kupluId = byName.get("Kuplu")!;
    mumunId = byName.get("Mumun")!;
    kipliId = byName.get("Kipli")!;

    kupluToken = makeRawToken();
    mumunToken = makeRawToken();
    kipliToken = makeRawToken();
    revokedToken = makeRawToken();

    const insertToken = async (
      personId: string,
      name: string,
      raw: string,
      scopes: string[],
      revoked = false,
    ) => {
      const { data, error: tokErr } = await supabase
        .from("agent_tokens")
        .insert({
          person_id: personId,
          name: `${MARKER}-${name}`,
          token_hash: sha256(raw),
          scopes,
          revoked_at: revoked ? new Date().toISOString() : null,
        })
        .select("id")
        .single();
      if (tokErr || !data) throw new Error(`Failed to create test token: ${tokErr?.message}`);
      createdTokenIds.push(data.id as string);
    };

    await insertToken(kupluId, "kuplu", kupluToken, ["read"]);
    await insertToken(mumunId, "mumun", mumunToken, ["write:own-queue"]);
    await insertToken(kipliId, "kipli", kipliToken, ["read", "write:all"]);
    await insertToken(kupluId, "revoked", revokedToken, ["read"], true);
  });

  afterAll(async () => {
    if (createdIdempotencyKeys.length > 0) {
      await supabase
        .from("idempotency_keys")
        .delete()
        .in("key", createdIdempotencyKeys);
    }
    if (createdItemIds.length > 0) {
      await supabase.from("activity_log").delete().in("item_id", createdItemIds);
      await supabase.from("qc_reviews").delete().in("item_id", createdItemIds);
      await supabase.from("publications").delete().in("item_id", createdItemIds);
      await supabase.from("submissions").delete().in("item_id", createdItemIds);
      await supabase.from("assets").delete().in("item_id", createdItemIds);
      await supabase.from("item_assignments").delete().in("item_id", createdItemIds);
      await supabase.from("items").delete().in("id", createdItemIds);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
  });

  it("rejects missing token and revoked token with 401", async () => {
    const missing = await fetch(`${BASE_URL}/api/v1/items`);
    expect(missing.status).toBe(401);

    const revoked = await fetch(`${BASE_URL}/api/v1/items`, {
      headers: { Authorization: `Bearer ${revokedToken}` },
    });
    expect(revoked.status).toBe(401);
  });

  it("AC-11a: GET /api/v1/queues/Kuplu returns 200 with Kuplu active items", async () => {
    const res = await fetch(`${BASE_URL}/api/v1/queues/Kuplu`, {
      headers: { Authorization: `Bearer ${kupluToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      person: { name: string };
      items: Array<{ status: string }>;
    };
    expect(body.person.name).toBe("Kuplu");
    for (const item of body.items) {
      expect(["published", "finished", "dropped", "held"]).not.toContain(item.status);
    }
  });

  it("AC-11b, AC-12, and negatives: create, idempotent transition, stale version 409, forbidden PATCH 422, cross-queue 403, QC pass denied", async () => {
    // Create item via Kipli (write:all)
    const createKey = `${MARKER}-create-1`;
    createdIdempotencyKeys.push(createKey);
    const createRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": createKey,
      },
      body: JSON.stringify({
        lane_code: "SFE",
        title: `${MARKER}-item-1`,
      }),
    });
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      item: { id: string; code: string; version: number; status: string; title: string };
    };
    const item = createdBody.item;
    createdItemIds.push(item.id);

    // Negative: Mumun (write:own-queue) cannot PATCH item not assigned/owned by Mumun
    const crossQueueRes = await fetch(`${BASE_URL}/api/v1/items/${item.code}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: item.version,
        title: "Unauthorized edit",
      }),
    });
    expect(crossQueueRes.status).toBe(403);

    // Negative: PATCH attempting to modify status -> 422
    const statusPatchRes = await fetch(`${BASE_URL}/api/v1/items/${item.code}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: item.version,
        status: "assigned",
      }),
    });
    expect(statusPatchRes.status).toBe(422);

    // AC-12: PATCH with stale version -> 409, title unchanged
    const stalePatchRes = await fetch(`${BASE_URL}/api/v1/items/${item.code}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: item.version + 99,
        title: "Should not apply",
      }),
    });
    expect(stalePatchRes.status).toBe(409);
    const { data: checkItem } = await supabase
      .from("items")
      .select("title")
      .eq("id", item.id)
      .single();
    expect(checkItem?.title).toBe(`${MARKER}-item-1`);

    // Negative: write:own-queue token cannot POST /api/v1/items (requires write:all)
    const ownQueueCreateRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "SFE",
        title: `${MARKER}-forbidden-create`,
      }),
    });
    expect(ownQueueCreateRes.status).toBe(403);

    // Negative: read token cannot POST /api/v1/items/:code/transition
    const readTransitionRes = await fetch(
      `${BASE_URL}/api/v1/items/${item.code}/transition`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${kupluToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          version: item.version,
          to_status: "production",
        }),
      },
    );
    expect(readTransitionRes.status).toBe(403);

    // AC-11b: Concurrent identical transitions with same Idempotency-Key -> both 200, same body, 1 activity_log row
    const transKey = `${MARKER}-trans-1`;
    createdIdempotencyKeys.push(transKey);
    const transPayload = JSON.stringify({
      version: item.version,
      to_status: "production",
      next_owner_id: kipliId,
      next_action: "Mulai produksi",
    });

    const postTransition = () =>
      fetch(`${BASE_URL}/api/v1/items/${item.code}/transition`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${kipliToken}`,
          "Content-Type": "application/json",
          "Idempotency-Key": transKey,
        },
        body: transPayload,
      });

    const [t1, t2] = await Promise.all([postTransition(), postTransition()]);
    expect(t1.status, await t1.clone().text()).toBe(200);
    expect(t2.status, await t2.clone().text()).toBe(200);
    const t1Json = await t1.json();
    const t2Json = await t2.json();
    expect(t2Json).toEqual(t1Json);

    const { data: transLogs } = await supabase
      .from("activity_log")
      .select("id")
      .eq("item_id", item.id)
      .eq("action", "transition");
    expect(transLogs?.length).toBe(1);

    // Same Idempotency-Key with different payload -> 409
    const tConflict = await fetch(`${BASE_URL}/api/v1/items/${item.code}/transition`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": transKey,
      },
      body: JSON.stringify({
        version: item.version,
        to_status: "draft",
      }),
    });
    expect(tConflict.status).toBe(409);

    // Negative: Mumun (production) cannot QC PASS handoff_qc -> ready_to_publish
    await supabase
      .from("items")
      .update({ status: "handoff_qc", current_owner_id: mumunId })
      .eq("id", item.id);

    const { data: qcItem } = await supabase
      .from("items")
      .select("version")
      .eq("id", item.id)
      .single();

    const qcPassRes = await fetch(`${BASE_URL}/api/v1/items/${item.code}/transition`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: qcItem?.version,
        to_status: "ready_to_publish",
      }),
    });
    expect([403, 422]).toContain(qcPassRes.status);
  }, 30000);
});
