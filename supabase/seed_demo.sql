-- Demo data only — NEVER run in production.
-- Muse Content OS — Seed data demo (M-17)
-- Jalankan SETELAH supabase/seed.sql. Idempotent: aman dijalankan berulang kali.

-- ---------- 1. Demo Campaigns (fixed UUIDs for idempotency) ----------
insert into public.campaigns (
  id, source, brand, title, external_url, rate_text, rate_per_1k, currency,
  min_views, budget_left_pct, participants, requires_product_link,
  required_hashtags, required_platforms, join_status, notes
) values
  (
    '10000000-0000-4000-8000-000000000001',
    'konten_com', 'Brand Kopi Nusantara', 'Kopi Nusantara Clipping Challenge',
    'https://konten.com/campaigns/kopi-nusantara-demo',
    'Rp 15.000 / 1K views', 15000, 'IDR', 5000, 62.5, 48, false,
    array['#KopiNusantara','#NgopiBareng'], array['tiktok','instagram'],
    'joined', 'Campaign aktif demo untuk CD.'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    'content_rewards', 'Global Podcast Lab', 'Global Podcast Highlights S4',
    'https://contentrewards.example/global-podcast-s4',
    '$1.20 / 1K views', 1.2, 'USD', 10000, 45.0, 120, false,
    array['#PodcastClip'], array['tiktok'],
    'joined', 'Campaign luar negeri demo untuk CF.'
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    'trybuzzer', 'Toko Gadget Demo', 'Promo Keranjang Kuning Gadget (DO NOT ASSIGN)',
    'https://trybuzzer.example/gadget-keranjang-kuning',
    'Rp 20.000 / 1K views', 20000, 'IDR', 3000, 80.0, 15, true,
    array['#GadgetDemo'], array['tiktok'],
    'not_joined', 'Sengaja requires_product_link=true untuk menguji guardrail AC-06. Tidak boleh di-assign ke item.'
  )
on conflict (id) do update set
  title                 = excluded.title,
  requires_product_link = excluded.requires_product_link,
  join_status           = excluded.join_status,
  notes                 = excluded.notes;

-- ---------- 2. Demo Items (M-17) ----------
-- MC (paused) -> held
insert into public.items (
  code, lane_code, title, status, priority, target_date,
  current_owner_id, held_reason, next_action, drive_folder_url
) values (
  'MC-001', 'MC', 'MC Coding Ep 01 — Intro Setup (Paused)', 'held', 'low', current_date,
  (select id from public.people where name = 'Mumun'),
  'Lane MC sedang paused sampai keputusan restart dari owner.',
  'Tunggu keputusan restart lane MC dari Isnt.',
  'https://drive.google.com/drive/folders/demo-mc-001'
) on conflict (code) do nothing;

-- CD (A/B variant pair: CD-001 A, KK-001 B pointing to CD-001)
insert into public.items (
  code, lane_code, campaign_id, variant, title, status, priority,
  target_date, scheduled_publish_at, current_owner_id, next_action,
  angle_hook, caption_text, drive_folder_url
) values (
  'CD-001', 'CD', '10000000-0000-4000-8000-000000000001', 'A',
  'Kopi Nusantara — Hook Barista Pagi', 'ready_to_publish', 'high',
  current_date, (current_date + time '16:00') at time zone 'Asia/Jakarta',
  (select id from public.people where name = 'Kuplu'),
  'Kuplu jadwalkan upload ke @nielsinotniel slot 16:00 WIB.',
  'POV barista baru buka kedai jam 6 pagi',
  'Pagi tanpa kopi tuh rasanya ada yang kurang ☕ #KopiNusantara #NgopiBareng',
  'https://drive.google.com/drive/folders/demo-cd-001'
) on conflict (code) do nothing;

insert into public.items (
  code, lane_code, campaign_id, parent_item_id, variant, variant_diff_notes,
  title, status, priority, target_date, scheduled_publish_at, current_owner_id,
  next_action, angle_hook, drive_folder_url
) values (
  'KK-001', 'CD', '10000000-0000-4000-8000-000000000001',
  (select id from public.items where code = 'CD-001'),
  'B',
  'Hook diganti ke close-up espresso shot, teks pembuka diperpendek, pacing 15% lebih cepat.',
  'Kopi Nusantara — Varian B Close-up Espresso', 'handoff_qc', 'normal',
  current_date, (current_date + time '20:00') at time zone 'Asia/Jakarta',
  (select id from public.people where name = 'Kipli'),
  'Kipli review QC final_video v1 varian B.',
  'Close-up suara mesin espresso 2 detik pertama',
  'https://drive.google.com/drive/folders/demo-kk-001'
) on conflict (code) do nothing;

-- CF (1 overdue, 1 production)
insert into public.items (
  code, lane_code, campaign_id, title, status, priority,
  target_date, internal_deadline_at, scheduled_publish_at,
  current_owner_id, next_action, source_creator, drive_folder_url
) values
  (
    'CF-001', 'CF', '10000000-0000-4000-8000-000000000002',
    'Podcast Lab — Why Sleep Beats Hustle (OVERDUE)', 'production', 'urgent',
    current_date - 1, now() - interval '18 hours', now() - interval '6 hours',
    (select id from public.people where name = 'Mumun'),
    'Selesaikan render final dan handoff ke QC Kipli segera.',
    'Global Podcast Lab',
    'https://drive.google.com/drive/folders/demo-cf-001'
  ),
  (
    'CF-002', 'CF', '10000000-0000-4000-8000-000000000002',
    'Podcast Lab — 3 Habits of Top Founders', 'assigned', 'normal',
    current_date + 1, now() + interval '1 day', now() + interval '2 days',
    (select id from public.people where name = 'Mumun'),
    'Mulai clipping timestamp 14:20-15:45.',
    'Global Podcast Lab',
    'https://drive.google.com/drive/folders/demo-cf-002'
  )
on conflict (code) do nothing;

-- NC-CF (2 items, 1 blocked)
insert into public.items (
  code, lane_code, title, status, priority, target_date,
  current_owner_id, blocked_reason, blocked_owner_id, blocked_since, previous_status,
  next_action, drive_folder_url
) values (
  'NC-101', 'NC-CF', 'Global Tech Insight — AI Chips Explained', 'blocked', 'high', current_date,
  (select id from public.people where name = 'Mumun'),
  'Menunggu konfirmasi link sumber HD tanpa watermark.',
  (select id from public.people where name = 'Kipli'),
  now() - interval '4 hours',
  'production',
  'Kipli berikan alternatif source video HD.',
  'https://drive.google.com/drive/folders/demo-nc-101'
) on conflict (code) do nothing;

insert into public.items (
  code, lane_code, title, status, priority, target_date,
  scheduled_publish_at, current_owner_id, next_action, drive_folder_url
) values (
  'NC-102', 'NC-CF', 'Street Interview — Favorite Book of 2026', 'published', 'normal',
  current_date - 1, now() - interval '1 day',
  (select id from public.people where name = 'Isnt'),
  'Pantau performa 48 jam lalu tutup ke finished.',
  'https://drive.google.com/drive/folders/demo-nc-102'
) on conflict (code) do nothing;

-- NC-CD (2 items: NC-201 variant A, NC-202 variant B pointing to NC-201)
insert into public.items (
  code, lane_code, variant, title, status, priority, target_date,
  scheduled_publish_at, current_owner_id, next_action, drive_folder_url
) values (
  'NC-201', 'NC-CD', 'A', 'Obrolan Malam — Mitos Produktivitas', 'reviewing', 'normal',
  current_date - 1, now() - interval '1 day',
  (select id from public.people where name = 'Kipli'),
  'Cek metrik 24 jam sebelum ditandai finished.',
  'https://drive.google.com/drive/folders/demo-nc-201'
) on conflict (code) do nothing;

insert into public.items (
  code, lane_code, parent_item_id, variant, variant_diff_notes, title, status, priority, target_date,
  scheduled_publish_at, current_owner_id, next_action, drive_folder_url
) values (
  'NC-202', 'NC-CD',
  (select id from public.items where code = 'NC-201'),
  'B',
  'Cut pembuka langsung ke punchline mitos produktivitas.',
  'Obrolan Malam — Mitos Produktivitas (Clip B)', 'production', 'normal',
  current_date, (current_date + time '21:00') at time zone 'Asia/Jakarta',
  (select id from public.people where name = 'Koplo'),
  'Finalisasi subtitle dan export v1.',
  'https://drive.google.com/drive/folders/demo-nc-202'
) on conflict (code) do nothing;

-- MICROSTOCK (1 MSI + 1 MSV)
insert into public.items (
  code, lane_code, subtype, title, status, priority, target_date,
  internal_deadline_at, current_owner_id, next_action, drive_folder_url
) values
  (
    'MSI-001', 'MICROSTOCK', 'MSI', 'Flat Icon Set — Cloud Security Vector', 'revision', 'normal',
    current_date, (current_date + time '18:00') at time zone 'Asia/Jakarta',
    (select id from public.people where name = 'Koplo'),
    'Perbaiki stroke alignment di ikon ke-3 sesuai catatan QC.',
    'https://drive.google.com/drive/folders/demo-msi-001'
  ),
  (
    'MSV-001', 'MICROSTOCK', 'MSV', 'Abstract Neon Wave Loop 4K', 'finished', 'normal',
    current_date - 2, now() - interval '2 days',
    (select id from public.people where name = 'Kipli'),
    'Selesai — sudah diunggah ke Adobe Stock.',
    'https://drive.google.com/drive/folders/demo-msv-001'
  )
on conflict (code) do nothing;

-- SFE (2 items)
insert into public.items (
  code, lane_code, title, status, priority, target_date,
  scheduled_publish_at, current_owner_id, next_action, drive_folder_url
) values
  (
    'SFE-001', 'SFE', 'Winter Arc Film Edit — Tokyo Rain', 'publishing', 'high',
    current_date, (current_date + time '19:00') at time zone 'Asia/Jakarta',
    (select id from public.people where name = 'Kuplu'),
    'Upload ke TikTok @miilaqueza lalu catat URL publikasi.',
    'https://drive.google.com/drive/folders/demo-sfe-001'
  ),
  (
    'SFE-002', 'SFE', 'Autumn Nostalgia — City Lights Montage', 'draft', 'low',
    current_date + 2, null,
    (select id from public.people where name = 'Koplo'),
    'Pilih musik bebas royalti dan tentukan referensi warna.',
    'https://drive.google.com/drive/folders/demo-sfe-002'
  )
on conflict (code) do nothing;

-- TOON (2 items; TE-001 ready_to_publish with NO publisher assigned)
insert into public.items (
  code, lane_code, title, status, priority, target_date,
  current_owner_id, next_action, drive_folder_url
) values
  (
    'TE-001', 'TOON', 'How Compound Interest Works in 60s', 'ready_to_publish', 'normal',
    current_date,
    (select id from public.people where name = 'Kipli'),
    'Berhenti di ready_to_publish karena publisher TOON belum ditentukan (TBD).',
    'https://drive.google.com/drive/folders/demo-te-001'
  ),
  (
    'TE-002', 'TOON', 'Why Airplane Windows Are Round', 'intake', 'normal',
    current_date + 1,
    (select id from public.people where name = 'Mumun'),
    'Tunggu assignment resmi dari Kipli untuk mulai produksi.',
    'https://drive.google.com/drive/folders/demo-te-002'
  )
on conflict (code) do nothing;

-- ---------- 3. Demo Item Assignments ----------
insert into public.item_assignments (item_id, person_id, role_in_item)
select i.id, p.id, v.role_in_item
from (values
  ('MC-001', 'Mumun', 'production'),
  ('MC-001', 'Kipli', 'qc'),

  ('CD-001', 'Mimin', 'production'),
  ('CD-001', 'Kipli', 'qc'),
  ('CD-001', 'Kuplu', 'publisher'),
  ('CD-001', 'Kuplu', 'submitter'),

  ('KK-001', 'Mimin', 'production'),
  ('KK-001', 'Kipli', 'qc'),
  ('KK-001', 'Kuplu', 'publisher'),

  ('CF-001', 'Mumun', 'production'),
  ('CF-001', 'Kipli', 'qc'),
  ('CF-001', 'Isnt',  'publisher'),

  ('CF-002', 'Mumun', 'production'),
  ('CF-002', 'Kipli', 'qc'),
  ('CF-002', 'Isnt',  'publisher'),

  ('NC-101', 'Mumun', 'production'),
  ('NC-101', 'Kipli', 'qc'),
  ('NC-101', 'Isnt',  'publisher'),

  ('NC-102', 'Mumun', 'production'),
  ('NC-102', 'Kipli', 'qc'),
  ('NC-102', 'Isnt',  'publisher'),

  ('NC-201', 'Koplo', 'production'),
  ('NC-201', 'Kipli', 'qc'),
  ('NC-201', 'Kipli', 'publisher'),

  ('NC-202', 'Koplo', 'production'),
  ('NC-202', 'Kipli', 'qc'),
  ('NC-202', 'Kuplu', 'publisher'),

  ('MSI-001', 'Koplo', 'production'),
  ('MSI-001', 'Kipli', 'qc'),
  ('MSI-001', 'Kipli', 'publisher'),

  ('MSV-001', 'Koplo', 'production'),
  ('MSV-001', 'Kipli', 'qc'),
  ('MSV-001', 'Kipli', 'publisher'),

  ('SFE-001', 'Koplo', 'production'),
  ('SFE-001', 'Kipli', 'qc'),
  ('SFE-001', 'Kuplu', 'publisher'),

  ('SFE-002', 'Koplo', 'production'),
  ('SFE-002', 'Kipli', 'qc'),

  -- TE-001 intentionally has NO publisher assigned
  ('TE-001', 'Mumun', 'production'),
  ('TE-001', 'Kipli', 'qc'),

  ('TE-002', 'Mumun', 'production'),
  ('TE-002', 'Kipli', 'qc')
) as v(item_code, person_name, role_in_item)
join public.items i on i.code = v.item_code
join public.people p on p.name = v.person_name
on conflict (item_id, role_in_item) do update set
  person_id = excluded.person_id;

-- ---------- 4. Demo Assets (Google Drive metadata only) ----------
insert into public.assets (
  item_id, kind, drive_url, drive_file_id, version, is_current,
  duration_sec, width, height, file_size_mb, provenance_note, uploaded_by
)
select
  i.id, v.kind, v.drive_url, v.drive_file_id, v.version, true,
  v.duration_sec, v.width, v.height, v.file_size_mb, v.provenance_note, p.id
from (values
  ('CD-001', 'final_video',
    'https://drive.google.com/file/d/demo_cd_001_v1/view', 'demo_cd_001_v1',
    1, 32.5, 1080, 1920, 42.3, 'Export CapCut final varian A', 'Mimin'),
  ('CD-001', 'caption_txt',
    'https://drive.google.com/file/d/demo_cd_001_cap/view', 'demo_cd_001_cap',
    1, null, null, null, 0.01, 'Caption + hashtag campaign Kopi Nusantara', 'Mimin'),
  ('KK-001', 'final_video',
    'https://drive.google.com/file/d/demo_kk_001_v1/view', 'demo_kk_001_v1',
    1, 28.0, 1080, 1920, 38.1, 'Final video varian B siap QC Kipli', 'Mimin'),
  ('CF-001', 'source',
    'https://drive.google.com/file/d/demo_cf_001_src/view', 'demo_cf_001_src',
    1, 120.0, 1920, 1080, 155.0, 'Clip sumber dari Global Podcast Lab S4', 'Mumun'),
  ('SFE-001', 'final_video',
    'https://drive.google.com/file/d/demo_sfe_001_v1/view', 'demo_sfe_001_v1',
    1, 45.0, 1080, 1920, 64.8, 'Final edit siap upload TikTok', 'Koplo'),
  ('TE-001', 'final_video',
    'https://drive.google.com/file/d/demo_te_001_v1/view', 'demo_te_001_v1',
    1, 60.0, 1080, 1920, 51.2, 'QC passed, menunggu publisher TOON', 'Mumun'),
  ('MSI-001', 'svg',
    'https://drive.google.com/file/d/demo_msi_001_v1/view', 'demo_msi_001_v1',
    1, null, 4000, 4000, 1.4, 'Vector source untuk revisi ikon ke-3', 'Koplo')
) as v(item_code, kind, drive_url, drive_file_id, version, duration_sec, width, height, file_size_mb, provenance_note, person_name)
join public.items i on i.code = v.item_code
join public.people p on p.name = v.person_name
on conflict (item_id, kind, version) do nothing;
