-- Muse Content OS — M9 Mention Ontime (cursor index, strict per-actor RLS, optional HMAC webhooks)
-- Do NOT modify 0001-0006.

-- ---------- 1. Cursor timestamp on chat_mentions ----------
alter table public.chat_mentions
  add column if not exists created_at timestamptz not null default now();

create index if not exists chat_mentions_person_created_idx
  on public.chat_mentions (mentioned_person_id, created_at desc, id desc);

-- ---------- 2. Strict per-actor RLS on chat_mentions (safe for Supabase Realtime) ----------
drop policy if exists read_all_authenticated on public.chat_mentions;
drop policy if exists read_own_mentions on public.chat_mentions;

create policy read_own_mentions on public.chat_mentions
  for select to authenticated
  using (
    exists (
      select 1 from public.people p
      where p.id = chat_mentions.mentioned_person_id
        and p.auth_user_id = auth.uid()
    )
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_mentions'
     ) then
    execute 'alter publication supabase_realtime add table public.chat_mentions';
  end if;
end $$;

-- ---------- 3. Optional per-actor mention webhooks (server-only) ----------
create table if not exists public.actor_mention_webhooks (
  person_id uuid primary key references public.people(id) on delete cascade,
  webhook_url text not null,
  webhook_secret text not null,
  is_active boolean not null default true,
  last_delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mention_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  mention_id uuid not null unique references public.chat_mentions(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  status text not null check (status in ('pending', 'delivered', 'failed')) default 'pending',
  attempts integer not null default 0,
  last_status_code integer,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mention_webhook_deliveries_person_idx
  on public.mention_webhook_deliveries (person_id, created_at desc);

alter table public.actor_mention_webhooks enable row level security;
alter table public.mention_webhook_deliveries enable row level security;

revoke all on public.actor_mention_webhooks, public.mention_webhook_deliveries from anon;
revoke all on public.actor_mention_webhooks, public.mention_webhook_deliveries from authenticated;
grant all on public.actor_mention_webhooks, public.mention_webhook_deliveries to service_role;
