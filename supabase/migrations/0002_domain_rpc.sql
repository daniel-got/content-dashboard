-- Muse Content OS — Atomic domain RPC functions (M1)
-- Only callable by service_role; execute is revoked from public, anon, authenticated.

-- ---------- 1. Concurrency-safe item code generator ----------
create or replace function public.generate_item_code(p_prefix text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_num int;
  v_escaped text;
begin
  if p_prefix is null or length(trim(p_prefix)) = 0 then
    raise exception 'INVALID_PREFIX: prefix tidak boleh kosong' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('item_code:' || p_prefix));

  -- Escape regex special characters in prefix just in case
  v_escaped := regexp_replace(p_prefix, '([.*+?^${}()|[\]\\])', '\\\1', 'g');

  select max((substring(code from ('^' || v_escaped || '([0-9]+)$')))::int)
    into v_max_num
  from public.items
  where code ~ ('^' || v_escaped || '([0-9]+)$');

  return p_prefix || lpad((coalesce(v_max_num, 0) + 1)::text, 3, '0');
end;
$$;

-- ---------- 2. Atomic item creation ----------
create or replace function public.create_item_atomic(
  p_lane_code text,
  p_title text,
  p_prefix text,
  p_code text default null,
  p_actor_person_id uuid default null,
  p_actor_label text default null,
  p_fields jsonb default '{}'::jsonb,
  p_assignments jsonb default '[]'::jsonb
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_item public.items;
  v_assignment jsonb;
begin
  if p_code is null or length(trim(p_code)) = 0 then
    v_code := public.generate_item_code(p_prefix);
  else
    v_code := trim(p_code);
  end if;

  insert into public.items (
    code,
    lane_code,
    title,
    campaign_id,
    parent_item_id,
    variant,
    subtype,
    status,
    priority,
    source_creator,
    source_url,
    source_timestamp_text,
    angle_hook,
    brief_text,
    caption_text,
    rights_credit,
    saturation_check,
    variant_diff_notes,
    drive_folder_url,
    target_date,
    internal_deadline_at,
    scheduled_publish_at,
    current_owner_id,
    next_action,
    held_reason,
    legacy_tab,
    legacy_notes
  ) values (
    v_code,
    p_lane_code,
    p_title,
    nullif(p_fields->>'campaign_id', '')::uuid,
    nullif(p_fields->>'parent_item_id', '')::uuid,
    nullif(p_fields->>'variant', ''),
    nullif(p_fields->>'subtype', ''),
    coalesce(nullif(p_fields->>'status', ''), 'draft'),
    coalesce(nullif(p_fields->>'priority', ''), 'normal'),
    nullif(p_fields->>'source_creator', ''),
    nullif(p_fields->>'source_url', ''),
    nullif(p_fields->>'source_timestamp_text', ''),
    nullif(p_fields->>'angle_hook', ''),
    nullif(p_fields->>'brief_text', ''),
    nullif(p_fields->>'caption_text', ''),
    nullif(p_fields->>'rights_credit', ''),
    nullif(p_fields->>'saturation_check', ''),
    nullif(p_fields->>'variant_diff_notes', ''),
    nullif(p_fields->>'drive_folder_url', ''),
    nullif(p_fields->>'target_date', '')::date,
    nullif(p_fields->>'internal_deadline_at', '')::timestamptz,
    nullif(p_fields->>'scheduled_publish_at', '')::timestamptz,
    nullif(p_fields->>'current_owner_id', '')::uuid,
    nullif(p_fields->>'next_action', ''),
    nullif(p_fields->>'held_reason', ''),
    nullif(p_fields->>'legacy_tab', ''),
    nullif(p_fields->>'legacy_notes', '')
  )
  returning * into v_item;

  if jsonb_typeof(p_assignments) = 'array' then
    for v_assignment in select * from jsonb_array_elements(p_assignments) loop
      insert into public.item_assignments (item_id, person_id, role_in_item)
      values (
        v_item.id,
        (v_assignment->>'person_id')::uuid,
        v_assignment->>'role_in_item'
      )
      on conflict (item_id, role_in_item) do update set
        person_id = excluded.person_id;
    end loop;
  end if;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    v_item.id,
    p_actor_person_id,
    p_actor_label,
    'create_item',
    null,
    v_item.status,
    jsonb_build_object(
      'code', v_item.code,
      'lane_code', v_item.lane_code,
      'assignments_count', case when jsonb_typeof(p_assignments) = 'array' then jsonb_array_length(p_assignments) else 0 end
    )
  );

  return v_item;
end;
$$;

-- ---------- 3. Atomic status transition ----------
create or replace function public.transition_item_atomic(
  p_item_id uuid,
  p_expected_version int,
  p_to_status text,
  p_actor_person_id uuid,
  p_actor_label text,
  p_next_owner_id uuid default null,
  p_next_action text default null,
  p_note text default null,
  p_qc_decision text default null,
  p_qc_notes text default null,
  p_qc_asset_version int default null,
  p_blocked_reason text default null,
  p_blocked_owner_id uuid default null,
  p_dropped_reason text default null,
  p_held_reason text default null,
  p_detail jsonb default '{}'::jsonb
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
  v_from_status text;
  v_updated public.items;
begin
  select * into v_item
  from public.items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'ITEM_NOT_FOUND: item tidak ditemukan' using errcode = 'P0002';
  end if;

  if p_expected_version is not null and v_item.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: expected %, got %', p_expected_version, v_item.version
      using errcode = '40001';
  end if;

  v_from_status := v_item.status;

  update public.items
     set status           = p_to_status,
         previous_status  = case
                              when p_to_status = 'blocked' then v_from_status
                              when v_from_status = 'blocked' then null
                              else previous_status
                            end,
         blocked_reason   = case
                              when p_to_status = 'blocked' then p_blocked_reason
                              when v_from_status = 'blocked' then null
                              else blocked_reason
                            end,
         blocked_owner_id = case
                              when p_to_status = 'blocked' then p_blocked_owner_id
                              when v_from_status = 'blocked' then null
                              else blocked_owner_id
                            end,
         blocked_since    = case
                              when p_to_status = 'blocked' then now()
                              when v_from_status = 'blocked' then null
                              else blocked_since
                            end,
         dropped_reason   = case
                              when p_to_status = 'dropped' then p_dropped_reason
                              else dropped_reason
                            end,
         held_reason      = case
                              when p_to_status = 'held' then p_held_reason
                              when v_from_status = 'held' then null
                              else held_reason
                            end,
         current_owner_id = coalesce(p_next_owner_id, current_owner_id),
         next_action      = coalesce(p_next_action, next_action),
         finished_at      = case
                              when p_to_status = 'finished' then now()
                              else finished_at
                            end,
         version          = v_item.version + 1
   where id = p_item_id
   returning * into v_updated;

  if p_qc_decision is not null then
    insert into public.qc_reviews (
      item_id, reviewer_id, decision, notes, asset_version_reviewed
    ) values (
      p_item_id, p_actor_person_id, p_qc_decision, p_qc_notes, p_qc_asset_version
    );
  end if;

  if p_note is not null and length(trim(p_note)) > 0 then
    insert into public.item_notes (item_id, author_id, note_type, body)
    values (
      p_item_id,
      p_actor_person_id,
      case when p_to_status = 'blocked' then 'blocker' else 'general' end,
      p_note
    );
  end if;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_actor_person_id,
    p_actor_label,
    'transition',
    v_from_status,
    p_to_status,
    coalesce(p_detail, '{}'::jsonb)
  );

  return v_updated;
end;
$$;

-- ---------- 4. Atomic asset registration (versioned Drive metadata) ----------
create or replace function public.register_asset_atomic(
  p_item_id uuid,
  p_kind text,
  p_drive_url text,
  p_drive_file_id text default null,
  p_provenance_note text default null,
  p_uploaded_by uuid default null,
  p_meta jsonb default '{}'::jsonb
)
returns public.assets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next_version int;
  v_asset public.assets;
begin
  perform 1 from public.items where id = p_item_id for update;
  if not found then
    raise exception 'ITEM_NOT_FOUND: item tidak ditemukan' using errcode = 'P0002';
  end if;

  select coalesce(max(version), 0) + 1
    into v_next_version
  from public.assets
  where item_id = p_item_id and kind = p_kind;

  update public.assets
     set is_current = false
   where item_id = p_item_id
     and kind = p_kind
     and is_current = true;

  insert into public.assets (
    item_id, kind, drive_url, drive_file_id, version, is_current,
    duration_sec, width, height, bitrate_mbps, file_size_mb,
    provenance_note, uploaded_by
  ) values (
    p_item_id,
    p_kind,
    p_drive_url,
    p_drive_file_id,
    v_next_version,
    true,
    nullif(p_meta->>'duration_sec', '')::numeric,
    nullif(p_meta->>'width', '')::int,
    nullif(p_meta->>'height', '')::int,
    nullif(p_meta->>'bitrate_mbps', '')::numeric,
    nullif(p_meta->>'file_size_mb', '')::numeric,
    p_provenance_note,
    p_uploaded_by
  )
  returning * into v_asset;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_uploaded_by,
    null,
    'register_asset',
    null,
    null,
    jsonb_build_object(
      'asset_id', v_asset.id,
      'kind', p_kind,
      'version', v_next_version,
      'drive_file_id', p_drive_file_id
    )
  );

  return v_asset;
end;
$$;

-- ---------- 5. Atomic publication registration ----------
create or replace function public.register_publication_atomic(
  p_item_id uuid,
  p_platform text,
  p_account_id uuid,
  p_published_url text,
  p_actor_person_id uuid default null,
  p_actor_label text default null,
  p_notes text default null
)
returns public.publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pub public.publications;
begin
  insert into public.publications (
    item_id, platform, account_id, published_url, notes
  ) values (
    p_item_id, p_platform, p_account_id, p_published_url, p_notes
  )
  returning * into v_pub;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_actor_person_id,
    p_actor_label,
    'register_publication',
    null,
    null,
    jsonb_build_object(
      'publication_id', v_pub.id,
      'platform', p_platform,
      'account_id', p_account_id,
      'published_url', p_published_url
    )
  );

  return v_pub;
end;
$$;

-- ---------- 6. Atomic submission registration ----------
create or replace function public.register_submission_atomic(
  p_item_id uuid,
  p_campaign_id uuid,
  p_submitted_by uuid default null,
  p_review_status text default 'pending',
  p_external_ref text default null,
  p_proof_url text default null,
  p_notes text default null,
  p_actor_label text default null
)
returns public.submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.submissions;
begin
  insert into public.submissions (
    item_id, campaign_id, submitted_by, review_status, external_ref, proof_url, notes
  ) values (
    p_item_id, p_campaign_id, p_submitted_by, p_review_status, p_external_ref, p_proof_url, p_notes
  )
  returning * into v_sub;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_submitted_by,
    p_actor_label,
    'register_submission',
    null,
    null,
    jsonb_build_object(
      'submission_id', v_sub.id,
      'campaign_id', p_campaign_id,
      'review_status', p_review_status
    )
  );

  return v_sub;
end;
$$;

-- ---------- Restrict execution to service_role only ----------
revoke execute on function public.generate_item_code(text) from public, anon, authenticated;
grant execute on function public.generate_item_code(text) to service_role;

revoke execute on function public.create_item_atomic(text, text, text, text, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_item_atomic(text, text, text, text, uuid, text, jsonb, jsonb) to service_role;

revoke execute on function public.transition_item_atomic(uuid, int, text, uuid, text, uuid, text, text, text, text, int, text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.transition_item_atomic(uuid, int, text, uuid, text, uuid, text, text, text, text, int, text, uuid, text, text, jsonb) to service_role;

revoke execute on function public.register_asset_atomic(uuid, text, text, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.register_asset_atomic(uuid, text, text, text, text, uuid, jsonb) to service_role;

revoke execute on function public.register_publication_atomic(uuid, text, uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.register_publication_atomic(uuid, text, uuid, text, uuid, text, text) to service_role;

revoke execute on function public.register_submission_atomic(uuid, uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_submission_atomic(uuid, uuid, uuid, text, text, text, text, text) to service_role;
