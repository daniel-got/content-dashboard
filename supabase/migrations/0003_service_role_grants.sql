-- Minimal explicit grants for service_role (server-only) and authenticated read access.
-- Necessary on Supabase projects where default public schema table grants are disabled.
-- anon retains zero table privileges; agent_tokens/import_runs/idempotency_keys stay service_role-only.

grant usage on schema public to service_role, authenticated;

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

grant select on
  public.people,
  public.lanes,
  public.accounts,
  public.campaigns,
  public.items,
  public.item_assignments,
  public.assets,
  public.publications,
  public.submissions,
  public.qc_reviews,
  public.item_notes,
  public.activity_log
to authenticated;
