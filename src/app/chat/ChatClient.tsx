"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  hideChatMessageAction,
  markChannelReadAction,
  markMentionReadAction,
  promoteChatMessageAction,
  sendChatMessageAction,
} from "./actions";

export interface ChatChannelView {
  id: string;
  kind: string;
  name: string;
  is_readonly: boolean;
  unreadCount: number;
}

export interface ChatLinkedItem {
  id: string;
  code: string;
  title: string;
}

export interface ChatMessageView {
  id: string;
  channel_id: string;
  author_name: string | null;
  body: string;
  reply_to_id: string | null;
  reply_preview: string | null;
  created_at_label: string;
  linkedItems: ChatLinkedItem[];
}

export interface ChatMentionView {
  id: string;
  channel_name: string;
  author_name: string;
  body: string;
}

export interface ChatPersonOption {
  id: string;
  name: string;
}

export interface ChatItemOption {
  id: string;
  code: string;
  title: string;
}

interface ChatClientProps {
  isModerator: boolean;
  channels: ChatChannelView[];
  selectedChannel: ChatChannelView | null;
  messages: ChatMessageView[];
  mentions: ChatMentionView[];
  people: ChatPersonOption[];
  items: ChatItemOption[];
  initialQuery: string;
}

export function ChatClient({
  isModerator,
  channels,
  selectedChannel,
  messages,
  mentions,
  people,
  items,
  initialQuery,
}: ChatClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessageView | null>(null);
  const [hideTargetId, setHideTargetId] = useState<string | null>(null);
  const [hideReason, setHideReason] = useState("");

  useEffect(() => {
    const interval = setInterval(() => {
      router.refresh();
    }, 25000);
    return () => clearInterval(interval);
  }, [router]);

  function handleSend(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedChannel || !body.trim()) return;
    setError(null);
    setNotice(null);

    const formData = new FormData();
    formData.set("channel_id", selectedChannel.id);
    formData.set("body", body.trim());
    if (replyTo) formData.set("reply_to_id", replyTo.id);

    startTransition(async () => {
      const res = await sendChatMessageAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mengirim pesan.");
        return;
      }
      setBody("");
      setReplyTo(null);
      router.refresh();
    });
  }

  function handleMarkChannelRead() {
    if (!selectedChannel) return;
    setError(null);
    const formData = new FormData();
    formData.set("channel_id", selectedChannel.id);
    const lastMsg = messages[messages.length - 1];
    if (lastMsg) formData.set("last_read_message_id", lastMsg.id);

    startTransition(async () => {
      const res = await markChannelReadAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menandai kanal dibaca.");
        return;
      }
      router.refresh();
    });
  }

  function handleMarkMentionRead(mentionId: string) {
    setError(null);
    const formData = new FormData();
    formData.set("mention_id", mentionId);

    startTransition(async () => {
      const res = await markMentionReadAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menandai mention dibaca.");
        return;
      }
      router.refresh();
    });
  }

  function handlePromote(
    messageId: string,
    itemId: string,
    noteType: "next_action" | "blocker" | "decision",
  ) {
    setError(null);
    setNotice(null);
    const formData = new FormData();
    formData.set("message_id", messageId);
    formData.set("item_id", itemId);
    formData.set("note_type", noteType);

    startTransition(async () => {
      const res = await promoteChatMessageAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mencatat ke item.");
        return;
      }
      setNotice("Pesan berhasil dicatat ke catatan item.");
      router.refresh();
    });
  }

  function handleHideSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!hideTargetId || !hideReason.trim()) return;
    setError(null);
    setNotice(null);

    const formData = new FormData();
    formData.set("message_id", hideTargetId);
    formData.set("reason", hideReason.trim());

    startTransition(async () => {
      const res = await hideChatMessageAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menyembunyikan pesan.");
        return;
      }
      setHideTargetId(null);
      setHideReason("");
      setNotice("Pesan berhasil disembunyikan.");
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
        Dilarang mengirim kredensial, password, atau token rahasia lewat chat.
      </div>

      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        {/* Sidebar channels + unread mentions */}
        <aside className="space-y-4 lg:col-span-1">
          <div className="rounded-lg border border-neutral-200 bg-white p-3 shadow-sm">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Kanal
            </h2>
            <nav className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
              {channels.map((ch) => {
                const active = selectedChannel?.id === ch.id;
                return (
                  <Link
                    key={ch.id}
                    href={`/chat?channel=${encodeURIComponent(ch.name)}`}
                    className={`flex items-center justify-between gap-2 rounded px-2.5 py-1.5 text-sm ${
                      active
                        ? "bg-neutral-900 font-medium text-white"
                        : "text-neutral-700 hover:bg-neutral-100"
                    }`}
                  >
                    <span className="truncate">#{ch.name}</span>
                    <span className="flex items-center gap-1">
                      {ch.is_readonly && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            active
                              ? "bg-amber-400 text-neutral-900"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          Read-only
                        </span>
                      )}
                      {ch.unreadCount > 0 && (
                        <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {ch.unreadCount}
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="rounded-lg border border-neutral-200 bg-white p-3 shadow-sm">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Mention Belum Dibaca ({mentions.length})
            </h2>
            {mentions.length === 0 ? (
              <p className="text-xs text-neutral-500">Tidak ada mention baru.</p>
            ) : (
              <ul className="space-y-2">
                {mentions.map((m) => (
                  <li
                    key={m.id}
                    className="rounded border border-neutral-200 bg-neutral-50 p-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-1 text-neutral-600">
                      <span className="font-medium text-neutral-900">
                        {m.author_name}
                      </span>
                      <span>#{m.channel_name}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-neutral-800">{m.body}</p>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleMarkMentionRead(m.id)}
                      className="mt-1.5 text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-50"
                    >
                      Tandai dibaca
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* Main channel view */}
        <section className="flex flex-col rounded-lg border border-neutral-200 bg-white shadow-sm lg:col-span-3">
          {/* Channel header + search */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold text-neutral-900">
                #{selectedChannel?.name ?? "umum"}
              </h1>
              {selectedChannel?.is_readonly && (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  Read-only (lane paused)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form method="GET" action="/chat" className="flex items-center gap-1.5">
                {selectedChannel && (
                  <input
                    type="hidden"
                    name="channel"
                    value={selectedChannel.name}
                  />
                )}
                <input
                  type="text"
                  name="q"
                  defaultValue={initialQuery}
                  placeholder="Cari pesan / #KODE / nama"
                  className="rounded border border-neutral-300 px-2.5 py-1 text-xs text-neutral-900"
                />
                <button
                  type="submit"
                  className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                >
                  Cari
                </button>
              </form>
              {selectedChannel && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleMarkChannelRead}
                  className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                >
                  Tandai kanal dibaca
                </button>
              )}
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                {initialQuery
                  ? "Tidak ada pesan yang cocok dengan pencarian."
                  : "Belum ada pesan di kanal ini."}
              </p>
            ) : (
              messages.map((msg) => (
                <article
                  key={msg.id}
                  className={`rounded-lg border p-3 text-sm ${
                    msg.author_name === null
                      ? "border-sky-200 bg-sky-50"
                      : "border-neutral-200 bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-neutral-900">
                      {msg.author_name ?? "Sistem"}
                    </span>
                    <span className="text-neutral-500">
                      {msg.created_at_label}
                    </span>
                  </div>

                  {msg.reply_preview && (
                    <div className="mt-1.5 rounded border-l-2 border-neutral-300 bg-neutral-100 px-2 py-1 text-xs text-neutral-600">
                      Membalas: {msg.reply_preview}
                    </div>
                  )}

                  <p className="mt-1.5 whitespace-pre-wrap text-neutral-800">
                    {msg.body}
                  </p>

                  {msg.linkedItems.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {msg.linkedItems.map((li) => (
                        <Link
                          key={li.id}
                          href={`/items/${encodeURIComponent(li.code)}`}
                          className="inline-flex items-center gap-1.5 rounded border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs hover:bg-neutral-100"
                        >
                          <span className="font-mono font-semibold text-blue-700">
                            #{li.code}
                          </span>
                          <span className="text-neutral-700">{li.title}</span>
                        </Link>
                      ))}
                    </div>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                    {selectedChannel && !selectedChannel.is_readonly && (
                      <button
                        type="button"
                        onClick={() => setReplyTo(msg)}
                        className="font-medium text-neutral-600 hover:text-neutral-900 hover:underline"
                      >
                        Balas
                      </button>
                    )}

                    {isModerator && msg.linkedItems.length > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            handlePromote(
                              msg.id,
                              msg.linkedItems[0].id,
                              "next_action",
                            )
                          }
                          className="font-medium text-emerald-700 hover:underline disabled:opacity-50"
                        >
                          Jadikan next action
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            handlePromote(
                              msg.id,
                              msg.linkedItems[0].id,
                              "blocker",
                            )
                          }
                          className="font-medium text-orange-700 hover:underline disabled:opacity-50"
                        >
                          Catat blocker
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            handlePromote(
                              msg.id,
                              msg.linkedItems[0].id,
                              "decision",
                            )
                          }
                          className="font-medium text-blue-700 hover:underline disabled:opacity-50"
                        >
                          Catat keputusan
                        </button>
                      </>
                    )}

                    {isModerator && (
                      <button
                        type="button"
                        onClick={() => {
                          setHideTargetId(msg.id);
                          setHideReason("");
                        }}
                        className="font-medium text-red-700 hover:underline"
                      >
                        Sembunyikan
                      </button>
                    )}
                  </div>

                  {hideTargetId === msg.id && (
                    <form
                      onSubmit={handleHideSubmit}
                      className="mt-2 flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50 p-2"
                    >
                      <input
                        type="text"
                        value={hideReason}
                        onChange={(e) => setHideReason(e.target.value)}
                        required
                        placeholder="Alasan menyembunyikan pesan..."
                        className="flex-1 rounded border border-red-300 bg-white px-2 py-1 text-xs text-neutral-900"
                      />
                      <button
                        type="submit"
                        disabled={isPending || !hideReason.trim()}
                        className="rounded bg-red-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                      >
                        Konfirmasi
                      </button>
                      <button
                        type="button"
                        onClick={() => setHideTargetId(null)}
                        className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-700"
                      >
                        Batal
                      </button>
                    </form>
                  )}
                </article>
              ))
            )}
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSend}
            className="space-y-2 border-t border-neutral-200 bg-neutral-50 p-3"
          >
            {replyTo && (
              <div className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-600">
                <span className="truncate">
                  Membalas <strong>{replyTo.author_name ?? "Sistem"}</strong>:{" "}
                  {replyTo.body}
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="text-neutral-500 hover:text-neutral-900"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-neutral-500">Sisipkan:</span>
              {people.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={selectedChannel?.is_readonly}
                  onClick={() => setBody((prev) => `${prev}${prev ? " " : ""}@${p.name} `)}
                  className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                >
                  @{p.name}
                </button>
              ))}
              {items.slice(0, 6).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  disabled={selectedChannel?.is_readonly}
                  onClick={() => setBody((prev) => `${prev}${prev ? " " : ""}#${it.code} `)}
                  className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 font-mono text-blue-700 hover:bg-neutral-100 disabled:opacity-50"
                >
                  #{it.code}
                </button>
              ))}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                disabled={!selectedChannel || selectedChannel.is_readonly || isPending}
                placeholder={
                  selectedChannel?.is_readonly
                    ? "Kanal ini dalam mode baca-saja (lane paused)."
                    : "Tulis pesan... gunakan @Nama atau #KODE-ITEM"
                }
                className="flex-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 disabled:bg-neutral-100"
              />
              <button
                type="submit"
                disabled={
                  !selectedChannel ||
                  selectedChannel.is_readonly ||
                  isPending ||
                  !body.trim()
                }
                className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {isPending ? "Mengirim..." : "Kirim"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
