-- Muse Content OS — Seed konfigurasi saja (produksi & lokal)
-- Sumber konfigurasi: .spec-pack/muse-content-os/05_seed_config.json
-- Idempotent: aman dijalankan berulang kali. Data demo ada di supabase/seed_demo.sql.

-- ---------- 1. People (6 orang) ----------
insert into public.people (name, system_role, is_active) values
  ('Isnt',  'owner',      true),
  ('Kipli', 'manager',    true),
  ('Mumun', 'production', true),
  ('Mimin', 'production', true),
  ('Koplo', 'production', true),
  ('Kuplu', 'publisher',  true)
on conflict (name) do update set
  system_role = excluded.system_role,
  is_active   = excluded.is_active;

-- ---------- 2. Lanes (8 lane) ----------
insert into public.lanes (code, name, id_prefix, is_paused, daily_quota, publish_slots, sort_order) values
  ('MC', 'MC Coding', 'MC-', true,
    '{}'::jsonb,
    '[]'::jsonb,
    1),
  ('CF', 'Clipping luar negeri', 'CF-', false,
    '{"note":"mengikuti antrean campaign"}'::jsonb,
    '[]'::jsonb,
    2),
  ('CD', 'Clipping dalam negeri', 'CD-', false,
    '{"campaign_min":5,"draft_stock":1,"trybuzzer_clipping":3,"trybuzzer_micro_max":15,"trybuzzer_micro_target":10,"variant_a_upload":4,"variant_b_follows_a":true}'::jsonb,
    '["08:00","12:00","16:00","20:00"]'::jsonb,
    3),
  ('NC-CF', 'Non-campaign luar negeri', 'NC-', false,
    '{"items":4}'::jsonb,
    '["09:00","13:00","17:00","21:00"]'::jsonb,
    4),
  ('NC-CD', 'Non-campaign dalam negeri', 'NC-', false,
    '{"items":4,"moments":2,"variants_per_moment":["A","B"]}'::jsonb,
    '{"A":["09:00","17:00"],"B":["13:00","21:00"]}'::jsonb,
    5),
  ('MICROSTOCK', 'Adobe Stock microstock', null, false,
    '{"MSI":3,"MSV":2,"items":5}'::jsonb,
    '["20:00"]'::jsonb,
    6),
  ('SFE', 'Seasonal Film Edit', 'SFE-', false,
    '{"items":1}'::jsonb,
    '["19:00"]'::jsonb,
    7),
  ('TOON', 'Toon Explainer Inggris', 'TE-', false,
    '{"items":6}'::jsonb,
    '[]'::jsonb,
    8)
on conflict (code) do update set
  name          = excluded.name,
  id_prefix     = excluded.id_prefix,
  is_paused     = excluded.is_paused,
  daily_quota   = excluded.daily_quota,
  publish_slots = excluded.publish_slots,
  sort_order    = excluded.sort_order;

-- ---------- 3. Accounts (8 akun) ----------
insert into public.accounts (platform, handle, display_name, lane_codes, is_active) values
  ('tiktok',      '@nielsinotniel',     'TikTok CD/NC-CD A',          array['CD','NC-CD'],       true),
  ('tiktok',      '@miilaqueza',        'TikTok varian B / SFE',      array['CD','NC-CD','SFE'], true),
  ('tiktok',      '@niels_clipping',    'TikTok CF/NC-CF manual',     array['CF','NC-CF'],       true),
  ('youtube',     '@animeindoku',       'Anime Indo KU',              array['CD','NC-CD'],       true),
  ('youtube',     '@danielcalvin8114',  'YouTube SFE',                array['SFE'],              true),
  ('instagram',   '@noir.corp_',        'Instagram CD/NC-CD',         array['CD','NC-CD'],       true),
  ('threads',     '@noir.corp_',        'Threads TryBuzzer/micro',    array['CD'],               true),
  ('adobe_stock', 'contributor',        'Adobe Stock contributor',    array['MICROSTOCK'],       true)
on conflict (platform, handle) do update set
  display_name = excluded.display_name,
  lane_codes   = excluded.lane_codes,
  is_active    = excluded.is_active;
