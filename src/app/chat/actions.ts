"use server";

import { revalidatePath } from "next/cache";
import { ApiError } from "@/lib/api/http";
import { requireActor } from "@/lib/auth/session";
import {
  markChannelRead,
  markMentionRead,
  postChatMessage,
} from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export interface ChatActionResult {
  ok: boolean;
  error?: string;
}

export async function sendChatMessageAction(
  formData: FormData,
): Promise<ChatActionResult> {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const channelId = String(formData.get("channel_id") ?? "").trim() || null;
  const itemCode = String(formData.get("item_code") ?? "").trim() || null;
  const body = String(formData.get("body") ?? "").trim();
  const replyToId = String(formData.get("reply_to_id") ?? "").trim() || null;

  if (!body) {
    return { ok: false, error: "Isi pesan tidak boleh kosong." };
  }

  try {
    await postChatMessage(supabase, {
      channelId,
      itemCode,
      authorPersonId: actor.id,
      body,
      replyToId,
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return { ok: false, error: err.message };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Gagal mengirim pesan.",
    };
  }

  revalidatePath("/chat");
  if (itemCode) {
    revalidatePath(`/items/${itemCode}`);
  }
  return { ok: true };
}

export async function markChannelReadAction(
  formData: FormData,
): Promise<ChatActionResult> {
  const actor = await requireActor();
  const channelId = String(formData.get("channel_id") ?? "").trim();
  const lastReadMessageId =
    String(formData.get("last_read_message_id") ?? "").trim() || null;

  if (!channelId) {
    return { ok: false, error: "Kanal tidak valid." };
  }

  const supabase = createServiceRoleClient();
  await markChannelRead(supabase, channelId, actor.id, lastReadMessageId);
  revalidatePath("/chat");
  return { ok: true };
}

export async function markMentionReadAction(
  formData: FormData,
): Promise<ChatActionResult> {
  const actor = await requireActor();
  const mentionId = String(formData.get("mention_id") ?? "").trim();

  if (!mentionId) {
    return { ok: false, error: "Mention tidak valid." };
  }

  const supabase = createServiceRoleClient();
  try {
    await markMentionRead(supabase, mentionId, actor.id);
  } catch (err) {
    if (err instanceof ApiError) {
      return { ok: false, error: err.message };
    }
    return { ok: false, error: "Gagal menandai mention sebagai dibaca." };
  }

  revalidatePath("/chat");
  return { ok: true };
}

export async function hideChatMessageAction(
  formData: FormData,
): Promise<ChatActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat menyembunyikan pesan.",
    };
  }

  const messageId = String(formData.get("message_id") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();

  if (!messageId || !reason) {
    return { ok: false, error: "Alasan penyembunyian pesan wajib diisi." };
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase
    .from("chat_messages")
    .update({
      hidden_at: new Date().toISOString(),
      hidden_by: actor.id,
      hidden_reason: reason,
    })
    .eq("id", messageId);

  if (error) {
    return { ok: false, error: `Gagal menyembunyikan pesan: ${error.message}` };
  }

  revalidatePath("/chat");
  return { ok: true };
}

const ALLOWED_PROMOTE_TYPES = new Set(["next_action", "blocker", "decision"]);

export async function promoteChatMessageAction(
  formData: FormData,
): Promise<ChatActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error:
        "Hanya Owner atau Manager yang dapat mempromosikan pesan ke catatan item.",
    };
  }

  const messageId = String(formData.get("message_id") ?? "").trim();
  const itemId = String(formData.get("item_id") ?? "").trim();
  const noteType = String(formData.get("note_type") ?? "").trim();

  if (!messageId || !itemId || !ALLOWED_PROMOTE_TYPES.has(noteType)) {
    return { ok: false, error: "Data promosi pesan tidak valid." };
  }

  const supabase = createServiceRoleClient();
  const { data: message, error: msgErr } = await supabase
    .from("chat_messages")
    .select("id, body")
    .eq("id", messageId)
    .maybeSingle();

  if (msgErr || !message) {
    return { ok: false, error: "Pesan tidak ditemukan." };
  }

  const { data: item } = await supabase
    .from("items")
    .select("code")
    .eq("id", itemId)
    .maybeSingle();

  const { error } = await supabase.rpc("add_item_note_atomic", {
    p_item_id: itemId,
    p_author_id: actor.id,
    p_note_type: noteType,
    p_body: `[Dari Chat] ${message.body as string}`,
    p_actor_label: actor.name,
  });

  if (error) {
    return { ok: false, error: `Gagal mencatat ke item: ${error.message}` };
  }

  revalidatePath("/chat");
  if (item?.code) {
    revalidatePath(`/items/${item.code as string}`);
  }
  return { ok: true };
}
