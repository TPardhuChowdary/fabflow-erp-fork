-- Programme F8: WhatsApp access to the existing read-only agent tools.

create table if not exists public.whatsapp_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  user_id uuid not null references public.profiles(id) on delete cascade,
  phone_e164 text not null unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  is_active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id),
  user_id uuid references public.profiles(id) on delete set null,
  wa_message_id text unique,            -- dedupe: the provider redelivers
  direction text not null check (direction in ('in','out')),
  phone text not null,
  body text not null default '',
  tools text[] not null default '{}',
  status text not null default 'received' check (status in ('received','processing','answered','sent','simulated','rejected','rate_limited','failed')),
  error text,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_messages_phone_idx on public.whatsapp_messages (phone, created_at desc);

create or replace function public.guard_whatsapp_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = new.user_id and organization_id = new.organization_id) then
    raise exception 'That user belongs to another organisation' using errcode = '23503';
  end if;
  return new;
end $$;
drop trigger if exists whatsapp_links_guard on public.whatsapp_links;
create trigger whatsapp_links_guard before insert or update on public.whatsapp_links for each row execute function public.guard_whatsapp_link();

alter table public.whatsapp_links enable row level security;
alter table public.whatsapp_messages enable row level security;
revoke all on public.whatsapp_links, public.whatsapp_messages from anon;
grant select, insert, update, delete on public.whatsapp_links to authenticated;
revoke insert, update, delete on public.whatsapp_messages from authenticated;
grant select on public.whatsapp_messages to authenticated;
-- A mapped number reads with that user's access. So a settings editor may map
-- only themself; mapping somebody else takes an administrator.
create policy whatsapp_links_all on public.whatsapp_links for all to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('settings','edit'))
  with check (
    organization_id = public.current_organization_id()
    and public.has_permission('settings','edit')
    and (
      user_id = auth.uid()
      or exists (
        select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
        where ur.user_id = auth.uid() and r.is_admin
      )
    )
  );
create policy whatsapp_messages_select on public.whatsapp_messages for select to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('settings','edit'));
