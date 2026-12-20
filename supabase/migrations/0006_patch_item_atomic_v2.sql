-- Muse Content OS — Atomic item patch v2 (M7.1)
-- Allows manager/owner fields (including current_owner_id and next_action),
-- enforces patch guardrails inside the transaction, and logs one activity_log
-- entry per changed field (old -> new).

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
  v_lane_paused boolean := false;
  v_requires_product_link boolean := false;
  v_next_campaign_id uuid;
  v_next_variant text;
  v_next_parent_id uuid;
  v_next_diff_notes text;
  v_next_owner_id uuid;
  v_field text;
  v_old_json jsonb;
  v_new_json jsonb;
  v_old_val jsonb;
  v_new_val jsonb;
  v_allowed text[] := array[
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
    'variant',
    'current_owner_id',
    'next_action'
  ];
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

  -- Guardrail: paused lane (MC) must remain held or dropped
  select coalesce(is_paused, false) into v_lane_paused
  from public.lanes
  where code = v_item.lane_code;

  if (v_lane_paused or v_item.lane_code = 'MC')
     and v_item.status not in ('held', 'dropped') then
    raise exception 'LANE_PAUSED: Lane % sedang dijeda (paused). Item harus tetap berstatus held atau dropped.', v_item.lane_code
      using errcode = 'P0001';
  end if;

  -- Effective values for Variant B & campaign guardrails
  v_next_variant := upper(coalesce(
    case when p_fields ? 'variant' then nullif(p_fields->>'variant', '') else v_item.variant end,
    ''
  ));
  v_next_parent_id := case
    when p_fields ? 'parent_item_id' then nullif(p_fields->>'parent_item_id', '')::uuid
    else v_item.parent_item_id
  end;
  v_next_diff_notes := case
    when p_fields ? 'variant_diff_notes' then nullif(p_fields->>'variant_diff_notes', '')
    else v_item.variant_diff_notes
  end;
  v_next_owner_id := case
    when p_fields ? 'current_owner_id' then nullif(p_fields->>'current_owner_id', '')::uuid
    else v_item.current_owner_id
  end;
  v_next_campaign_id := case
    when p_fields ? 'campaign_id' then nullif(p_fields->>'campaign_id', '')::uuid
    else v_item.campaign_id
  end;

  if v_next_variant = 'B'
     and (v_next_parent_id is null or btrim(coalesce(v_next_diff_notes, '')) = '') then
    raise exception 'VARIANT_B_INCOMPLETE: Varian B wajib memiliki parent_item_id dan variant_diff_notes.'
      using errcode = 'P0001';
  end if;

  if v_next_campaign_id is not null and v_next_owner_id is not null then
    select coalesce(requires_product_link, false) into v_requires_product_link
    from public.campaigns
    where id = v_next_campaign_id;

    if v_requires_product_link then
      raise exception 'PRODUCT_LINK_CAMPAIGN_BLOCKED: Kampanye dengan kewajiban tautan produk tidak boleh memiliki current_owner_id.'
        using errcode = 'P0001';
    end if;
  end if;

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
         campaign_id           = v_next_campaign_id,
         parent_item_id        = v_next_parent_id,
         variant               = case when p_fields ? 'variant' then nullif(p_fields->>'variant', '') else variant end,
         current_owner_id      = v_next_owner_id,
         next_action           = case when p_fields ? 'next_action' then nullif(p_fields->>'next_action', '') else next_action end,
         version               = v_item.version + 1
   where id = p_item_id
   returning * into v_updated;

  -- Log one activity_log row per changed field (old -> new)
  v_old_json := to_jsonb(v_item);
  v_new_json := to_jsonb(v_updated);

  foreach v_field in array v_allowed loop
    if p_fields ? v_field then
      v_old_val := v_old_json -> v_field;
      v_new_val := v_new_json -> v_field;
      if v_old_val is distinct from v_new_val then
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
            'field', v_field,
            'old', v_old_val,
            'new', v_new_val,
            'version', v_updated.version
          )
        );
      end if;
    end if;
  end loop;

  return v_updated;
end;
$$;

revoke execute on function public.patch_item_atomic(uuid, int, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.patch_item_atomic(uuid, int, jsonb, uuid, text) to service_role;
