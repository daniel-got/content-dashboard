import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import {
  getChannelMessages,
  getChannelsWithUnread,
  getUnreadMentions,
} from "@/lib/chat/service";
import { formatWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  ChatClient,
  type ChatChannelView,
  type ChatLinkedItem,
  type ChatMentionView,
  type ChatMessageView,
} from "./ChatClient";

interface ChatPageProps {
  searchParams: Promise<{
    channel?: string;
    q?: string;
  }>;
}

export default async function ChatPage({ searchParams }: ChatPageProps) {
  const actor = await requireActor();
  const params = await searchParams;
  const supabase = createServiceRoleClient();

  const [rawChannels, rawMentions, peopleRes, itemsRes] = await Promise.all([
    getChannelsWithUnread(supabase, actor.id),
    getUnreadMentions(supabase, actor.id, true),
    supabase
      .from("people")
      .select("id, name")
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("items")
      .select("id, code, title")
      .order("updated_at", { ascending: false })
      .limit(50),
  ]);

  const people = (peopleRes.data ?? []).map((p) => ({
    id: p.id as string,
    name: p.name as string,
  }));
  const items = (itemsRes.data ?? []).map((it) => ({
    id: it.id as string,
    code: it.code as string,
    title: it.title as string,
  }));

  const unreadByChannel = new Map<string, number>();
  const mentions: ChatMentionView[] = rawMentions.map((m) => {
    const msg = (m as unknown as {
      chat_messages?: {
        channel_id?: string;
        body?: string;
        people?: { name?: string } | null;
        chat_channels?: { name?: string } | null;
      } | null;
    }).chat_messages;
    const chId = msg?.channel_id ?? "";
    if (chId) {
      unreadByChannel.set(chId, (unreadByChannel.get(chId) ?? 0) + 1);
    }
    return {
      id: m.id as string,
      channel_name: msg?.chat_channels?.name ?? "umum",
      author_name: msg?.people?.name ?? "Sistem",
      body: msg?.body ?? "",
    };
  });

  const visibleChannels: ChatChannelView[] = rawChannels
    .filter((ch) => ch.kind === "general" || ch.kind === "lane")
    .map((ch) => ({
      id: ch.id as string,
      kind: ch.kind as string,
      name: ch.name as string,
      is_readonly: Boolean(ch.is_readonly),
      unreadCount: unreadByChannel.get(ch.id as string) ?? 0,
    }));

  const requestedName = (params.channel ?? "umum").trim().toLowerCase();
  const selectedChannel =
    visibleChannels.find((c) => c.name.toLowerCase() === requestedName) ??
    visibleChannels[0] ??
    null;

  const q = (params.q ?? "").trim().toLowerCase();
  const rawMessages = selectedChannel
    ? await getChannelMessages(supabase, selectedChannel.id, null, 100)
    : [];

  const msgIds = rawMessages.map((m) => m.id as string);
  const { data: messageItemLinks } =
    msgIds.length > 0
      ? await supabase
          .from("chat_message_items")
          .select("message_id, items(id, code, title)")
          .in("message_id", msgIds)
      : { data: [] };

  const linkedByMsg = new Map<string, ChatLinkedItem[]>();
  for (const row of messageItemLinks ?? []) {
    const it = (row as unknown as { items?: ChatLinkedItem | null }).items;
    if (!it) continue;
    const mid = row.message_id as string;
    const list = linkedByMsg.get(mid) ?? [];
    list.push(it);
    linkedByMsg.set(mid, list);
  }

  const bodyById = new Map<string, string>(
    rawMessages.map((m) => [m.id as string, m.body as string]),
  );

  const messages: ChatMessageView[] = rawMessages
    .map((m) => {
      const person = (m as unknown as { people?: { name?: string } | null })
        .people;
      const replyId = (m.reply_to_id as string | null) ?? null;
      return {
        id: m.id as string,
        channel_id: m.channel_id as string,
        author_name: person?.name ?? null,
        body: m.body as string,
        reply_to_id: replyId,
        reply_preview: replyId ? (bodyById.get(replyId) ?? null) : null,
        created_at_label: formatWib(m.created_at as string | null),
        linkedItems: linkedByMsg.get(m.id as string) ?? [],
      };
    })
    .filter((m) => {
      if (!q) return true;
      const inBody = m.body.toLowerCase().includes(q);
      const inAuthor = (m.author_name ?? "sistem").toLowerCase().includes(q);
      const inItems = m.linkedItems.some((li) =>
        li.code.toLowerCase().includes(q),
      );
      return inBody || inAuthor || inItems;
    });

  const isModerator =
    actor.system_role === "owner" || actor.system_role === "manager";

  return (
    <AppShell actor={actor}>
      <ChatClient
        isModerator={isModerator}
        channels={visibleChannels}
        selectedChannel={selectedChannel}
        messages={messages}
        mentions={mentions}
        people={people}
        items={items}
        initialQuery={params.q ?? ""}
      />
    </AppShell>
  );
}
