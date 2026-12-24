-- Programme F7: device-independent attendance. Reuses employees,
-- attendance_events, attendance_records and the employees.* permissions.
-- No biometric templates or images are stored anywhere.

create table if not exists public.attendance_shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  name text not null check (btrim(name) <> ''),
  start_time time not null,
  end_time time not null,               -- earlier than start_time = night shift
  grace_minutes integer not null default 10 check (grace_minutes >= 0),
  break_minutes integer not null default 0 check (break_minutes >= 0),
  weekly_off integer[] not null default '{0}',   -- 0 = Sunday
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists attendance_shifts_one_default on public.attendance_shifts (organization_id) where is_default;

create table if not exists public.attendance_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  name text not null check (btrim(name) <> ''),
  location text,
  api_key_hash text unique,             -- sha256 hex; the key itself is shown once
  is_active boolean not null default true,
  last_sync_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_identities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  employee_id uuid not null references public.employees(id) on delete cascade,
  device_id uuid references public.attendance_devices(id) on delete cascade,  -- null = every device
  device_user_id text not null check (btrim(device_user_id) <> ''),
  created_at timestamptz not null default now()
);
create unique index if not exists attendance_identities_unique on public.attendance_identities
  (organization_id, coalesce(device_id, '00000000-0000-0000-0000-000000000000'::uuid), device_user_id);

create table if not exists public.attendance_employee_shifts (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  shift_id uuid not null references public.attendance_shifts(id) on delete cascade
);

create table if not exists public.attendance_sync_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  device_id uuid references public.attendance_devices(id) on delete set null,
  source text not null check (source in ('api','csv')),
  received integer not null,
  inserted integer not null,
  duplicates integer not null,
  unmatched jsonb not null default '[]'::jsonb,
  rejected integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_correction_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  requested_in timestamptz,
  requested_out timestamptz,
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null default auth.uid(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (requested_in is not null or requested_out is not null),
  check (requested_in is null or requested_out is null or requested_out > requested_in)
);

-- The same punch delivered twice (re-sync, re-imported file) is one event.
create unique index if not exists attendance_events_device_dedupe on public.attendance_events
  (organization_id, coalesce(device_id, ''), external_biometric_ref, event_at)
  where external_biometric_ref is not null;

-- One ingestion path for the CSV import (signed-in user) and the device bridge
-- (service role). Events: [{deviceUserId, at, direction?}] with `at` carrying an offset.
create or replace function public.ingest_attendance_events(p_org uuid, p_device uuid, p_source text, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e jsonb; emp uuid; v_at timestamptz; v_dir text; v_uid text; n int;
  received int := 0; inserted int := 0; dup int := 0; rejected int := 0;
  unmatched jsonb := '[]'::jsonb;
  dev text := '';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if p_org is distinct from public.current_organization_id() or not public.has_permission('employees','edit') then
      raise exception 'Not allowed to import attendance' using errcode = '42501';
    end if;
  end if;
  if p_device is not null then
    if not exists (select 1 from public.attendance_devices where id = p_device and organization_id = p_org and is_active) then
      raise exception 'Unknown or inactive attendance device' using errcode = '23503';
    end if;
    dev := p_device::text;
  end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 5000 then
    raise exception 'Send between 1 and 5000 events' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(p_events) loop
    received := received + 1;
    v_uid := btrim(coalesce(e->>'deviceUserId', ''));
    begin
      -- an offset is required: a bare local time is ambiguous
      if coalesce(e->>'at','') !~ '(Z|[+-]\d{2}:?\d{2})$' then raise exception 'no offset'; end if;
      v_at := (e->>'at')::timestamptz;
    exception when others then rejected := rejected + 1; continue;
    end;
    if v_uid = '' or v_at > now() + interval '1 day' then rejected := rejected + 1; continue; end if;
    select i.employee_id into emp from public.attendance_identities i
      where i.organization_id = p_org and i.device_user_id = v_uid and (i.device_id = p_device or i.device_id is null)
      order by i.device_id nulls last limit 1;
    if emp is null then
      if not unmatched ? v_uid then unmatched := unmatched || to_jsonb(v_uid); end if;
      continue;
    end if;
    v_dir := case when lower(e->>'direction') = 'out' then 'out' else 'in' end;
    insert into public.attendance_events (organization_id, employee_id, event_at, direction, verification_method, device_id, external_biometric_ref, result, notes)
    values (p_org, emp, v_at, v_dir, case when p_source = 'api' then 'biometric_fingerprint' else 'other' end,
            nullif(dev,''), v_uid, 'success', case when e->>'direction' is null then 'direction-unknown' end)
    on conflict do nothing;
    get diagnostics n = row_count;
    if n = 1 then inserted := inserted + 1; else dup := dup + 1; end if;
  end loop;
  insert into public.attendance_sync_batches (organization_id, device_id, source, received, inserted, duplicates, unmatched, rejected, created_by)
  values (p_org, p_device, p_source, received, inserted, dup, unmatched, rejected, auth.uid());
  if p_device is not null then update public.attendance_devices set last_sync_at = now() where id = p_device; end if;
  return jsonb_build_object('received', received, 'inserted', inserted, 'duplicates', dup, 'unmatched', unmatched, 'rejected', rejected);
end $$;
revoke all on function public.ingest_attendance_events(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.ingest_attendance_events(uuid, uuid, text, jsonb) to authenticated, service_role;

create or replace function public.decide_attendance_correction(p_id uuid, p_approve boolean, p_note text default null)
returns public.attendance_correction_requests language plpgsql security definer set search_path = public as $$
declare r public.attendance_correction_requests;
begin
  if not public.has_permission('employees','edit') then
    raise exception 'Not allowed to decide attendance corrections' using errcode = '42501';
  end if;
  update public.attendance_correction_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = p_note
   where id = p_id and organization_id = public.current_organization_id() and status = 'pending'
   returning * into r;
  if r.id is null then raise exception 'No pending request with that id' using errcode = 'P0002'; end if;
  return r;
end $$;
revoke all on function public.decide_attendance_correction(uuid, boolean, text) from public, anon;
grant execute on function public.decide_attendance_correction(uuid, boolean, text) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['attendance_shifts','attendance_devices','attendance_identities','attendance_employee_shifts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy %I on public.%I for select to authenticated using (organization_id = public.current_organization_id() and public.has_permission('employees','view'))$p$, t||'_select', t);
    execute format($p$create policy %I on public.%I for all to authenticated using (organization_id = public.current_organization_id() and public.has_permission('employees','edit')) with check (organization_id = public.current_organization_id() and public.has_permission('employees','edit'))$p$, t||'_write', t);
  end loop;
end $$;
-- the key hash never needs to reach a browser
revoke select on public.attendance_devices from authenticated;
grant select (id, organization_id, name, location, is_active, last_sync_at, created_at) on public.attendance_devices to authenticated;

alter table public.attendance_sync_batches enable row level security;
revoke all on public.attendance_sync_batches from anon;
revoke insert, update, delete on public.attendance_sync_batches from authenticated;
grant select on public.attendance_sync_batches to authenticated;
create policy attendance_sync_batches_select on public.attendance_sync_batches for select to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('employees','view'));

alter table public.attendance_correction_requests enable row level security;
revoke all on public.attendance_correction_requests from anon;
revoke update, delete on public.attendance_correction_requests from authenticated;
grant select, insert on public.attendance_correction_requests to authenticated;
-- staff may raise and see their own; employees.view/edit covers everyone's
create policy attendance_corrections_select on public.attendance_correction_requests for select to authenticated
  using (organization_id = public.current_organization_id()
    and (public.has_permission('employees','view') or employee_id = (select employee_id from public.profiles where id = auth.uid())));
create policy attendance_corrections_insert on public.attendance_correction_requests for insert to authenticated
  with check (organization_id = public.current_organization_id() and requested_by = auth.uid() and status = 'pending' and decided_by is null
    and exists (select 1 from public.employees e where e.id = employee_id and e.organization_id = public.current_organization_id())
    and (public.has_permission('employees','edit') or employee_id = (select employee_id from public.profiles where id = auth.uid())));
