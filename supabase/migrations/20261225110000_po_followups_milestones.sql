-- Programme F5/F6: customer PO follow-up and manually recorded milestones.

create table if not exists public.po_followups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  subject_type text not null check (subject_type in ('project','quotation')),
  subject_id uuid not null,
  status text not null check (status in ('received','awaiting_customer','action_required','partially_received','not_required')),
  responsible_employee_id uuid references public.employees(id) on delete set null,
  expected_po_date date,
  follow_up_date date,
  remarks text,
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, subject_type, subject_id)
);

create table if not exists public.po_followup_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  followup_id uuid not null references public.po_followups(id) on delete cascade,
  status text not null,
  responsible_employee_id uuid,
  expected_po_date date,
  follow_up_date date,
  remarks text,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists po_followup_history_followup_idx on public.po_followup_history (followup_id, changed_at);

-- Rows stay inside the organisation: subject and employee are checked here.
create or replace function public.guard_po_followup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.projects where id = new.subject_id and organization_id = new.organization_id and new.subject_type = 'project')
     and not exists (select 1 from public.quotations where id = new.subject_id and organization_id = new.organization_id and new.subject_type = 'quotation') then
    raise exception 'Unknown % for this organisation', new.subject_type using errcode = '23503';
  end if;
  if new.responsible_employee_id is not null and not exists (select 1 from public.employees where id = new.responsible_employee_id and organization_id = new.organization_id) then
    raise exception 'Unknown employee for this organisation' using errcode = '23503';
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
drop trigger if exists po_followups_guard on public.po_followups;
create trigger po_followups_guard before insert or update on public.po_followups for each row execute function public.guard_po_followup();

create or replace function public.log_po_followup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.po_followup_history (organization_id, followup_id, status, responsible_employee_id, expected_po_date, follow_up_date, remarks, changed_by)
  values (new.organization_id, new.id, new.status, new.responsible_employee_id, new.expected_po_date, new.follow_up_date, new.remarks, new.updated_by);
  return null;
end $$;
drop trigger if exists po_followups_history on public.po_followups;
create trigger po_followups_history after insert or update on public.po_followups for each row execute function public.log_po_followup();

create table if not exists public.project_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  project_id uuid not null references public.projects(id) on delete cascade,
  milestone text not null check (milestone in ('enquiry_received','quotation_issued','quotation_accepted','po_received','project_started','production_started','production_completed','inspection_completed','dispatch','invoice_issued','payment_received','project_completed')),
  occurred_on date not null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (organization_id, project_id, milestone)
);

alter table public.po_followups enable row level security;
alter table public.po_followup_history enable row level security;
alter table public.project_milestones enable row level security;
revoke all on public.po_followups, public.po_followup_history, public.project_milestones from anon;
grant select, insert, update, delete on public.po_followups, public.project_milestones to authenticated;
revoke insert, update, delete on public.po_followup_history from authenticated;
grant select on public.po_followup_history to authenticated;

create policy po_followups_select on public.po_followups for select to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','view'));
create policy po_followups_insert on public.po_followups for insert to authenticated
  with check (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','edit'));
create policy po_followups_update on public.po_followups for update to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','edit'))
  with check (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','edit'));
create policy po_followups_delete on public.po_followups for delete to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','edit'));
create policy po_followup_history_select on public.po_followup_history for select to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('purchase_orders','view'));

create policy project_milestones_select on public.project_milestones for select to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('projects','view'));
create policy project_milestones_write on public.project_milestones for all to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('projects','edit'))
  with check (organization_id = public.current_organization_id() and public.has_permission('projects','edit')
    and exists (select 1 from public.projects p where p.id = project_id and p.organization_id = public.current_organization_id()));
