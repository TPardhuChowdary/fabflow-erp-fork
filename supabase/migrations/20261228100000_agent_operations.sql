-- Agent operations: chat restore, a web waiting action, bill details on payables
-- and audited stock corrections. Additive only; the old app keeps working.

-- ---------------------------------------------------------------- chat restore
alter table public.agent_turns
  add column if not exists conversation_id uuid,
  add column if not exists attachments jsonb not null default '[]';
alter table public.agent_turns drop constraint if exists agent_turns_question_check;
alter table public.agent_turns add constraint agent_turns_question_check check (length(question) <= 8000);
alter table public.agent_turns drop constraint if exists agent_turns_answer_check;
alter table public.agent_turns add constraint agent_turns_answer_check check (length(answer) <= 16000);

-- The web chat's waiting action lives beside WhatsApp's, in a row only its owner
-- can reach. WhatsApp rows are keyed by phone number and stay service-role only.
grant select, insert, update, delete on public.whatsapp_pending_actions to authenticated;
drop policy if exists agent_pending_web_own on public.whatsapp_pending_actions;
create policy agent_pending_web_own on public.whatsapp_pending_actions for all to authenticated
  using (phone = 'web:' || auth.uid()::text and user_id = auth.uid())
  with check (phone = 'web:' || auth.uid()::text and user_id = auth.uid());

-- ---------------------------------------------------------------- supplier bills
alter table public.payables
  add column if not exists bill_number text,
  add column if not exists bill_date date,
  add column if not exists gst_amount numeric(14,2),
  add column if not exists bill_files jsonb not null default '[]';
alter table public.payables drop constraint if exists payables_gst_within_total;
alter table public.payables add constraint payables_gst_within_total
  check (gst_amount is null or (gst_amount >= 0 and gst_amount <= total_amount));
-- the same supplier bill cannot be entered twice in one financial year (April on)
create unique index if not exists payables_bill_once on public.payables (
  organization_id,
  lower(btrim(vendor_name)),
  lower(btrim(bill_number)),
  (coalesce(extract(year from (bill_date - interval '3 months'))::int, 0))
) where btrim(coalesce(bill_number, '')) <> '';

-- ---------------------------------------------------------------- stock corrections
-- Stock only moves through purchases and usage; a count correction gets its own
-- record with a reason, so the history explains every change.
create table if not exists public.inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  quantity_change numeric not null check (quantity_change <> 0),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists inventory_adjustments_item on public.inventory_adjustments (inventory_item_id, created_at desc);
alter table public.inventory_adjustments enable row level security;
revoke all on public.inventory_adjustments from anon;
revoke update, delete on public.inventory_adjustments from authenticated;
grant select, insert on public.inventory_adjustments to authenticated;
drop policy if exists inventory_adjustments_select on public.inventory_adjustments;
create policy inventory_adjustments_select on public.inventory_adjustments for select to authenticated
  using (public.has_permission('inventory', 'view') and organization_id = public.current_organization_id());
drop policy if exists inventory_adjustments_insert on public.inventory_adjustments;
create policy inventory_adjustments_insert on public.inventory_adjustments for insert to authenticated
  with check (public.has_permission('inventory', 'edit') and organization_id = public.current_organization_id()
    and created_by = auth.uid());

create or replace function public.apply_inventory_adjustment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  item record;
begin
  select current_stock, organization_id into item from inventory_items where id = new.inventory_item_id for update;
  -- refused here too, so an error below cannot tell an outsider the stock level
  if item is null or item.organization_id <> new.organization_id
     or new.organization_id is distinct from public.current_organization_id()
     or not public.has_permission('inventory', 'edit') then
    raise exception 'Inventory item not found';
  end if;
  if coalesce(item.current_stock, 0) + new.quantity_change < 0 then
    raise exception 'Stock cannot go below zero (in stock: %)', coalesce(item.current_stock, 0);
  end if;
  update inventory_items set current_stock = coalesce(current_stock, 0) + new.quantity_change, updated_at = now()
    where id = new.inventory_item_id;
  return new;
end $$;
revoke all on function public.apply_inventory_adjustment() from public, anon, authenticated;
drop trigger if exists inventory_adjustments_apply on public.inventory_adjustments;
create trigger inventory_adjustments_apply before insert on public.inventory_adjustments
  for each row execute function public.apply_inventory_adjustment();

-- ---------------------------------------------------------------- chat files
-- Any signed-in member may attach a file to the chat and read back their own.
-- Until now this needed payment or drawing rights, so a stock photo or a
-- supplier bill could not be sent by the people who handle them.
drop policy if exists agent_documents_insert_own on storage.objects;
-- is_active: a switched-off user keeps a session for a while, and gets nothing
create policy agent_documents_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'agent-documents'
    and (storage.foldername(name))[1] = (public.current_organization_id())::text
    and (storage.foldername(name))[2] <> 'exports'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active)
  );
drop policy if exists agent_documents_select_own on storage.objects;
create policy agent_documents_select_own on storage.objects for select to authenticated
  using (
    bucket_id = 'agent-documents'
    and owner_id = (select auth.uid())::text
    and (storage.foldername(name))[1] = (public.current_organization_id())::text
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active)
  );
