-- Programme F2/F3/F4: subprojects, multiple work categories, record notes.
-- Additive only: no existing row is changed.

-- F2. A separate column: parent_project_id already means "repeat order of".
alter table public.projects
  add column if not exists main_project_id uuid references public.projects(id) on delete restrict,
  -- F3. Ordered list: [{category, specs:[{label,value}], customerVisible}]
  add column if not exists work_specs jsonb not null default '[]'::jsonb
    constraint projects_work_specs_is_array check (jsonb_typeof(work_specs) = 'array');
create index if not exists projects_main_project_id_idx on public.projects (main_project_id) where main_project_id is not null;

create or replace function public.guard_project_hierarchy() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cur uuid := new.main_project_id;
  org uuid;
  steps int := 0;
begin
  if cur is null then return new; end if;
  if cur = new.id then
    raise exception 'A project cannot be its own main project' using errcode = '23514';
  end if;
  -- one writer at a time per organisation, so two opposite moves cannot form a loop
  perform pg_advisory_xact_lock(hashtextextended('project_hierarchy:' || new.organization_id::text, 0));
  while cur is not null loop
    select main_project_id, organization_id into cur, org from public.projects where id = cur;
    if org is distinct from new.organization_id then
      raise exception 'The main project must belong to the same organisation' using errcode = '23514';
    end if;
    steps := steps + 1;
    if cur = new.id or steps > 50 then
      raise exception 'That would make the project hierarchy circular' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists projects_hierarchy_guard on public.projects;
create trigger projects_hierarchy_guard before insert or update of main_project_id, organization_id
  on public.projects for each row execute function public.guard_project_hierarchy();

-- F4. One notes mechanism for every record type. Internal unless marked visible.
create table if not exists public.record_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  record_type text not null check (record_type in ('project','quotation','invoice','customer_po','company_po','delivery_challan','job_card','payment')),
  record_id uuid not null,
  title text not null default '',
  body text not null check (btrim(body) <> ''),
  customer_visible boolean not null default false,
  position integer not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists record_notes_record_idx on public.record_notes (organization_id, record_type, record_id);

-- A note is readable/writable exactly when its record is (same module
-- permission) and the record is in the caller's organisation.
create or replace function public.record_note_allowed(p_type text, p_id uuid, p_write boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_table text; v_module text; v_ok boolean;
begin
  select t, m into v_table, v_module from (values
    ('project','projects','projects'), ('quotation','quotations','quotations'),
    ('invoice','invoices','invoices'), ('customer_po','master_pos','purchase_orders'),
    ('company_po','company_pos','company_po'), ('delivery_challan','delivery_challans','delivery_challans'),
    ('job_card','job_cards','job_cards'), ('payment','payments','payments')
  ) as x(k, t, m) where k = p_type;
  if v_table is null or not public.has_permission(v_module, case when p_write then 'edit' else 'view' end) then
    return false;
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and organization_id = public.current_organization_id())', v_table)
    into v_ok using p_id;
  return v_ok;
end $$;
revoke all on function public.record_note_allowed(text, uuid, boolean) from public, anon;
grant execute on function public.record_note_allowed(text, uuid, boolean) to authenticated;

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists record_notes_touch on public.record_notes;
create trigger record_notes_touch before update on public.record_notes for each row execute function public.touch_updated_at();

alter table public.record_notes enable row level security;
revoke all on public.record_notes from anon;
grant select, insert, update, delete on public.record_notes to authenticated;
create policy record_notes_select on public.record_notes for select to authenticated
  using (organization_id = public.current_organization_id() and public.record_note_allowed(record_type, record_id, false));
create policy record_notes_insert on public.record_notes for insert to authenticated
  with check (organization_id = public.current_organization_id() and public.record_note_allowed(record_type, record_id, true));
create policy record_notes_update on public.record_notes for update to authenticated
  using (organization_id = public.current_organization_id() and public.record_note_allowed(record_type, record_id, true))
  with check (organization_id = public.current_organization_id() and public.record_note_allowed(record_type, record_id, true));
create policy record_notes_delete on public.record_notes for delete to authenticated
  using (organization_id = public.current_organization_id() and public.record_note_allowed(record_type, record_id, true));
