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

> *Placeholder — akan dilengkapi pada milestone **M2 (API agent)**.*

Endpoint yang direncanakan:
- `GET /api/v1/items`
- `GET /api/v1/items/:code`
- `POST /api/v1/items`
- `PATCH /api/v1/items/:code` (wajib kirim `version`, konflik → `409`)
- `POST /api/v1/items/:code/transition` (mendukung header `Idempotency-Key`)
- `GET /api/v1/queues/:personName`
- `GET /api/v1/dashboard/today`
- `GET /api/v1/export/items.csv`

## Keputusan teknis

- **Stack:** Next.js App Router + TypeScript, Supabase Postgres + Auth, deploy target Vercel. Tanpa state-management library berat di MVP.
- **Timezone:** Semua timestamp disimpan dalam UTC (`timestamptz`) dan ditampilkan / diinput dalam `Asia/Jakarta` (WIB).
- **Bahasa:** Kode, nama fungsi/variabel, dan komentar ditulis dalam bahasa Inggris; UI dan pesan error ke pengguna ditulis dalam bahasa Indonesia (`id-ID`).
- **Asset:** Hanya link Google Drive (`drive_url` + `drive_file_id`); tidak ada upload/hosting media di Supabase Storage.
- **Perubahan skema:** Setiap perbaikan minimal pada `supabase/migrations/0001_init.sql` wajib dicatat di bagian ini.
- **Pemisahan seed:** `supabase/seed.sql` hanya berisi konfigurasi awal (8 lane, 6 orang, 8 akun). Data demo M-17 dipisahkan ke `supabase/seed_demo.sql` dan tidak pernah dijalankan di produksi.
- **Atomicity M1:** Diimplementasikan lewat migration `supabase/migrations/0002_domain_rpc.sql` (Postgres RPC dengan `SELECT ... FOR UPDATE`, `pg_advisory_xact_lock` per prefix untuk generator kode item, dan penulisan `activity_log` + `qc_reviews` / `publications` / `submissions` dalam satu transaksi Postgres yang sama), bukan panggilan `supabase-js` berurutan.
- **Explicit grants (`0003_service_role_grants.sql`):** Proyek Supabase cloud ini menonaktifkan default table grants di schema `public`, sehingga `supabase/migrations/0003_service_role_grants.sql` memberikan hak akses eksplisit ke `service_role` (server-only) dan `SELECT` pada 12 tabel operasional ke `authenticated` (dibatasi RLS). `anon` tetap tanpa hak akses.
- **Agent Chat (M4.5):** Menu Agent Chat antar-aktor masuk sebagai milestone **M4.5** (berdasarkan `06_AGENT_CHAT_ADDENDUM.md`) dan tidak dikerjakan di M1.
- **Akun login aktor (`FR-ROLE-04`, `AC-16`):** Keenam aktor masing-masing memiliki akun login UI Supabase Auth **invite-only** agar dapat membuka sistem dari cloud browser mereka. Provisioning akun menunggu email undangan dari pemilik di M3 (tidak mengarang email/password aktor).
