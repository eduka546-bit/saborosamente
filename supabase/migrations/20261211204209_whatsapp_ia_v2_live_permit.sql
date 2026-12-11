alter table public.whatsapp_ia_v2_pilot_settings
add column live_number text,
add column live_revision timestamptz,
add constraint whatsapp_ia_v2_live_pair check ((live_number is null and live_revision is null) or (live_number ~ '^55[1-9][0-9]{9,10}$' and live_number is not null and live_revision is not null));
create function public.whatsapp_ia_v2_revoke_live_on_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
 if new.number is distinct from old.number or new.mode is distinct from old.mode or
    new.expires_at is distinct from old.expires_at or new.updated_at is distinct from old.updated_at then
   new.live_number := null; new.live_revision := null;
 end if;
 return new;
end;
$$;
revoke all on function public.whatsapp_ia_v2_revoke_live_on_change() from public, anon, authenticated;
grant execute on function public.whatsapp_ia_v2_revoke_live_on_change() to service_role;
create trigger whatsapp_ia_v2_revoke_live_on_change before update on public.whatsapp_ia_v2_pilot_settings
for each row execute function public.whatsapp_ia_v2_revoke_live_on_change();