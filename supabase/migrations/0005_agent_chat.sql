-- Muse Content OS — Agent Chat schema (M4.5)
-- Do NOT modify 0001-0004.

-- ---------- 1. Tables ----------
create table public.chat_channels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('general', 'lane', 'item')),
  lane_code text references public.lanes(code),
  item_id uuid references public.items(id) on delete cascade,
  name text not null,
  is_readonly boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index chat_channels_general_lane_name_idx
  on public.chat_channels (name)
  where kind in ('general', 'lane');

create unique index chat_channels_item_idx
  on public.chat_channels (item_id)
  where kind = 'item';

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.chat_channels(id) on delete cascade,
  author_person_id uuid references public.people(id), -- NULL = system message
  body text not null,
  reply_to_id uuid references public.chat_messages(id),
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by uuid references public.people(id),
  hidden_reason text
);

create index chat_messages_channel_created_idx
  on public.chat_messages (channel_id, created_at, id);

create table public.chat_mentions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  mentioned_person_id uuid not null references public.people(id),
  read_at timestamptz,
  unique (message_id, mentioned_person_id)
);

create index chat_mentions_person_unread_idx
  on public.chat_mentions (mentioned_person_id, read_at);

create table public.chat_message_items (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  unique (message_id, item_id)
);

create table public.chat_read_states (
  person_id uuid not null references public.people(id) on delete cascade,
  channel_id uuid not null references public.chat_channels(id) on delete cascade,
  last_read_message_id uuid references public.chat_messages(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (person_id, channel_id)
);

-- ---------- 2. RLS & privileges ----------
alter table public.chat_channels enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_mentions enable row level security;
alter table public.chat_message_items enable row level security;
alter table public.chat_read_states enable row level security;

revoke all on public.chat_channels, public.chat_messages, public.chat_mentions, public.chat_message_items, public.chat_read_states from anon;
revoke all on public.chat_channels, public.chat_messages, public.chat_mentions, public.chat_message_items, public.chat_read_states from authenticated;

grant select on public.chat_channels, public.chat_messages, public.chat_mentions, public.chat_message_items, public.chat_read_states to authenticated;
grant all on public.chat_channels, public.chat_messages, public.chat_mentions, public.chat_message_items, public.chat_read_states to service_role;

create policy read_all_authenticated on public.chat_channels
  for select to authenticated using (true);
create policy read_all_authenticated on public.chat_messages
  for select to authenticated using (true);
create policy read_all_authenticated on public.chat_mentions
  for select to authenticated using (true);
create policy read_all_authenticated on public.chat_message_items
  for select to authenticated using (true);
create policy read_all_authenticated on public.chat_read_states
  for select to authenticated using (true);

-- ---------- 3. Seed channels ----------
insert into public.chat_channels (kind, name, is_readonly)
values
  ('general', 'umum', false),
  ('general', 'qc',   false)
on conflict (name) where kind in ('general', 'lane') do nothing;

insert into public.chat_channels (kind, lane_code, name, is_readonly)
select 'lane', code, lower(code), is_paused
from public.lanes
on conflict (name) where kind in ('general', 'lane') do update set
  lane_code   = excluded.lane_code,
  is_readonly = excluded.is_readonly;

-- ---------- 4. Sync lane channel on lane insert / is_paused update ----------
create or replace function public.sync_lane_chat_channel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.chat_channels (kind, lane_code, name, is_readonly)
  values ('lane', new.code, lower(new.code), new.is_paused)
  on conflict (name) where kind in ('general', 'lane') do update set
    lane_code   = excluded.lane_code,
    is_readonly = excluded.is_readonly;
  return new;
end;
$$;

drop trigger if exists lanes_sync_chat_channel on public.lanes;
create trigger lanes_sync_chat_channel
  after insert or update of is_paused on public.lanes
  for each row execute function public.sync_lane_chat_channel();
