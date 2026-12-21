#!/usr/bin/env node
/**
 * Muse Content OS — Local Agent Mention Listener (M9)
 *
 * Polls GET /api/v1/chat/mentions?unread=true every 30s using ETag/If-None-Match
 * so idle polls return 304 Not Modified without waking up the agent.
 *
 * Env:
 *   MUSE_API_URL       Base URL (default: http://localhost:3012)
 *   MUSE_AGENT_TOKEN   Bearer token for this actor (required, never logged)
 *   POLL_INTERVAL_SEC  Poll interval in seconds (default: 30)
 *   MUSE_ON_MENTION_CMD Optional command to run when new mentions arrive
 *                      (receives mention JSON on stdin)
 *
 * Flags:
 *   --once             Run a single poll cycle and exit
 */

import { spawnSync } from "node:child_process";

const baseUrl = (process.env.MUSE_API_URL ?? "http://localhost:3012").replace(/\/+$/, "");
const token = process.env.MUSE_AGENT_TOKEN?.trim() ?? "";
const intervalSec = Math.max(5, Number(process.env.POLL_INTERVAL_SEC ?? "30") || 30);
const onMentionCmd = process.env.MUSE_ON_MENTION_CMD?.trim() ?? "";
const runOnce = process.argv.includes("--once");

if (!token) {
  console.error("Error: MUSE_AGENT_TOKEN belum diset.");
  process.exit(1);
}

let lastEtag = null;
const seenMentionIds = new Set();

async function pollOnce() {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  if (lastEtag) {
    headers["If-None-Match"] = lastEtag;
  }

  const res = await fetch(`${baseUrl}/api/v1/chat/mentions?unread=true`, { headers });

  if (res.status === 304) {
    return;
  }

  if (!res.ok) {
    console.error(`[mention-listener] HTTP ${res.status}`);
    return;
  }

  const nextEtag = res.headers.get("etag");
  if (nextEtag) {
    lastEtag = nextEtag;
  }

  const data = await res.json();
  const mentions = Array.isArray(data.mentions) ? data.mentions : [];
  const fresh = mentions.filter((m) => m?.id && !seenMentionIds.has(m.id));

  if (fresh.length === 0) {
    return;
  }

  for (const mention of fresh) {
    seenMentionIds.add(mention.id);
    if (onMentionCmd) {
      const result = spawnSync(onMentionCmd, {
        shell: true,
        input: JSON.stringify(mention),
        stdio: ["pipe", "inherit", "inherit"],
        env: {
          ...process.env,
          MUSE_MENTION_ID: String(mention.id),
        },
      });
      if (result.status !== 0) {
        console.error(
          `[mention-listener] Handler exited with status ${result.status} for mention ${mention.id}`,
        );
      }
    } else {
      console.log(
        JSON.stringify({
          event: "mention.unread",
          mention_id: mention.id,
          channel_id: mention.chat_messages?.channel_id ?? null,
          channel_name: mention.chat_messages?.chat_channels?.name ?? null,
          author: mention.chat_messages?.people?.name ?? "Sistem",
          body: mention.chat_messages?.body ?? "",
          created_at: mention.created_at ?? null,
        }),
      );
    }
  }
}

async function main() {
  await pollOnce();
  if (runOnce) return;

  setInterval(() => {
    pollOnce().catch((err) => {
      console.error("[mention-listener] Poll error:", err instanceof Error ? err.message : err);
    });
  }, intervalSec * 1000);
}

main().catch((err) => {
  console.error("[mention-listener] Fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
