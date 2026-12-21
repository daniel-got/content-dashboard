import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/api/http";
import { resolveAndValidateMentions } from "./parse";
import { dispatchMentionWebhooks } from "./webhook";

export interface PostChatMessageInput {
  channelId?: string | null;
  itemCode?: string | null;
  authorPersonId: string;
  body: string;
  replyToId?: string | null;
  dedupeKey?: string | null;
}

export async function ensureItemChannel(
  supabase: SupabaseClient,
  itemId: string,
  itemCode: string,
): Promise<string> {
  const { data: existing } = await supabase
    .from("chat_channels")
    .select("id")
    .eq("kind", "item")
    .eq("item_id", itemId)
    .maybeSingle();

  if (existing?.id) return existing.id as string;

  const { data: created, error } = await supabase
    .from("chat_channels")
    .insert({
      kind: "item",
      item_id: itemId,
      name: itemCode.toUpperCase(),
      is_readonly: false,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      const { data: race } = await supabase
        .from("chat_channels")
        .select("id")
        .eq("kind", "item")
        .eq("item_id", itemId)
        .single();
      if (race?.id) return race.id as string;
    }
    throw new ApiError(500, "DB_CHANNEL_ERROR", `Gagal membuat kanal item: ${error.message}`);
  }

  return created.id as string;
}

export async function postChatMessage(
  supabase: SupabaseClient,
  input: PostChatMessageInput,
): Promise<Record<string, unknown>> {
  const bodyText = input.body.trim();
  if (!bodyText) {
    throw new ApiError(422, "EMPTY_MESSAGE", "Isi pesan tidak boleh kosong.");
  }

  let channelId = input.channelId ?? null;
  let linkedItemId: string | null = null;

  if (!channelId && input.itemCode) {
    const { data: item } = await supabase
      .from("items")
      .select("id, code")
      .ilike("code", input.itemCode.trim())
      .maybeSingle();

    if (!item) {
      throw new ApiError(
        404,
        "ITEM_NOT_FOUND",
        `Item ${input.itemCode} tidak ditemukan.`,
      );
    }
    linkedItemId = item.id as string;
    channelId = await ensureItemChannel(
      supabase,
      item.id as string,
      item.code as string,
    );
  }

  if (!channelId) {
    throw new ApiError(
      422,
      "CHANNEL_REQUIRED",
      "Field channel_id atau item_code wajib diisi.",
    );
  }

  const { data: channel, error: chErr } = await supabase
    .from("chat_channels")
    .select("id, name, is_readonly")
    .eq("id", channelId)
    .maybeSingle();

  if (chErr || !channel) {
    throw new ApiError(404, "CHANNEL_NOT_FOUND", "Kanal chat tidak ditemukan.");
  }

  if (channel.is_readonly) {
    throw new ApiError(
      422,
      "CHANNEL_READONLY",
      `Kanal #${channel.name} sedang dalam mode baca-saja (lane paused).`,
    );
  }

  const resolved = await resolveAndValidateMentions(supabase, bodyText);
  if (linkedItemId && !resolved.itemIds.includes(linkedItemId)) {
    resolved.itemIds.push(linkedItemId);
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("chat_messages")
    .insert({
      channel_id: channelId,
      author_person_id: input.authorPersonId,
      body: bodyText,
      reply_to_id: input.replyToId ?? null,
      dedupe_key: input.dedupeKey ?? null,
    })
    .select("*")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505" && input.dedupeKey) {
      const { data: existingMsg } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("dedupe_key", input.dedupeKey)
        .single();
      if (existingMsg) return existingMsg as Record<string, unknown>;
    }
    throw new ApiError(
      400,
      "DB_MESSAGE_ERROR",
      `Gagal mengirim pesan: ${insertErr.message}`,
    );
  }

  const messageId = inserted.id as string;

  if (resolved.personIds.length > 0) {
    const { data: insertedMentions } = await supabase
      .from("chat_mentions")
      .insert(
        resolved.personIds.map((pid) => ({
          message_id: messageId,
          mentioned_person_id: pid,
        })),
      )
      .select("id, message_id, mentioned_person_id, created_at");

    if (insertedMentions && insertedMentions.length > 0) {
      const { data: author } = await supabase
        .from("people")
        .select("name")
        .eq("id", input.authorPersonId)
        .maybeSingle();

      try {
        await dispatchMentionWebhooks(
          supabase,
          insertedMentions.map((m) => ({
            id: m.id as string,
            message_id: m.message_id as string,
            mentioned_person_id: m.mentioned_person_id as string,
            channel_id: channelId,
            channel_name: channel.name as string,
            author_name: (author?.name as string | null) ?? null,
            body: bodyText,
            created_at: (m.created_at as string) ?? (inserted.created_at as string),
          })),
        );
      } catch (err) {
        console.error("dispatchMentionWebhooks failed:", err);
      }
    }
  }

  if (resolved.itemIds.length > 0) {
    await supabase.from("chat_message_items").insert(
      resolved.itemIds.map((iid) => ({
        message_id: messageId,
        item_id: iid,
      })),
    );
  }

  return inserted as Record<string, unknown>;
}

export interface EmitSystemMessageInput {
  channelName: string;
  itemId?: string | null;
  itemCode?: string | null;
  body: string;
  mentionPersonIds?: string[];
  dedupeKey: string;
}

export async function emitSystemChatMessage(
  supabase: SupabaseClient,
  input: EmitSystemMessageInput,
): Promise<void> {
  try {
    const { data: channel } = await supabase
      .from("chat_channels")
      .select("id")
      .ilike("name", input.channelName)
      .in("kind", ["general", "lane"])
      .maybeSingle();

    if (!channel?.id) return;

    const { data: inserted, error } = await supabase
      .from("chat_messages")
      .insert({
        channel_id: channel.id,
        author_person_id: null,
        body: input.body,
        dedupe_key: input.dedupeKey,
      })
      .select("id")
      .single();

    if (error || !inserted) return;

    const messageId = inserted.id as string;
    const uniqueMentions = Array.from(
      new Set((input.mentionPersonIds ?? []).filter(Boolean)),
    );

    if (uniqueMentions.length > 0) {
      const { data: insertedMentions } = await supabase
        .from("chat_mentions")
        .insert(
          uniqueMentions.map((pid) => ({
            message_id: messageId,
            mentioned_person_id: pid,
          })),
        )
        .select("id, message_id, mentioned_person_id, created_at");

      if (insertedMentions && insertedMentions.length > 0) {
        try {
          await dispatchMentionWebhooks(
            supabase,
            insertedMentions.map((m) => ({
              id: m.id as string,
              message_id: m.message_id as string,
              mentioned_person_id: m.mentioned_person_id as string,
              channel_id: channel.id as string,
              channel_name: input.channelName,
              author_name: "Sistem",
              body: input.body,
              created_at: (m.created_at as string) ?? new Date().toISOString(),
            })),
          );
        } catch (err) {
          console.error("dispatchMentionWebhooks failed:", err);
        }
      }
    }

    if (input.itemId) {
      await supabase.from("chat_message_items").insert({
        message_id: messageId,
        item_id: input.itemId,
      });
    }
  } catch (err) {
    console.error("emitSystemChatMessage failed:", err);
  }
}

const NON_OVERDUE_STATUSES = ["published", "submitted", "reviewing", "finished", "dropped", "held"];

export async function detectAndEmitOverdueMessages(
  supabase: SupabaseClient,
): Promise<number> {
  const nowIso = new Date().toISOString();
  const { data: items } = await supabase
    .from("items")
    .select("id, code, title, lane_code, status, internal_deadline_at, scheduled_publish_at, current_owner_id")
    .not("status", "in", `(${NON_OVERDUE_STATUSES.join(",")})`);

  let emitted = 0;
  for (const item of items ?? []) {
    const slotIso =
      (item.internal_deadline_at as string | null) ??
      (item.scheduled_publish_at as string | null);
    if (!slotIso || slotIso >= nowIso) continue;

    const dedupeKey = `overdue:${item.id}:${slotIso}`;
    await emitSystemChatMessage(supabase, {
      channelName: (item.lane_code as string).toLowerCase(),
      itemId: item.id as string,
      itemCode: item.code as string,
      body: `[Overdue] #${item.code} (${item.title}) melewati batas waktu.`,
      mentionPersonIds: item.current_owner_id
        ? [item.current_owner_id as string]
        : [],
      dedupeKey,
    });
    emitted++;
  }
  return emitted;
}

export async function emitTransitionSystemMessages(
  supabase: SupabaseClient,
  params: {
    item: { id: string; code: string; title?: string | null; lane_code: string; current_owner_id?: string | null };
    toStatus: string;
    newVersion: number;
    blockedOwnerId?: string | null;
    blockedReason?: string | null;
  },
): Promise<void> {
  const { item, toStatus, newVersion, blockedOwnerId, blockedReason } = params;
  const dedupeKey = `transition:${item.id}:${newVersion}:${toStatus}`;

  if (toStatus === "handoff_qc") {
    const { data: managers } = await supabase
      .from("people")
      .select("id")
      .in("system_role", ["manager", "owner"])
      .eq("is_active", true);
    await emitSystemChatMessage(supabase, {
      channelName: "qc",
      itemId: item.id,
      itemCode: item.code,
      body: `#${item.code} masuk ke Handoff QC dan siap ditinjau.`,
      mentionPersonIds: (managers ?? []).map((m) => m.id as string),
      dedupeKey,
    });
  } else if (toStatus === "ready_to_publish" || toStatus === "revision") {
    const label =
      toStatus === "ready_to_publish"
        ? "LULUS QC → Siap Publish."
        : "Perlu REVISI setelah QC.";
    await emitSystemChatMessage(supabase, {
      channelName: "qc",
      itemId: item.id,
      itemCode: item.code,
      body: `#${item.code} ${label}`,
      mentionPersonIds: item.current_owner_id ? [item.current_owner_id] : [],
      dedupeKey,
    });
  } else if (toStatus === "blocked") {
    await emitSystemChatMessage(supabase, {
      channelName: item.lane_code.toLowerCase(),
      itemId: item.id,
      itemCode: item.code,
      body: `#${item.code} BLOCKED: ${blockedReason ?? "—"}`,
      mentionPersonIds: blockedOwnerId ? [blockedOwnerId] : [],
      dedupeKey,
    });
  }
}

export async function emitItemCreatedSystemMessage(
  supabase: SupabaseClient,
  params: {
    item: {
      id: string;
      code: string;
      title: string;
      lane_code: string;
      current_owner_id?: string | null;
    };
    actorName: string;
  },
): Promise<void> {
  const { item, actorName } = params;
  let ownerMentionPart = "";
  if (item.current_owner_id) {
    const { data: owner } = await supabase
      .from("people")
      .select("name")
      .eq("id", item.current_owner_id)
      .maybeSingle();
    if (owner?.name) {
      ownerMentionPart = ` Owner: @${owner.name}.`;
    }
  }

  await emitSystemChatMessage(supabase, {
    channelName: item.lane_code.toLowerCase(),
    itemId: item.id,
    itemCode: item.code,
    body: `#${item.code} (${item.title}) dibuat oleh ${actorName}.${ownerMentionPart}`,
    mentionPersonIds: item.current_owner_id ? [item.current_owner_id] : [],
    dedupeKey: `item_created:${item.id}`,
  });
}

export async function emitPublicationSystemMessage(
  supabase: SupabaseClient,
  params: {
    item: { id: string; code: string; lane_code: string };
    publication: { id: string; platform: string; published_url: string; account_label?: string | null };
    actorName: string;
  },
): Promise<void> {
  const { item, publication, actorName } = params;
  const accountPart = publication.account_label ? ` (${publication.account_label})` : "";
  await emitSystemChatMessage(supabase, {
    channelName: item.lane_code.toLowerCase(),
    itemId: item.id,
    itemCode: item.code,
    body: `#${item.code} dipublikasikan di ${publication.platform}${accountPart}: ${publication.published_url} (dicatat oleh ${actorName}).`,
    dedupeKey: `publication:${publication.id}`,
  });
}

export async function emitSubmissionSystemMessage(
  supabase: SupabaseClient,
  params: {
    item: { id: string; code: string; lane_code: string };
    submission: { id: string; review_status: string };
    campaignTitle: string;
    actorName: string;
  },
): Promise<void> {
  const { item, submission, campaignTitle, actorName } = params;
  await emitSystemChatMessage(supabase, {
    channelName: item.lane_code.toLowerCase(),
    itemId: item.id,
    itemCode: item.code,
    body: `#${item.code} disubmit ke kampanye "${campaignTitle}" (status: ${submission.review_status}) oleh ${actorName}.`,
    dedupeKey: `submission:${submission.id}`,
  });
}

export async function getChannelsWithUnread(
  supabase: SupabaseClient,
  personId: string,
) {
  const [{ data: channels }, { data: readStates }] = await Promise.all([
    supabase
      .from("chat_channels")
      .select("*")
      .order("kind", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("chat_read_states")
      .select("channel_id, last_read_message_id, updated_at")
      .eq("person_id", personId),
  ]);

  const readByChannel = new Map(
    (readStates ?? []).map((r) => [r.channel_id as string, r.updated_at as string]),
  );

  return (channels ?? []).map((ch) => ({
    ...ch,
    last_read_at: readByChannel.get(ch.id as string) ?? null,
  }));
}

export async function getChannelMessages(
  supabase: SupabaseClient,
  channelId: string,
  afterCursor?: string | null,
  limit = 50,
) {
  let query = supabase
    .from("chat_messages")
    .select("*, people:author_person_id(id, name, system_role)")
    .eq("channel_id", channelId)
    .is("hidden_at", null)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(Math.min(Math.max(limit, 1), 100));

  if (afterCursor) {
    query = query.gt("created_at", afterCursor);
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "DB_QUERY_ERROR", `Gagal memuat pesan: ${error.message}`);
  }
  return data ?? [];
}

export interface GetUnreadMentionsOptions {
  unreadOnly?: boolean;
  after?: string | null;
  limit?: number;
}

export async function getUnreadMentions(
  supabase: SupabaseClient,
  personId: string,
  unreadOrOptions: boolean | GetUnreadMentionsOptions = true,
) {
  const opts: GetUnreadMentionsOptions =
    typeof unreadOrOptions === "boolean"
      ? { unreadOnly: unreadOrOptions }
      : unreadOrOptions;
  const unreadOnly = opts.unreadOnly ?? true;
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);

  let query = supabase
    .from("chat_mentions")
    .select(
      "id, read_at, created_at, message_id, chat_messages(id, channel_id, body, created_at, author_person_id, people:author_person_id(id, name), chat_channels(id, name, kind))",
    )
    .eq("mentioned_person_id", personId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (unreadOnly) {
    query = query.is("read_at", null);
  }

  if (opts.after) {
    query = query.gt("created_at", opts.after);
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "DB_QUERY_ERROR", `Gagal memuat mention: ${error.message}`);
  }
  return data ?? [];
}

export function computeMentionsEtag(
  personId: string,
  unreadOnly: boolean,
  after: string | null,
  mentions: Array<{ id: unknown; read_at?: unknown; created_at?: unknown }>,
): string {
  const fingerprint = JSON.stringify({
    p: personId,
    u: unreadOnly,
    a: after ?? "",
    m: mentions.map((row) => [row.id, row.read_at ?? null, row.created_at ?? null]),
  });
  const hash = createHash("sha256").update(fingerprint).digest("hex").slice(0, 24);
  return `W/"${hash}"`;
}

export async function markMentionRead(
  supabase: SupabaseClient,
  mentionId: string,
  personId: string,
) {
  const { data, error } = await supabase
    .from("chat_mentions")
    .update({ read_at: new Date().toISOString() })
    .eq("id", mentionId)
    .eq("mentioned_person_id", personId)
    .select("id, read_at")
    .maybeSingle();

  if (error || !data) {
    throw new ApiError(404, "MENTION_NOT_FOUND", "Mention tidak ditemukan.");
  }
  return data;
}

export async function markChannelRead(
  supabase: SupabaseClient,
  channelId: string,
  personId: string,
  lastReadMessageId?: string | null,
) {
  await supabase.from("chat_read_states").upsert({
    person_id: personId,
    channel_id: channelId,
    last_read_message_id: lastReadMessageId ?? null,
    updated_at: new Date().toISOString(),
  });
}

export async function getItemThread(
  supabase: SupabaseClient,
  itemId: string,
) {
  const { data: links } = await supabase
    .from("chat_message_items")
    .select("message_id")
    .eq("item_id", itemId);

  const messageIds = (links ?? []).map((l) => l.message_id as string);
  if (messageIds.length === 0) return [];

  const { data, error } = await supabase
    .from("chat_messages")
    .select("*, people:author_person_id(id, name, system_role), chat_channels(id, name, kind)")
    .in("id", messageIds)
    .is("hidden_at", null)
    .order("created_at", { ascending: true });

  if (error) {
    throw new ApiError(500, "DB_QUERY_ERROR", `Gagal memuat thread item: ${error.message}`);
  }
  return data ?? [];
}
