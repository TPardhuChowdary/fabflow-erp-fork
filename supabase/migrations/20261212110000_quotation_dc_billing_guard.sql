-- Over-billing guard: make the database the single enforcement point for quotation and
-- delivery-challan quantities on EVERY access path (new frontend, older frontends, direct
-- inserts, convert_* functions).
--
-- Four defects proven in the isolated database with a limited user (invoices.create only):
--   S1  two concurrent invoices each bill 60 of a 100-unit quotation          -> 120/100 committed
--   S2  a user who cannot see delivery challans bills 60 after a challan took 70 -> 130/100 committed
--   S3  UPDATE quotation_invoices SET quotation_id = <already fully billed>      -> 110/100 committed
--   S4  two concurrent invoices each bill 30 of a 40-unit delivery challan        -> 60/40 committed
--
-- Root causes
--   * check_quotation_remaining() and check_dc_remaining() were SECURITY INVOKER. Under RLS the
--     "SELECT ... FOR UPDATE" row lock is filtered out for users who lack quotations.edit /
--     delivery_challans.edit (S1, S4), and the consumption sums only see rows the caller may view,
--     so another module's consumption is invisible (S2).
--   * the triggers fired on UPDATE OF quantity only, so re-pointing a lineage row at another
--     quotation / challan was never validated (S3).
--
-- Fix: run both checks as the function owner (lock and sums are no longer filtered by RLS) and
-- validate UPDATE OF quotation_id / delivery_challan_id too. Bodies are otherwise identical to the
-- live definitions. A quotation / challan from another organisation is reported as "not found"
-- (as before for the caller), so no organisation id or total is disclosed.
--
-- No table, column, policy, permission or data is changed.

create or replace function public.check_quotation_remaining()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_quotation_org uuid;
  v_total numeric;
  v_consumed_dc numeric;
  v_consumed_inv numeric;
  v_row_id uuid;
begin
  perform 1 from public.quotations where id = new.quotation_id for update;

  select organization_id into v_quotation_org
    from public.quotations where id = new.quotation_id;

  -- Unknown quotation, or one that belongs to another organisation.
  if v_quotation_org is null or new.organization_id <> v_quotation_org then
    raise exception 'Quotation % not found', new.quotation_id;
  end if;

  select coalesce(sum((item->>'qty')::numeric), 0) into v_total
    from public.quotations q, jsonb_array_elements(q.line_items) as item
    where q.id = new.quotation_id;

  -- Exclude the row being updated (if any) from its own "already
  -- consumed" tally, so an UPDATE re-validates correctly rather than
  -- double-counting itself.
  v_row_id := new.id;

  select coalesce(sum(quantity), 0) into v_consumed_dc
    from public.delivery_challan_quotations
    where quotation_id = new.quotation_id
      and id is distinct from v_row_id;

  select coalesce(sum(quantity), 0) into v_consumed_inv
    from public.quotation_invoices
    where quotation_id = new.quotation_id
      and id is distinct from v_row_id;

  if v_consumed_dc + v_consumed_inv + new.quantity > v_total then
    raise exception
      'Quotation over-consumption: requested % exceeds remaining % (of total %, already consumed %)',
      new.quantity, (v_total - v_consumed_dc - v_consumed_inv), v_total, (v_consumed_dc + v_consumed_inv);
  end if;

  return new;
end;
$function$;

create or replace function public.check_dc_remaining()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_dc_org uuid;
  v_total numeric;
  v_consumed numeric;
  v_row_id uuid;
begin
  perform 1 from public.delivery_challans where id = new.delivery_challan_id for update;

  select organization_id into v_dc_org
    from public.delivery_challans where id = new.delivery_challan_id;

  -- Unknown challan, or one that belongs to another organisation.
  if v_dc_org is null or new.organization_id <> v_dc_org then
    raise exception 'Delivery Challan % not found', new.delivery_challan_id;
  end if;

  select coalesce(sum((entry->>'dispatchQty')::numeric), 0) into v_total
    from public.delivery_challans d, jsonb_array_elements(d.project_entries) as entry
    where d.id = new.delivery_challan_id;

  v_row_id := new.id;

  select coalesce(sum(quantity), 0) into v_consumed
    from public.invoice_delivery_challans
    where delivery_challan_id = new.delivery_challan_id
      and id is distinct from v_row_id;

  if v_consumed + new.quantity > v_total then
    raise exception
      'Delivery Challan over-invoicing: requested % exceeds remaining % (of total %, already invoiced %)',
      new.quantity, (v_total - v_consumed), v_total, v_consumed;
  end if;

  return new;
end;
$function$;

-- Same triggers, now also validating a re-pointed lineage row.
drop trigger if exists trg_qi_check_remaining on public.quotation_invoices;
create trigger trg_qi_check_remaining
  before insert or update of quantity, quotation_id on public.quotation_invoices
  for each row execute function public.check_quotation_remaining();

drop trigger if exists trg_dcq_check_remaining on public.delivery_challan_quotations;
create trigger trg_dcq_check_remaining
  before insert or update of quantity, quotation_id on public.delivery_challan_quotations
  for each row execute function public.check_quotation_remaining();

drop trigger if exists trg_idc_check_remaining on public.invoice_delivery_challans;
create trigger trg_idc_check_remaining
  before insert or update of quantity, delivery_challan_id on public.invoice_delivery_challans
  for each row execute function public.check_dc_remaining();
