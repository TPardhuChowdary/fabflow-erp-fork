-- Project <-> Company Purchase Order link (for the project's Related Documents tab).
--
-- WHY: a Company PO (company_pos, issued to a vendor) has no project reference
-- anywhere: not on the header and not on its lines (items is a bare jsonb array
-- of {description, quantity, unit, rate, ...}). Nothing in the existing data can
-- identify a project reliably, and matching on names/descriptions is not an
-- acceptable substitute. This is the smallest relational change that makes the
-- association real:
--   * header-level (a PO is linked to a project, not each line: lines have no
--     stable key to hang a foreign key on),
--   * a proper foreign key to both sides, so a link can never dangle,
--   * the same organization on every side (trigger),
--   * RLS on the PO's own permission: company_po.view to read, company_po.edit
--     to link/unlink.
-- Purely additive: no existing table, column, policy, trigger or function changes,
-- and no data is backfilled (existing POs simply have no links until a user links
-- them). Frontends that do not know the table are unaffected.
create table public.company_po_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id()
    references public.organizations(id),
  company_po_id uuid not null references public.company_pos(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint company_po_projects_po_project_key unique (company_po_id, project_id)
);

create index idx_cpp_org_project on public.company_po_projects (organization_id, project_id);
create index idx_cpp_org_cpo on public.company_po_projects (organization_id, company_po_id);

alter table public.company_po_projects enable row level security;

create policy company_po_projects_select on public.company_po_projects
  for select using (
    has_permission('company_po', 'view') and organization_id = current_organization_id()
  );
create policy company_po_projects_insert on public.company_po_projects
  for insert with check (
    has_permission('company_po', 'edit') and organization_id = current_organization_id()
  );
create policy company_po_projects_delete on public.company_po_projects
  for delete using (
    has_permission('company_po', 'edit') and organization_id = current_organization_id()
  );
-- No UPDATE policy on purpose: a link is created or removed, never edited.

-- The PO, the project and the link must all belong to the same organization.
-- SECURITY DEFINER so the check does not depend on the caller's read access to
-- either parent table.
create or replace function public.check_company_po_project_org()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_po_org uuid;
  v_project_org uuid;
begin
  select organization_id into v_po_org from public.company_pos where id = new.company_po_id;
  select organization_id into v_project_org from public.projects where id = new.project_id;
  if v_po_org is null or v_project_org is null
     or v_po_org <> new.organization_id or v_project_org <> new.organization_id then
    raise exception 'organization_id mismatch: company PO %, project % and the link must belong to the same organization',
      new.company_po_id, new.project_id;
  end if;
  return new;
end;
$function$;

revoke all on function public.check_company_po_project_org() from public, anon;

create trigger trg_cpp_org_check
  before insert or update on public.company_po_projects
  for each row execute function public.check_company_po_project_org();

comment on table public.company_po_projects is
  'Which projects a Company Purchase Order was raised for (header-level link). Read by the project Related Documents tab.';
