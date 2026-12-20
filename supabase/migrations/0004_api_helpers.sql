-- Muse Content OS — Atomic API helper RPC functions (M2)
-- Only callable by service_role; execute is revoked from public, anon, authenticated.

-- ---------- 1. Atomic non-status item patch with optimistic locking ----------
create or replace function public.patch_item_atomic(
  p_item_id uuid,
  p_expected_version int,
  p_fields jsonb,
  p_actor_person_id uuid default null,
  p_actor_label text default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
  v_updated public.items;
  v_changed_fields text[];
begin
  select * into v_item
  from public.items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'ITEM_NOT_FOUND: item tidak ditemukan' using errcode = 'P0002';
  end if;

  if p_expected_version is null or v_item.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: expected %, got %', p_expected_version, v_item.version
      using errcode = '40001';
  end if;

  select coalesce(array_agg(k order by k), array[]::text[])
    into v_changed_fields
  from jsonb_object_keys(coalesce(p_fields, '{}'::jsonb)) as k
  where k = any(array[
    'title',
    'priority',
    'source_creator',
    'source_url',
    'source_timestamp_text',
    'angle_hook',
    'brief_text',
    'caption_text',
    'rights_credit',
    'saturation_check',
    'variant_diff_notes',
    'drive_folder_url',
    'target_date',
    'internal_deadline_at',
    'scheduled_publish_at',
    'subtype',
    'campaign_id',
    'parent_item_id',
    'variant'
  ]);

  update public.items
     set title                 = case when p_fields ? 'title' then p_fields->>'title' else title end,
         priority              = case when p_fields ? 'priority' then p_fields->>'priority' else priority end,
         source_creator        = case when p_fields ? 'source_creator' then nullif(p_fields->>'source_creator', '') else source_creator end,
         source_url            = case when p_fields ? 'source_url' then nullif(p_fields->>'source_url', '') else source_url end,
         source_timestamp_text = case when p_fields ? 'source_timestamp_text' then nullif(p_fields->>'source_timestamp_text', '') else source_timestamp_text end,
         angle_hook            = case when p_fields ? 'angle_hook' then nullif(p_fields->>'angle_hook', '') else angle_hook end,
         brief_text            = case when p_fields ? 'brief_text' then nullif(p_fields->>'brief_text', '') else brief_text end,
         caption_text          = case when p_fields ? 'caption_text' then nullif(p_fields->>'caption_text', '') else caption_text end,
         rights_credit         = case when p_fields ? 'rights_credit' then nullif(p_fields->>'rights_credit', '') else rights_credit end,
         saturation_check      = case when p_fields ? 'saturation_check' then nullif(p_fields->>'saturation_check', '') else saturation_check end,
         variant_diff_notes    = case when p_fields ? 'variant_diff_notes' then nullif(p_fields->>'variant_diff_notes', '') else variant_diff_notes end,
         drive_folder_url      = case when p_fields ? 'drive_folder_url' then nullif(p_fields->>'drive_folder_url', '') else drive_folder_url end,
         target_date           = case when p_fields ? 'target_date' then nullif(p_fields->>'target_date', '')::date else target_date end,
         internal_deadline_at  = case when p_fields ? 'internal_deadline_at' then nullif(p_fields->>'internal_deadline_at', '')::timestamptz else internal_deadline_at end,
         scheduled_publish_at  = case when p_fields ? 'scheduled_publish_at' then nullif(p_fields->>'scheduled_publish_at', '')::timestamptz else scheduled_publish_at end,
         subtype               = case when p_fields ? 'subtype' then nullif(p_fields->>'subtype', '') else subtype end,
         campaign_id           = case when p_fields ? 'campaign_id' then nullif(p_fields->>'campaign_id', '')::uuid else campaign_id end,
         parent_item_id        = case when p_fields ? 'parent_item_id' then nullif(p_fields->>'parent_item_id', '')::uuid else parent_item_id end,
         variant               = case when p_fields ? 'variant' then nullif(p_fields->>'variant', '') else variant end,
         version               = v_item.version + 1
   where id = p_item_id
   returning * into v_updated;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_actor_person_id,
    p_actor_label,
    'patch_item',
    v_item.status,
    v_item.status,
    jsonb_build_object(
      'fields', coalesce(to_jsonb(v_changed_fields), '[]'::jsonb),
      'version', v_updated.version
    )
  );

  return v_updated;
end;
$$;

-- ---------- 2. Atomic item note creation ----------
create or replace function public.add_item_note_atomic(
  p_item_id uuid,
  p_author_id uuid,
  p_note_type text,
  p_body text,
  p_actor_label text default null
)
returns public.item_notes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note public.item_notes;
begin
  perform 1 from public.items where id = p_item_id;
  if not found then
    raise exception 'ITEM_NOT_FOUND: item tidak ditemukan' using errcode = 'P0002';
  end if;

  insert into public.item_notes (
    item_id, author_id, note_type, body
  ) values (
    p_item_id,
    p_author_id,
    coalesce(nullif(p_note_type, ''), 'general'),
    p_body
  )
  returning * into v_note;

  insert into public.activity_log (
    item_id, actor_person_id, actor_label, action, from_status, to_status, detail
  ) values (
    p_item_id,
    p_author_id,
    p_actor_label,
    'add_note',
    null,
    null,
    jsonb_build_object(
      'note_id', v_note.id,
      'note_type', v_note.note_type
    )
  );

  return v_note;
end;
$$;

-- ---------- Restrict execution to service_role only ----------
revoke execute on function public.patch_item_atomic(uuid, int, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.patch_item_atomic(uuid, int, jsonb, uuid, text) to service_role;

revoke execute on function public.add_item_note_atomic(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.add_item_note_atomic(uuid, uuid, text, text, text) to service_role;
