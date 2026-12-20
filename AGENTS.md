# AGENTS.md — Muse Content OS

Instructions for coding agents working on this repository. The authoritative contract lives in [`.spec-pack/muse-content-os/`](.spec-pack/muse-content-os/README.md).

## Hard Rules ("Aturan keras")

1. **Service-layer state machine (§7.2):** All `items.status` mutations MUST go through `src/lib/domain/transitions.ts` (enforcing §7.2 transitions, writing `activity_log` in the same DB transaction, and updating `current_owner_id` / `next_action`). UI components and API routes MUST NOT update `items.status` directly.
2. **Manager/Owner-only QC PASS:** Only `manager` or `owner` roles may transition `handoff_qc` → `ready_to_publish` (creating a `qc_reviews` `pass` record in the same transaction). `production` MUST NEVER mark their own item ready.
3. **Block product-link campaigns:** Campaigns with `requires_product_link = true` MUST NOT enter `assigned` or any later active status. Reject with an explicit Indonesian error message. Applies to `CF` and `CD` (including TryBuzzer).
4. **Paused `MC` & `TOON` no-publisher guards:**
   - Lane `MC` is paused: `MC` items may only be `held` or `dropped`; reject transitions to production/publish until the owner unpauses the lane.
   - Lane `TOON`: reject transitions to `publishing` while `publisher_person_id` is empty (TBD); items stop at `ready_to_publish`.
5. **DB-level anti-duplicate constraints:** Enforce uniqueness in Postgres, not only in app code:
   - `items.code` unique and never reused (including `dropped`).
   - `assets`: `UNIQUE (item_id, kind, version)` and partial unique index for one `is_current = true` per `(item_id, kind)`.
   - `publications`: `UNIQUE (item_id, platform, account_id)` and `UNIQUE (published_url)`.
   - `submissions`: `UNIQUE (item_id, campaign_id)`.
   - `activity_log` is append-only (no update/delete endpoints).
6. **Drive-link-only assets:** Videos, captions, SRTs, briefs, covers, and SVGs stay in Google Drive. Never upload, host, or stream media files in Supabase Storage or this app.
7. **Credentials, tokens, and service role key:**
   - Never store platform passwords, session cookies, or third-party tokens.
   - Agent API tokens MUST be stored as SHA-256 hashes (`agent_tokens.token_hash`) with minimal scopes (`read`, `write:own-queue`, `write:all`). Raw agent tokens MUST NEVER be logged, committed, or pasted in reports/chat.
   - `SUPABASE_SERVICE_ROLE_KEY` is server-only; never expose it to the browser. Browser uses anon key + RLS.
8. **Timezones & language:**
   - Store all timestamps as `timestamptz` (UTC). Display and interpret UI date inputs in `Asia/Jakarta` (WIB).
   - Write UI copy and user-facing error messages in **Indonesian** (`id-ID`). Write code, identifiers, and comments in **English**.
9. **Approval & minimal schema changes:**
   - Do NOT deploy to production, import real spreadsheet data, or modify live Sheets/Drive without explicit approval from Isnt.
   - Keep any fixes to `supabase/migrations/0001_init.sql` minimal and log every change in `README.md` under **Keputusan teknis**.

## MVP Scope Reminder

- **Must (M-01..M-18):** Auth & roles, lane/people/account seed, item CRUD & prefix code generator, state machine & guardrails + `activity_log`, assignments/owner/next action, versioned Drive assets, publications & submissions anti-duplicate, QC inbox, Dashboard Hari Ini, per-person queue, item list/detail/board/campaigns, Admin panel, `/api/v1` with idempotency & optimistic locking (`version` → `409`), CSV import (dry-run + commit + report) & CSV export, demo seed data, and automated guardrail tests (AC-03..AC-08, AC-11..AC-13).
- **Agent Chat (M4.5):** Inter-actor Agent Chat menu is scoped as milestone **M4.5** (per `06_AGENT_CHAT_ADDENDUM.md`). Do NOT implement it in M1.
- **Actor UI accounts (`FR-ROLE-04`, `AC-16`):** All six actors each have an **invite-only** Supabase Auth UI login account to access the system from their cloud browser. Account provisioning awaits invite emails from the owner in M3 — never fabricate actor emails or passwords.
- **Won't (§2.3 — forbidden without approval):** Auto-publish/auto-submit, video hosting/streaming, Drive API, Google Sheets API, notifications, automated views/earnings tracking, native mobile app, multi-tenant.

## Agent skills

- **GitHub repository:** `daniel-got/content-dashboard`
- **Default triage labels:** `bug`, `enhancement`, `guardrail`, `schema`, `ui`, `api`, `docs`
- **Single-context domain docs:** Place focused, domain-specific guides under `docs/agents/*.md` as they are added so agents can load only the context they need.
