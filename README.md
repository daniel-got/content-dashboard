# Muse Content OS

Sistem pencatatan kerja content management pengganti spreadsheet **Muse Content**, dibangun dengan **Next.js (App Router + TypeScript)** dan **Supabase (Postgres + Auth)**.

File video dan asset **tetap di Google Drive** — sistem ini hanya menyimpan metadata, status, antrean, QC, publikasi, dan submission.

## Spesifikasi

Kontrak pembangunan ada di [`.spec-pack/muse-content-os/`](.spec-pack/muse-content-os/README.md):
- `01_SPEC_MUSE_CONTENT_OS.md` — tujuan, peran, lane, state machine, model data, API, UI, keamanan, AC
- `02_MVP_DAN_MIGRASI.md` — batas MVP, milestone, rencana migrasi bertahap

## Cara Menjalankan Lokal

### Prasyarat
- Node.js 20+
- `pnpm`
- Supabase CLI (untuk Postgres & Auth lokal)

### Langkah
```bash
# 1. Install dependencies
pnpm install

# 2. Siapkan environment variables
cp .env.example .env.local
# Isi nilai dari output `supabase status`

# 3. Jalankan migration dan seed dari database kosong
supabase db reset

# 4. Jalankan server development
pnpm dev
```

### Perintah Verifikasi
```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Environment Variables

Lihat `.env.example` (jangan commit nilai asli):

| Variable | Lokasi | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Client & Server | URL project Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client & Server | Anon key untuk akses browser dengan RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only** | Service role key; dilarang dikirim ke browser |
| `APP_BASE_URL` | Server | Base URL aplikasi (mis. `http://localhost:3000`) |

## Contoh API `/api/v1`

Semua endpoint `/api/v1/*` menggunakan header `Authorization: Bearer <TOKEN>`.
Endpoint mutasi menerima header `Idempotency-Key` agar aman diulang.

### Membuat dan Mencabut Token Agent (Dev)

Token mentah hanya ditampilkan **sekali** saat dibuat. Jangan pernah commit, log, atau tempel token mentah ke chat/laporan.

```bash
# Buat token baru (baca saja atau tulis antrean sendiri)
node scripts/agent-token.mjs create --person Kipli --name "kipli-dev" --scopes read,write:all

# Cabut token
node scripts/agent-token.mjs revoke --id <TOKEN_UUID>
```

### Contoh Ekspor CSV (`GET /api/v1/export/items.csv`, scope: `read`)

```bash
curl -H "Authorization: Bearer <TOKEN>" \
  "http://localhost:3000/api/v1/export/items.csv" -o muse-content-items.csv
```

Di UI, tombol **Ekspor CSV** tersedia di `/items` dan `/admin`.

### Impor CSV per Tab (M5)

Buka `/admin` (khusus `owner`/`manager`) → bagian **Impor & Ekspor CSV**:
1. Pilih tab sumber (`CD`, `CF`, `NC-CD`, `NC-CF`, `MC`, `MICROSTOCK`, `SFE`, `TOON`).
2. Unggah file CSV (diproses di memori, tidak disimpan permanen di server).
3. Klik **Dry-run** untuk melihat laporan (tanpa menulis ke DB).
4. Klik **Konfirmasi Commit** setelah laporan diperiksa. Commit idempoten berdasarkan `code` dan mencatat riwayat di `import_runs` serta `activity_log`.

### Daftar Migration

| File | Isi |
|---|---|
| `0001_init.sql` | 15 tabel inti, anti-duplikat constraint, RLS aktif 15/15 (0 policy `anon`) |
| `0002_domain_rpc.sql` | 6 RPC atomik `security definer` (hanya `service_role`) |
| `0003_service_role_grants.sql` | Grant eksplisit `service_role` & `SELECT` `authenticated` |
| `0004_api_helpers.sql` | `patch_item_atomic` & `add_item_note_atomic` |
| `0005_agent_chat.sql` | 5 tabel Agent Chat dengan RLS, 10 channel seed, trigger sync lane |

### Risiko Sisa (Menjelang Fase 1/2)

- Provisioning data asli (Fase 1) disarankan di **project Supabase terpisah** dari dev agar data demo dan data asli tidak bercampur.
- `supabase/seed_demo.sql` tidak boleh dijalankan di produksi (tidak terdaftar di `supabase/config.toml`).
- Notifikasi real-time, Drive API, Sheets API, dan auto-publish berada di luar cakupan MVP (Won't §2.3).

### Contoh `curl`

Ganti `<TOKEN>` dengan token dev Anda dan sesuaikan `APP_BASE_URL` (default `http://localhost:3000`).

```bash
# 1. Daftar item (filter opsional)
curl -H "Authorization: Bearer <TOKEN>" \
  "http://localhost:3000/api/v1/items?lane=CD&status=handoff_qc"

# 2. Detail item
curl -H "Authorization: Bearer <TOKEN>" \
  "http://localhost:3000/api/v1/items/CD-001"

# 3. Buat item baru (scope: write:all)
curl -X POST "http://localhost:3000/api/v1/items" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-cd-001" \
  -d '{"lane_code":"CD","title":"Contoh Clip Baru","priority":"normal"}'

# 4. Update field non-status (wajib kirim version; konflik -> 409)
curl -X PATCH "http://localhost:3000/api/v1/items/CD-001" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: patch-cd-001-v1" \
  -d '{"version":1,"caption_text":"Caption posting final"}'

# 5. Transisi status (sesuai state machine §7.2)
curl -X POST "http://localhost:3000/api/v1/items/CD-001/transition" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: tr-cd-001-qc" \
  -d '{"to":"handoff_qc","note":"Asset final sudah di Drive"}'

# 6. Daftarkan asset Drive baru (versi naik otomatis)
curl -X POST "http://localhost:3000/api/v1/items/CD-001/assets" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: asset-cd-001-v1" \
  -d '{"kind":"final_video","drive_url":"https://drive.google.com/file/d/EXAMPLE_ID/view"}'

# 7. Catat URL publikasi per platform/akun
curl -X POST "http://localhost:3000/api/v1/items/CD-001/publications" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pub-cd-001-tt" \
  -d '{"platform":"tiktok","account_id":"<ACCOUNT_UUID>","published_url":"https://www.tiktok.com/@miilaqueza/video/1234567890"}'

# 8. Catat submission campaign
curl -X POST "http://localhost:3000/api/v1/items/CD-001/submissions" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: sub-cd-001" \
  -d '{"campaign_id":"<CAMPAIGN_UUID>","review_status":"pending"}'

# 9. Tambah catatan terstruktur
curl -X POST "http://localhost:3000/api/v1/items/CD-001/notes" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: note-cd-001" \
  -d '{"note_type":"next_action","body":"Kipli cek QC sebelum jam 16.00 WIB"}'

# 10. Antrean aktif per orang
curl -H "Authorization: Bearer <TOKEN>" \
  "http://localhost:3000/api/v1/queues/Kuplu"

# 11. Ringkasan Dashboard Hari Ini
curl -H "Authorization: Bearer <TOKEN>" \
  "http://localhost:3000/api/v1/dashboard/today?date=2026-12-20"
```

## Keputusan teknis

- **Stack:** Next.js App Router + TypeScript, Supabase Postgres + Auth, deploy target Vercel. Tanpa state-management library berat di MVP.
- **Timezone:** Semua timestamp disimpan dalam UTC (`timestamptz`) dan ditampilkan / diinput dalam `Asia/Jakarta` (WIB).
- **Bahasa:** Kode, nama fungsi/variabel, dan komentar ditulis dalam bahasa Inggris; UI dan pesan error ke pengguna ditulis dalam bahasa Indonesia (`id-ID`).
- **Asset:** Hanya link Google Drive (`drive_url` + `drive_file_id`); tidak ada upload/hosting media di Supabase Storage.
- **Perubahan skema:** Setiap perbaikan minimal pada `supabase/migrations/0001_init.sql` wajib dicatat di bagian ini.
- **Pemisahan seed:** `supabase/seed.sql` hanya berisi konfigurasi awal (8 lane, 6 orang, 8 akun). Data demo M-17 dipisahkan ke `supabase/seed_demo.sql` dan tidak pernah dijalankan di produksi.
- **Atomicity M1:** Diimplementasikan lewat migration `supabase/migrations/0002_domain_rpc.sql` (Postgres RPC dengan `SELECT ... FOR UPDATE`, `pg_advisory_xact_lock` per prefix untuk generator kode item, dan penulisan `activity_log` + `qc_reviews` / `publications` / `submissions` dalam satu transaksi Postgres yang sama), bukan panggilan `supabase-js` berurutan.
- **Explicit grants (`0003_service_role_grants.sql`):** Proyek Supabase cloud ini menonaktifkan default table grants di schema `public`, sehingga `supabase/migrations/0003_service_role_grants.sql` memberikan hak akses eksplisit ke `service_role` (server-only) dan `SELECT` pada 12 tabel operasional ke `authenticated` (dibatasi RLS). `anon` tetap tanpa hak akses.
- **API Agent M2:**
  - Auth token disimpan sebagai hash SHA-256 di `agent_tokens.token_hash`, dikirim via `Authorization: Bearer <TOKEN>`, dengan pengecekan `revoked_at` dan pembaruan `last_used_at`.
  - Idempotency menggunakan header `Idempotency-Key` yang disimpan di `idempotency_keys` bersama hash request di `response_body._req_hash` (tanpa mengubah skema tabel).
  - Migration `supabase/migrations/0004_api_helpers.sql` menambahkan RPC atomik `patch_item_atomic` (whitelist field non-status + optimistic locking `version` + `activity_log`) dan `add_item_note_atomic`.
- **Agent Chat (M4.5):** Menu Agent Chat antar-aktor masuk sebagai milestone **M4.5** (berdasarkan `06_AGENT_CHAT_ADDENDUM.md`) dan tidak dikerjakan di M1.
- **Akun login aktor (`FR-ROLE-04`, `AC-16`):** Keenam aktor masing-masing memiliki akun login UI Supabase Auth **invite-only** agar dapat membuka sistem dari cloud browser mereka. Provisioning akun menunggu email undangan dari pemilik di M3 (tidak mengarang email/password aktor).
