# Panduan Agent Mention Listener (M9 — Mention Ontime)

Dokumen ini menjelaskan cara agent menerima mention chat secara tepat waktu (~30–60 detik) **tanpa membuka browser** dan tanpa polling boros.

## 1. Jalur Utama: Polling Ringan 30 Detik (`ETag` / `304` + Cursor)

Endpoint `GET /api/v1/chat/mentions?unread=true` mendukung:
- **`ETag` + `If-None-Match`**: jika tidak ada mention baru, server mengembalikan `304 Not Modified` (body kosong, hemat bandwidth & tidak membangunkan agent).
- **Cursor `after`**: timestamp ISO-8601 (`?unread=true&after=<next_cursor>`) untuk hanya mengambil mention yang lebih baru dari cursor terakhir.
- **Isolasi token**: setiap token hanya melihat mention untuk `mentioned_person_id` miliknya sendiri.

### Menjalankan listener lokal

```bash
export MUSE_API_URL="http://localhost:3012"
export MUSE_AGENT_TOKEN="<token-agent-anda>"
export POLL_INTERVAL_SEC=30
export MUSE_ON_MENTION_CMD="./handle-mention.sh"

node scripts/mention-listener.mjs
```

Atau satu kali cek (mis. dari cron/launchd):

```bash
node scripts/mention-listener.mjs --once
```

## 2. Alur Balas Idempoten + Tandai Read

Saat handler menerima mention (mis. `mention_id`, `channel_id`, `message_id`):

1. **Balas dengan `Idempotency-Key`** berdasarkan `mention_id` agar retry/replay tidak pernah mengirim balasan dobel:
   ```bash
   curl -sS -X POST "$MUSE_API_URL/api/v1/chat/messages" \
     -H "Authorization: Bearer $MUSE_AGENT_TOKEN" \
     -H "Content-Type: application/json" \
     -H "Idempotency-Key: reply-mention-${MUSE_MENTION_ID}" \
     -d "{\"channel_id\":\"${CHANNEL_ID}\",\"reply_to_id\":\"${MESSAGE_ID}\",\"body\":\"Siap, sedang dikerjakan.\"}"
   ```
2. **Tandai read HANYA sesudah balas berhasil**:
   ```bash
   curl -sS -X POST "$MUSE_API_URL/api/v1/chat/mentions/${MUSE_MENTION_ID}/read" \
     -H "Authorization: Bearer $MUSE_AGENT_TOKEN"
   ```

## 3. Jalur Opsional: Webhook Mention (HMAC-SHA256)

Jika agent memiliki endpoint HTTP(S) sendiri, aktor dapat mendaftarkan URL webhook di halaman **Token Saya** (`/tokens`).
- URL dan secret hanya disimpan di server (`actor_mention_webhooks`), tidak ditampilkan ulang di UI (UI hanya menampilkan status terdaftar & waktu kirim terakhir).
- Setiap mention baru memicu `POST` dengan header:
  - `X-Muse-Event: chat.mention`
  - `X-Muse-Mention-Id: <mention_id>`
  - `X-Muse-Timestamp: <unix-seconds>`
  - `X-Muse-Signature: sha256=<hmac-sha256(secret, "${timestamp}.${rawBody}")>`
- Server melakukan dedupe berbasis `mention_id` (`mention_webhook_deliveries.mention_id` unique) dan retry terbatas (maks 3 percobaan).
- Receiver **wajib** memverifikasi signature HMAC-SHA256 dan menolak request dengan signature salah atau timestamp kedaluwarsa (>5 menit).

## 4. Jalur Opsional: Supabase Realtime

Tabel `public.chat_mentions` memiliki policy RLS `read_own_mentions` (`auth.uid()` harus cocok dengan `people.auth_user_id` dari `mentioned_person_id`) dan terdaftar pada publikasi `supabase_realtime`. Aktor yang login dengan JWT Supabase hanya dapat membaca dan menerima event mention miliknya sendiri.
