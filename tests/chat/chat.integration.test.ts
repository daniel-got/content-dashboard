import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";
const BASE_URL = process.env.API_TEST_BASE_URL ?? "http://localhost:3012";
const MARKER = `CHATTEST-${Date.now()}`;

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
const anonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  fileEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY ?? "";

const hasDevEnv =
  supabaseUrl.includes(DEV_PROJECT_REF) && Boolean(serviceRoleKey);

let serverReachable = false;
if (hasDevEnv) {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/chat/channels`);
    serverReachable = res.status > 0;
  } catch {
    serverReachable = false;
  }
}

const canRun = hasDevEnv && serverReachable;

if (!canRun) {
  console.warn(
    `Skipping chat.integration.test.ts: devEnv=${hasDevEnv}, serverReachable=${serverReachable} (${BASE_URL}).`,
  );
}

function sha256(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function makeRawToken(): string {
  return `mcos_chat_${randomBytes(16).toString("hex")}`;
}

describe.skipIf(!canRun)("M4.5 Agent Chat integration tests (AC-CHAT-01..06)", () => {
  let supabase: SupabaseClient;
  let kipliId: string;
  let kupluId: string;
  let mumunId: string;
  let umumChannelId: string;
  let qcChannelId: string;

  let kipliToken: string;
  let kupluReadToken: string;
  let mumunToken: string;

  const createdTokenIds: string[] = [];
  const createdMessageIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdIdempotencyKeys: string[] = [];

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [{ data: people }, { data: channels }] = await Promise.all([
      supabase
        .from("people")
        .select("id, name")
        .in("name", ["Kipli", "Kuplu", "Mumun"]),
      supabase
        .from("chat_channels")
        .select("id, name")
        .in("name", ["umum", "qc"]),
    ]);

    const pByName = new Map((people ?? []).map((p) => [p.name as string, p.id as string]));
    kipliId = pByName.get("Kipli")!;
    kupluId = pByName.get("Kuplu")!;
    mumunId = pByName.get("Mumun")!;

    const cByName = new Map((channels ?? []).map((c) => [c.name as string, c.id as string]));
    umumChannelId = cByName.get("umum")!;
    qcChannelId = cByName.get("qc")!;

    kipliToken = makeRawToken();
    kupluReadToken = makeRawToken();
    mumunToken = makeRawToken();

    const insertToken = async (
      personId: string,
      label: string,
      raw: string,
      scopes: string[],
    ) => {
      const { data, error } = await supabase
        .from("agent_tokens")
        .insert({
          person_id: personId,
          name: `${MARKER}-${label}`,
          token_hash: sha256(raw),
          scopes,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`Token insert failed: ${error?.message}`);
      createdTokenIds.push(data.id as string);
    };

    await insertToken(kipliId, "kipli", kipliToken, ["read", "write:all"]);
    await insertToken(kupluId, "kuplu-read", kupluReadToken, ["read"]);
    await insertToken(mumunId, "mumun", mumunToken, ["read", "write:own-queue"]);
  });

  afterAll(async () => {
    if (createdIdempotencyKeys.length > 0) {
      await supabase
        .from("idempotency_keys")
        .delete()
        .in("key", createdIdempotencyKeys);
    }
    if (createdMessageIds.length > 0) {
      await supabase.from("chat_mentions").delete().in("message_id", createdMessageIds);
      await supabase.from("chat_message_items").delete().in("message_id", createdMessageIds);
      await supabase.from("chat_messages").delete().in("id", createdMessageIds);
    }
    if (createdItemIds.length > 0) {
      const { data: sysMsgs } = await supabase
        .from("chat_message_items")
        .select("message_id")
        .in("item_id", createdItemIds);
      const sysIds = (sysMsgs ?? []).map((m) => m.message_id as string);
      if (sysIds.length > 0) {
        await supabase.from("chat_mentions").delete().in("message_id", sysIds);
        await supabase.from("chat_message_items").delete().in("message_id", sysIds);
        await supabase.from("chat_messages").delete().in("id", sysIds);
      }
      await supabase.from("activity_log").delete().in("item_id", createdItemIds);
      await supabase.from("assets").delete().in("item_id", createdItemIds);
      await supabase.from("item_assignments").delete().in("item_id", createdItemIds);
      await supabase.from("items").delete().in("id", createdItemIds);
    }
    if (createdTokenIds.length > 0) {
      await supabase.from("agent_tokens").delete().in("id", createdTokenIds);
    }
  }, 30000);

  it("AC-CHAT-01 & AC-CHAT-06: mention creates unread notification, links item thread, and marks read", async () => {
    const postRes = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: `@Kuplu #CD-001 siap publish slot 16.00 (${MARKER})`,
      }),
    });
    expect(postRes.status, await postRes.clone().text()).toBe(201);
    const { message } = (await postRes.json()) as { message: { id: string } };
    createdMessageIds.push(message.id);

    // Kuplu sees unread mention
    const mentionsRes = await fetch(
      `${BASE_URL}/api/v1/chat/mentions?unread=true`,
      { headers: { Authorization: `Bearer ${kupluReadToken}` } },
    );
    expect(mentionsRes.status).toBe(200);
    const { mentions } = (await mentionsRes.json()) as {
      mentions: Array<{ id: string; message_id: string }>;
    };
    const match = mentions.find((m) => m.message_id === message.id);
    expect(match).toBeDefined();

    // Appears in item thread
    const threadRes = await fetch(`${BASE_URL}/api/v1/items/CD-001/messages`, {
      headers: { Authorization: `Bearer ${kupluReadToken}` },
    });
    expect(threadRes.status).toBe(200);
    const { messages: thread } = (await threadRes.json()) as {
      messages: Array<{ id: string }>;
    };
    expect(thread.some((m) => m.id === message.id)).toBe(true);

    // AC-CHAT-06: mark read decrements unread list
    const readRes = await fetch(
      `${BASE_URL}/api/v1/chat/mentions/${match!.id}/read`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${kupluReadToken}` },
      },
    );
    expect(readRes.status).toBe(200);

    const afterRes = await fetch(
      `${BASE_URL}/api/v1/chat/mentions?unread=true`,
      { headers: { Authorization: `Bearer ${kupluReadToken}` } },
    );
    const { mentions: afterMentions } = (await afterRes.json()) as {
      mentions: Array<{ id: string }>;
    };
    expect(afterMentions.some((m) => m.id === match!.id)).toBe(false);
  }, 20000);

  it("AC-CHAT-02: rejects unknown #ZZZ-999 and unknown @TidakAda with 422", async () => {
    const badItem = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: "Cek #ZZZ-999",
      }),
    });
    expect(badItem.status).toBe(422);

    const badPerson = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: "Halo @TidakAda",
      }),
    });
    expect(badPerson.status).toBe(422);
  });

  it("AC-CHAT-03: claiming QC PASS in chat does not mutate item state", async () => {
    const { data: before } = await supabase
      .from("items")
      .select("status, current_owner_id, next_action")
      .eq("code", "CD-001")
      .single();

    const postRes = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: `#CD-001 sudah QC PASS (${MARKER})`,
      }),
    });
    expect(postRes.status).toBe(201);
    const { message } = (await postRes.json()) as { message: { id: string } };
    createdMessageIds.push(message.id);

    const { data: after } = await supabase
      .from("items")
      .select("status, current_owner_id, next_action")
      .eq("code", "CD-001")
      .single();

    expect(after).toEqual(before);
  });

  it("AC-CHAT-04: handoff_qc transition emits one system message in #qc even on idempotent replay", async () => {
    const createRes = await fetch(`${BASE_URL}/api/v1/items`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lane_code: "SFE",
        title: `${MARKER}-qc-sys`,
      }),
    });
    expect(createRes.status).toBe(201);
    const { item } = (await createRes.json()) as {
      item: { id: string; code: string; version: number };
    };
    createdItemIds.push(item.id);

    // Prepare required Drive assets and move to production
    await supabase
      .from("items")
      .update({ status: "production", caption_text: `${MARKER} caption` })
      .eq("id", item.id);
    await supabase.from("assets").insert([
      {
        item_id: item.id,
        kind: "final_video",
        version: 1,
        is_current: true,
        drive_url: `https://drive.google.com/file/d/${MARKER}_vid/view`,
      },
      {
        item_id: item.id,
        kind: "caption_txt",
        version: 1,
        is_current: true,
        drive_url: `https://docs.google.com/document/d/${MARKER}_cap/edit`,
      },
    ]);

    const { data: fresh } = await supabase
      .from("items")
      .select("version")
      .eq("id", item.id)
      .single();

    const idemKey = `${MARKER}-handoff`;
    createdIdempotencyKeys.push(idemKey);
    const payload = JSON.stringify({
      version: fresh!.version,
      to_status: "handoff_qc",
    });

    const t1 = await fetch(`${BASE_URL}/api/v1/items/${item.code}/transition`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: payload,
    });
    const t2 = await fetch(`${BASE_URL}/api/v1/items/${item.code}/transition`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kipliToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: payload,
    });
    expect(t1.status, await t1.clone().text()).toBe(200);
    expect(t2.status).toBe(200);

    const { data: sysMsgs } = await supabase
      .from("chat_messages")
      .select("id, author_person_id, body")
      .eq("channel_id", qcChannelId)
      .is("author_person_id", null)
      .ilike("body", `%#${item.code}%`);

    expect(sysMsgs?.length).toBe(1);
  }, 25000);

  it("AC-CHAT-05: author spoofing ignored, anon read 401, read-only token POST 403", async () => {
    // Spoofing attempt
    const spoofRes = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mumunToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        author_person_id: kipliId,
        body: `Test author (${MARKER})`,
      }),
    });
    expect(spoofRes.status).toBe(201);
    const { message } = (await spoofRes.json()) as {
      message: { id: string; author_person_id: string };
    };
    createdMessageIds.push(message.id);
    expect(message.author_person_id).toBe(mumunId);

    // Read-only token POST -> 403
    const readPost = await fetch(`${BASE_URL}/api/v1/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kupluReadToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel_id: umumChannelId,
        body: "Should fail",
      }),
    });
    expect(readPost.status).toBe(403);

    // Anon REST read on chat_channels -> 401
    if (anonKey) {
      const anonRes = await fetch(
        `${supabaseUrl}/rest/v1/chat_channels?select=id`,
        {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
        },
      );
      expect(anonRes.status).toBe(401);
    }
  });
});
