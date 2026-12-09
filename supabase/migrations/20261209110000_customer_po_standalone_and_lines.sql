-- =====================================================================
-- DRAFT — NOT APPLIED. Written during the Commercial Documents &
-- Invoicing Enhancement pass; requires explicit approval before running
-- against the live project. Apply AFTER 20261209100000 and BEFORE
-- running/deploying the frontend that depends on it
-- (PurchaseOrders.tsx, Invoices.tsx, purchaseOrdersApi.ts, invoicesApi.ts,
-- hydration.ts).
-- =====================================================================
--
-- Customer POs that exist without a quotation (Workflow B), PO line items,
-- and database-enforced quantity control for invoicing against them.
--
--  1. master_pos.quotation_id becomes NULLABLE (a customer PO may arrive
--     with no quotation — no dummy quotation is ever created). New optional
--     columns: project_id, delivery_address, delivery_date, tax_info, notes.
--     Existing rows are untouched. The RESTRICT FK to quotations stays.
--
--  2. master_po_items — the PO's own line items (description, hsn, ordered
--     quantity, unit price, optional project). Ordered quantity is never
--     mutated by invoicing; it can only be edited down to what is already
--     invoiced.
--
--  3. invoice_items.master_po_item_id — the authoritative invoice-line →
--     PO-line relationship. "Invoiced" and "remaining" are always DERIVED
--     (sum of invoice_items.quantity for the PO line); no counter is stored.
--     ON DELETE RESTRICT: a PO line that has been invoiced cannot be removed.
--
--  4. check_po_item_remaining() — BEFORE INSERT/UPDATE guard on
--     invoice_items. It row-locks the PO line (FOR UPDATE), so two
--     concurrent invoices for the same line serialize, and rejects the write
--     if ordered would be exceeded. Same pattern as the existing
--     check_dc_remaining / check_quotation_remaining guards. Deleting or
--     shrinking an invoice's lines frees quantity automatically.
--
--  5. replace_invoice_items(invoice, items jsonb) — delete + re-insert in
--     ONE transaction. The client previously deleted every item and then
--     inserted them one by one (non-atomic); with a guard that can reject an
--     insert, that would leave an invoice with its items wiped. SECURITY
--     INVOKER, so invoice_items RLS still applies.
--
--  6. get_po_item_balances(master_po_id) — ordered / invoiced / remaining
--     per line, for the invoice form. SECURITY DEFINER with an explicit
--     organization + permission check (a purchase_orders-only user cannot
--     read invoice_items directly, so an invoker view would under-report).
--
-- Known limits (documented, not hidden): invoices have no "Cancelled"
-- status today (only Unpaid / PartiallyPaid / Paid), so cancellation == delete,
-- which already frees quantity. If a Cancelled status is added, exclude it in
-- check_po_item_remaining and get_po_item_balances. Two invoices that each
-- touch the same TWO PO lines in opposite order can deadlock; Postgres aborts
-- one and the client shows the error — no data is lost.
--
-- Rollback (in order):
--   drop function public.get_po_item_balances(uuid);
--   drop function public.replace_invoice_items(uuid, jsonb);
--   drop trigger trg_invoice_items_po_remaining on public.invoice_items;
--   drop function public.check_po_item_remaining();
--   alter table public.invoice_items drop column master_po_item_id;
--   drop table public.master_po_items;
--   (master_pos columns can stay; quotation_id NOT NULL can only be restored
--    once no standalone PO exists.)
-- =====================================================================

begin;

-- ──────────────────────────────────────────────────────────────────────
-- 1. master_pos: standalone customer POs
-- ──────────────────────────────────────────────────────────────────────
alter table public.master_pos
  alter column quotation_id drop not null;

alter table public.master_pos
  add column if not exists project_id uuid
    references public.projects(id) on delete set null,
  add column if not exists delivery_address text,
  add column if not exists delivery_date date,
  add column if not exists tax_info text,
  add column if not exists notes text;

create index if not exists idx_master_pos_project
  on public.master_pos (project_id) where project_id is not null;

-- master_pos_insert only allows quotations.edit (POs used to be created
-- from a quotation). Standalone creation is a purchase_orders action.
drop policy if exists master_pos_insert_standalone on public.master_pos;
create policy master_pos_insert_standalone on public.master_pos for insert
  with check (
    has_permission('purchase_orders', 'create')
    and organization_id = current_organization_id()
  );

-- ──────────────────────────────────────────────────────────────────────
-- 2. master_po_items
-- ──────────────────────────────────────────────────────────────────────
create table if not exists public.master_po_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id)
    default public.current_organization_id(),
  master_po_id uuid not null references public.master_pos(id) on delete cascade,
  description text not null default '',
  hsn text,
  quantity numeric not null check (quantity > 0),
  unit_price numeric not null default 0 check (unit_price >= 0),
  project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_master_po_items_po
  on public.master_po_items (organization_id, master_po_id, created_at);

drop trigger if exists trg_master_po_items_updated_at on public.master_po_items;
create trigger trg_master_po_items_updated_at
  before update on public.master_po_items
  for each row execute function public.set_updated_at_timestamp();

-- Cross-organization guard + "ordered cannot drop below invoiced".
create or replace function public.master_po_items_guard()
returns trigger language plpgsql security definer set search_path = 'public' as $$
declare v_invoiced numeric;
begin
  if not exists (select 1 from public.master_pos p
                 where p.id = new.master_po_id and p.organization_id = new.organization_id) then
    raise exception 'Customer PO not found in this organization';
  end if;
  if tg_op = 'UPDATE' then
    if new.master_po_id is distinct from old.master_po_id then
      raise exception 'A PO line cannot be moved to another customer PO';
    end if;
    select coalesce(sum(quantity), 0) into v_invoiced
      from public.invoice_items where master_po_item_id = new.id;
    if new.quantity < v_invoiced then
      raise exception 'Ordered quantity % is below the already-invoiced quantity %',
        new.quantity, v_invoiced using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_master_po_items_guard on public.master_po_items;
create trigger trg_master_po_items_guard
  before insert or update on public.master_po_items
  for each row execute function public.master_po_items_guard();
revoke execute on function public.master_po_items_guard() from public, anon, authenticated;

alter table public.master_po_items enable row level security;

drop policy if exists master_po_items_select on public.master_po_items;
create policy master_po_items_select on public.master_po_items for select
  using (
    organization_id = current_organization_id()
    and (has_permission('purchase_orders', 'view') or has_permission('invoices', 'view'))
  );
drop policy if exists master_po_items_insert on public.master_po_items;
create policy master_po_items_insert on public.master_po_items for insert
  with check (
    organization_id = current_organization_id()
    and (has_permission('purchase_orders', 'create')
         or has_permission('purchase_orders', 'edit')
         or has_permission('quotations', 'edit'))
  );
drop policy if exists master_po_items_update on public.master_po_items;
create policy master_po_items_update on public.master_po_items for update
  using (has_permission('purchase_orders', 'edit') and organization_id = current_organization_id())
  with check (has_permission('purchase_orders', 'edit') and organization_id = current_organization_id());
drop policy if exists master_po_items_delete on public.master_po_items;
create policy master_po_items_delete on public.master_po_items for delete
  using (has_permission('purchase_orders', 'edit') and organization_id = current_organization_id());

-- ──────────────────────────────────────────────────────────────────────
-- 3. invoice_items -> PO line relationship
-- ──────────────────────────────────────────────────────────────────────
alter table public.invoice_items
  add column if not exists master_po_item_id uuid
    references public.master_po_items(id) on delete restrict;

create index if not exists idx_invoice_items_master_po_item
  on public.invoice_items (master_po_item_id) where master_po_item_id is not null;

-- ──────────────────────────────────────────────────────────────────────
-- 4. Over-invoicing guard (race-safe via row lock on the PO line)
-- ──────────────────────────────────────────────────────────────────────
create or replace function public.check_po_item_remaining()
returns trigger language plpgsql security definer set search_path = 'public' as $$
declare
  v_org uuid;
  v_ordered numeric;
  v_consumed numeric;
begin
  if new.master_po_item_id is null then
    return new;
  end if;

  select organization_id, quantity into v_org, v_ordered
    from public.master_po_items where id = new.master_po_item_id for update;

  if v_org is null then
    raise exception 'Customer PO line % not found', new.master_po_item_id;
  end if;
  if new.organization_id <> v_org then
    raise exception 'organization_id mismatch: invoice line org % does not match PO line org %',
      new.organization_id, v_org;
  end if;

  -- Exclude the row being written so an UPDATE does not count itself twice.
  select coalesce(sum(quantity), 0) into v_consumed
    from public.invoice_items
    where master_po_item_id = new.master_po_item_id
      and id is distinct from new.id;

  if v_consumed + new.quantity > v_ordered then
    raise exception
      'Customer PO over-invoicing: requested % exceeds remaining % (ordered %, already invoiced %)',
      new.quantity, (v_ordered - v_consumed), v_ordered, v_consumed
      using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists trg_invoice_items_po_remaining on public.invoice_items;
create trigger trg_invoice_items_po_remaining
  before insert or update of quantity, master_po_item_id on public.invoice_items
  for each row execute function public.check_po_item_remaining();
revoke execute on function public.check_po_item_remaining() from public, anon, authenticated;

-- ──────────────────────────────────────────────────────────────────────
-- 5. Atomic replace of an invoice's line items
-- ──────────────────────────────────────────────────────────────────────
create or replace function public.replace_invoice_items(p_invoice_id uuid, p_items jsonb)
returns void language plpgsql security invoker set search_path = 'public' as $$
declare it jsonb;
begin
  delete from public.invoice_items where invoice_id = p_invoice_id;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    insert into public.invoice_items
      (invoice_id, description, hsn, quantity, price, project_id, master_po_item_id, created_at)
    values (
      p_invoice_id,
      it->>'description',
      it->>'hsn',
      (it->>'quantity')::numeric,
      (it->>'price')::numeric,
      nullif(it->>'project_id', '')::uuid,
      nullif(it->>'master_po_item_id', '')::uuid,
      clock_timestamp()  -- keeps line order (now() is identical inside one tx)
    );
  end loop;
end $$;

grant execute on function public.replace_invoice_items(uuid, jsonb) to authenticated;

-- ──────────────────────────────────────────────────────────────────────
-- 6. Derived balances for the invoice form
-- ──────────────────────────────────────────────────────────────────────
create or replace function public.get_po_item_balances(p_master_po_id uuid)
returns table (
  master_po_item_id uuid,
  ordered_qty numeric,
  invoiced_qty numeric,
  remaining_qty numeric
) language plpgsql stable security definer set search_path = 'public' as $$
begin
  if not (has_permission('purchase_orders', 'view') or has_permission('invoices', 'view')) then
    raise exception 'Not permitted' using errcode = '42501';
  end if;
  return query
    select i.id, i.quantity,
           coalesce(sum(ii.quantity), 0),
           i.quantity - coalesce(sum(ii.quantity), 0)
      from public.master_po_items i
      left join public.invoice_items ii on ii.master_po_item_id = i.id
     where i.master_po_id = p_master_po_id
       and i.organization_id = current_organization_id()
     group by i.id, i.quantity;
end $$;

revoke execute on function public.get_po_item_balances(uuid) from public, anon;
grant execute on function public.get_po_item_balances(uuid) to authenticated;

commit;
