import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `M11TEST-${Date.now()}`;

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
  return `mcos_m11_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M11 Production owner asset & caption integration tests", () => {
  let supabase: SupabaseClient;
  let managerId: string;
  let prodOwnerId: string;
  let otherProdId: string;

  let managerToken: string;
  let prodOwnerToken: string;
  let otherProdToken: string;

  const createdTokenIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdChatDedupeKeys: string[] = [];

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
    const prods = (people ?? []).filter((p) => p.system_role === "production");
    if (!mgr || prods.length < 2) {
      throw new Error("Expected at least 1 manager/owner and 2 production people in dev DB");
    }

    managerId = mgr.id as string;
    prodOwnerId = prods[0].id as string;
    otherProdId = prods[1].id as string;

    managerToken = makeRawToken();
    prodOwnerToken = makeRawToken();
    otherProdToken = makeRawToken();

    for (const [personId, label, raw, scopes] of [
      [managerId, `${MARKER}-mgr`, managerToken, ["read", "write:all"]],
      [prodOwnerId, `${MARKER}-owner`, prodOwnerToken, ["read", "write:own-queue"]],
      [otherProdId, `${MARKER}-other`, otherProdToken, ["read", "write:own-queue"]],
    ] as const) {
      const { data, error } = await supabase
        .from("agent_tokens")
        .insert({
          person_id: personId,
          name: label,
          token_hash: sha256(raw),
          scopes: [...scopes],
        })
        .select("id")
        .single();
      if (error) throw new Error(`Seed token failed: ${error.message}`);
      createdTokenIds.push(data.id as string);
    }
  });

  afterAll(async () => {
    if (createdChatDedupeKeys.length > 0) {
      await supabase
        .from("chat_messages")
        .delete()
        .in("dedupe_key", createdChatDedupeKeys);
    }
    if (createdItemIds.length > 0) {
      await supabase.from("qc_reviews").delete().in("item_id", createdItemIds);
      await supabase.from("assets").delete().in("item_id", createdItemIds);
      await supabase.from("activity_log").delete().in("item_id", createdItemIds);
      await supabase.from("items").delete().in("id", createdItemIds);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
  });

  it("allows production owner to register assets, edit caption only, handoff QC, and blocks non-owner & QC PASS", async () => {
    // 1. Seed SFE item owned by prodOwnerId in status=production
    const code = `SFE-9${String(Date.now()).slice(-3)}`;
    const { data: item, error: seedErr } = await supabase
      .from("items")
      .insert({
        code,
        lane_code: "SFE",
        title: `Uji M11 ${MARKER}`,
        status: "production",
        priority: "normal",
        current_owner_id: prodOwnerId,
      })
      .select("id, code, version")
      .single();
    expect(seedErr).toBeNull();
    const itemId = item!.id as string;
    createdItemIds.push(itemId);

    // 2. Other production actor CANNOT register asset (403)
    const otherAssetRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}/assets`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${otherProdToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind: "final_video",
          drive_url: "https://drive.google.com/file/d/other-forbidden-1/view",
        }),
      },
    );
    expect(otherAssetRes.status).toBe(403);

    // 3. Production owner registers final_video + caption_txt -> 201
    for (const [kind, url] of [
      ["final_video", "https://drive.google.com/file/d/m11-final-video-1/view"],
      ["caption_txt", "https://drive.google.com/file/d/m11-caption-txt-1/view"],
    ] as const) {
      const res = await fetch(
        `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}/assets`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${prodOwnerToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ kind, drive_url: url }),
        },
      );
      expect(res.status).toBe(201);
    }

    // 4. Production owner updates caption_text -> 200
    const captionText = `Caption final dari produksi (${MARKER})`;
    const patchCaptionRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${prodOwnerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          version: item!.version,
          caption_text: captionText,
        }),
      },
    );
    expect(patchCaptionRes.status).toBe(200);
    const patchedJson = (await patchCaptionRes.json()) as {
      item: { version: number; caption_text: string };
    };
    expect(patchedJson.item.caption_text).toBe(captionText);

    // 5. Production owner CANNOT patch manager-only field (title) -> 403
    const patchTitleRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${prodOwnerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          version: patchedJson.item.version,
          title: "Judul ilegal",
        }),
      },
    );
    expect(patchTitleRes.status).toBe(403);

    // 6. Other production actor CANNOT patch caption -> 403
    const otherCaptionRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${otherProdToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          version: patchedJson.item.version,
          caption_text: "Caption ilegal",
        }),
      },
    );
    expect(otherCaptionRes.status).toBe(403);

    // 7. Production owner transitions production -> handoff_qc -> 200
    const handoffRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}/transition`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${prodOwnerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to_status: "handoff_qc",
          expected_version: patchedJson.item.version,
        }),
      },
    );
    expect(handoffRes.status).toBe(200);
    const handoffJson = (await handoffRes.json()) as {
      item: { version: number; status: string };
    };
    expect(handoffJson.item.status).toBe("handoff_qc");
    createdChatDedupeKeys.push(
      `transition:${itemId}:${handoffJson.item.version}:handoff_qc`,
    );

    // 8. Production owner CANNOT QC PASS (handoff_qc -> ready_to_publish) -> 403
    const qcPassProdRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}/transition`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${prodOwnerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to_status: "ready_to_publish",
          expected_version: handoffJson.item.version,
        }),
      },
    );
    expect(qcPassProdRes.status).toBe(403);

    // 9. Manager CAN still QC PASS -> 200
    const qcPassMgrRes = await fetch(
      `${BASE_URL}/api/v1/items/${encodeURIComponent(code)}/transition`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${managerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to_status: "ready_to_publish",
          expected_version: handoffJson.item.version,
        }),
      },
    );
    expect(qcPassMgrRes.status).toBe(200);
    const qcPassJson = (await qcPassMgrRes.json()) as {
      item: { version: number; status: string };
    };
    createdChatDedupeKeys.push(
      `transition:${itemId}:${qcPassJson.item.version}:ready_to_publish`,
    );
  });
});
