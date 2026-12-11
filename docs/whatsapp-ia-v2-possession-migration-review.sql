-- Review-only migration, not applied to production by this change.
alter table public.whatsapp_ia_v2_pilot_settings
  add column possession_challenge_id uuid,
  add column possession_challenge jsonb,
  add column possession_revision text,
  add column possession_expires_at timestamptz,
  add column possession_proof jsonb;
-- Existing singleton RLS and service-role-only grants remain unchanged.
alter table public.whatsapp_ia_v2_pilot_settings add constraint pilot_possession_fields
check (
  (possession_challenge_id is null and possession_challenge is null and possession_revision is null and possession_expires_at is null and possession_proof is null)
  or
  (possession_challenge_id is not null and possession_challenge is not null and jsonb_typeof(possession_challenge)='object' and possession_revision is not null and possession_expires_at is not null and (possession_proof is null or jsonb_typeof(possession_proof)='object'))
);
-- Clear proofs whenever the existing configuration changes, including reauthorization.
create function public.whatsapp_ia_v2_clear_possession() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.updated_at is distinct from old.updated_at or new.number is distinct from old.number
    or new.mode is distinct from old.mode or new.expires_at is distinct from old.expires_at then
    new.possession_challenge_id := null;
    new.possession_challenge := null;
    new.possession_revision := null;
    new.possession_expires_at := null;
    new.possession_proof := null;
  end if;
  return new;
end;
$$;
revoke all on function public.whatsapp_ia_v2_clear_possession() from public, anon, authenticated;
grant execute on function public.whatsapp_ia_v2_clear_possession() to service_role;
create trigger whatsapp_ia_v2_clear_possession
before update on public.whatsapp_ia_v2_pilot_settings
for each row execute function public.whatsapp_ia_v2_clear_possession();
