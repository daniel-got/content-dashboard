-- Muse Content OS — migration awal (Supabase Postgres)
-- Sumber: 01_SPEC_MUSE_CONTENT_OS.md §8. Agent boleh memperbaiki bila ada error,
-- catat perubahannya di README repo. Video/asset TIDAK disimpan di database;
-- hanya link Google Drive + metadata.
-- Jalankan sebagai supabase/migrations/0001_init.sql, lalu seed dari 05_seed_config.json.

create extension if not exists pgcrypto;

-- ---------- orang, lane, akun ----------
create table public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  system_role text not null check (system_role in ('owner','manager','production','publisher','viewer')),
  auth_user_id uuid unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.lanes (
  code text primary key,
  name text not null,
  id_prefix text,
  is_paused boolean not null default false,
  daily_quota jsonb not null default '{}'::jsonb,
  publish_slots jsonb not null default '[]'::jsonb,
  sort_order int not null default 0
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  handle text not null,
  display_name text,
  lane_codes text[] not null default '{}',
  is_active boolean not null default true,
  unique (platform, handle)
);

-- ---------- campaign ----------
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('konten_com','trybuzzer','content_rewards','whop','adobe_stock','other')),
  external_url text,
  brand text,
  title text not null,
  brief_url text,
  rate_text text,
  rate_per_1k numeric,
  currency text,
  min_views int,
  budget_left_pct numeric,
  participants int,
  requires_product_link boolean not null default false,
  required_hashtags text[] not null default '{}',
  required_mentions text[] not null default '{}',
  required_platforms text[] not null default '{}',
  join_status text not null default 'not_joined'
    check (join_status in ('not_joined','joined','rejected')),
  join_account_label text,
  deadline_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- item pusat ----------
create table public.items (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  lane_code text not null references public.lanes(code),
  campaign_id uuid references public.campaigns(id),
  parent_item_id uuid references public.items(id),
  variant text check (variant in ('A','B')),
  subtype text,
  title text not null,
  status text not null default 'draft' check (status in (
    'draft','intake','assigned','production','handoff_qc','revision',
    'ready_to_publish','publishing','published','submitted','reviewing',
    'finished','blocked','dropped','held')),
  priority text not null default 'normal'
    check (priority in ('urgent','high','normal','low')),
  source_creator text,
  source_url text,
  source_timestamp_text text,
  angle_hook text,
  brief_text text,
  caption_text text,
  rights_credit text,
  saturation_check text,
  variant_diff_notes text,
  drive_folder_url text,
  target_date date,
  internal_deadline_at timestamptz,
  scheduled_publish_at timestamptz,
  current_owner_id uuid references public.people(id),
  next_action text,
  blocked_reason text,
  blocked_owner_id uuid references public.people(id),
  blocked_since timestamptz,
  previous_status text,
  dropped_reason text,
  held_reason text,
  legacy_tab text,
  legacy_notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint variant_b_needs_parent check (variant is distinct from 'B' or parent_item_id is not null),
  constraint blocked_needs_reason check (status <> 'blocked' or (blocked_reason is not null and blocked_owner_id is not null)),
  constraint dropped_needs_reason check (status <> 'dropped' or dropped_reason is not null)
);
create index items_status_idx on public.items (status);
create index items_lane_date_idx on public.items (lane_code, target_date);
create index items_owner_status_idx on public.items (current_owner_id, status);
create index items_slot_idx on public.items (scheduled_publish_at);
create index items_campaign_idx on public.items (campaign_id);
create index items_parent_idx on public.items (parent_item_id);

create table public.item_assignments (
  item_id uuid not null references public.items(id) on delete cascade,
  person_id uuid not null references public.people(id),
  role_in_item text not null check (role_in_item in
    ('manager','writer','production','qc','publisher','submitter','reviewer')),
  primary key (item_id, role_in_item)
);

-- ---------- asset (link Drive saja, berversi) ----------
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  kind text not null check (kind in
    ('final_video','caption_txt','srt','cover','contact_sheet','svg','preview','brief','source','other')),
  drive_url text not null,
  drive_file_id text,
  version int not null default 1,
  is_current boolean not null default true,
  duration_sec numeric,
  width int,
  height int,
  bitrate_mbps numeric,
  file_size_mb numeric,
  provenance_note text,
  uploaded_by uuid references public.people(id),
  created_at timestamptz not null default now(),
  unique (item_id, kind, version)
);
create unique index assets_one_current_idx
  on public.assets (item_id, kind) where is_current;

-- ---------- publikasi & submission (anti-dobel) ----------
create table public.publications (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  platform text not null,
  account_id uuid not null references public.accounts(id),
  published_url text not null unique,
  published_at timestamptz not null default now(),
  views_snapshot int,
  notes text,
  unique (item_id, platform, account_id)
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  submitted_by uuid references public.people(id),
  submitted_at timestamptz not null default now(),
  review_status text not null default 'pending'
    check (review_status in ('pending','in_review','approved','rejected','paid')),
  external_ref text,
  proof_url text,
  notes text,
  unique (item_id, campaign_id)
);

-- ---------- QC, catatan, audit, token, impor ----------
create table public.qc_reviews (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  reviewer_id uuid not null references public.people(id),
  decision text not null check (decision in ('pass','fail','incomplete')),
  notes text,
  asset_version_reviewed int,
  created_at timestamptz not null default now(),
  constraint qc_fail_needs_notes check (decision = 'pass' or (notes is not null and length(trim(notes)) > 0))
);

create table public.item_notes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  author_id uuid references public.people(id),
  note_type text not null default 'general'
    check (note_type in ('decision','blocker','next_action','general')),
  body text not null,
  created_at timestamptz not null default now()
);

create table public.activity_log (
  id bigint generated always as identity primary key,
  item_id uuid references public.items(id),
  actor_person_id uuid references public.people(id),
  actor_label text,
  action text not null,
  from_status text,
  to_status text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_item_idx on public.activity_log (item_id, created_at);

create table public.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id),
  name text not null,
  token_hash text not null unique,
  scopes text[] not null default array['read'],
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  source_tab text not null,
  file_name text,
  dry_run boolean not null default true,
  rows_total int not null default 0,
  rows_imported int not null default 0,
  rows_skipped int not null default 0,
  report jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- idempotency untuk API agent (spec §9 FR-API-01)
create table public.idempotency_keys (
  key text primary key,
  person_id uuid references public.people(id),
  response_status int not null,
  response_body jsonb not null,
  created_at timestamptz not null default now()
);

-- ---------- updated_at otomatis ----------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();
create trigger campaigns_touch before update on public.campaigns
  for each row execute function public.touch_updated_at();

-- ---------- RLS dasar (spec §12 SEC-01) ----------
-- Penegakan transisi utama ada di service layer server; RLS adalah lapis kedua.
-- Kebijakan rinci per assignment disempurnakan agent di milestone M6,
-- tetapi RLS WAJIB aktif sejak migration pertama dan anon tidak boleh membaca apa pun.
alter table public.people enable row level security;
alter table public.lanes enable row level security;
alter table public.accounts enable row level security;
alter table public.campaigns enable row level security;
alter table public.items enable row level security;
alter table public.item_assignments enable row level security;
alter table public.assets enable row level security;
alter table public.publications enable row level security;
alter table public.submissions enable row level security;
alter table public.qc_reviews enable row level security;
alter table public.item_notes enable row level security;
alter table public.activity_log enable row level security;
alter table public.agent_tokens enable row level security;
alter table public.import_runs enable row level security;
alter table public.idempotency_keys enable row level security;

-- Pengguna login (authenticated) boleh membaca data operasional.
-- Tulis lewat server (service role) yang menegakkan state machine + scope token.
create policy read_all_authenticated on public.people
  for select to authenticated using (true);
create policy read_all_authenticated on public.lanes
  for select to authenticated using (true);
create policy read_all_authenticated on public.accounts
  for select to authenticated using (true);
create policy read_all_authenticated on public.campaigns
  for select to authenticated using (true);
create policy read_all_authenticated on public.items
  for select to authenticated using (true);
create policy read_all_authenticated on public.item_assignments
  for select to authenticated using (true);
create policy read_all_authenticated on public.assets
  for select to authenticated using (true);
create policy read_all_authenticated on public.publications
  for select to authenticated using (true);
create policy read_all_authenticated on public.submissions
  for select to authenticated using (true);
create policy read_all_authenticated on public.qc_reviews
  for select to authenticated using (true);
create policy read_all_authenticated on public.item_notes
  for select to authenticated using (true);
create policy read_all_authenticated on public.activity_log
  for select to authenticated using (true);
-- agent_tokens, import_runs, idempotency_keys: tanpa policy select untuk
-- authenticated/anon -> hanya service role (server) yang bisa mengakses.
