create table public.whatsapp_ia_v2_pilot_settings (
  id smallint primary key default 1 check (id = 1),
  mode text not null default 'off' check (mode in ('off','shadow')),
  number text,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  check (
    (mode = 'off' and number is null and expires_at is null)
    or
    (mode = 'shadow' and number is not null and number ~ '^55[1-9][0-9]{9,10}$' and expires_at is not null)
  )
);
alter table public.whatsapp_ia_v2_pilot_settings enable row level security;
revoke all on public.whatsapp_ia_v2_pilot_settings from public, anon, authenticated;
grant select, insert, update on public.whatsapp_ia_v2_pilot_settings to service_role;
insert into public.whatsapp_ia_v2_pilot_settings(id, mode) values (1,'off');
