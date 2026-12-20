-- Invoice payment status is DERIVED from the payments table and the invoice total (step 1 of 2).
--
-- Before: only a payment INSERT/UPDATE recomputed invoices.status (update_invoice_status); a payment
-- DELETE or an invoice total change left the stored status behind, and invoices.paid_amount was written
-- by the browser in a separate request after the payment insert (not atomic). A manual "Update Status"
-- dropdown wrote status alone. The overpayment guard covered INSERT only and trusted the caller's
-- organisation. Result: a stored status that can disagree with the money (INV-2026-001).
--
-- After (this migration):
--   * public.invoice_payment_status(total, paid)   one pure rule, 2-decimal rounding:
--         paid <= 0                   -> 'Unpaid'          (a zero-value invoice with no payment stays 'Unpaid';
--                                                           it is never "open" because nothing is outstanding)
--         paid >= total               -> 'Paid'
--         otherwise                   -> 'PartiallyPaid'
--     'Overdue' is NOT a payment status: it is computed (open balance AND past due date), never stored.
--   * public.recompute_invoice_payment(invoice)    sets paid_amount = SUM(payments) and status = rule(total, paid),
--                                                  under the invoice row lock; writes only if something changed.
--   * payments INSERT / UPDATE / DELETE and invoices.total_amount changes call it (so editing the lines of an
--     invoice that already has payments keeps the status right).
--   * the overpayment guard now also covers UPDATE, ignores the payment being replaced, compares at 2 decimals
--     and rejects a payment whose organisation differs from its invoice's.
--
-- Compatible with the frontend that is deployed today (d2f2a20): its extra "recompute paid_amount" write
-- equals what the trigger already stored, and its manual status dropdown still works until step 2
-- (20261216110000_invoice_payment_status_write_guard.sql), which must be applied only AFTER the new frontend
-- is live. No existing invoice or payment row is touched by this migration.
--
-- recompute_invoice_payment() is an internal helper: it is not executable by API roles; the trigger
-- functions (SECURITY DEFINER, pinned search_path, as before) call it so a user with payments.create but
-- without invoices.edit still gets the invoice updated.

create or replace function public.invoice_payment_status(p_total numeric, p_paid numeric)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case
    when coalesce(round(p_paid, 2), 0) <= 0 then 'Unpaid'
    when round(p_paid, 2) >= round(coalesce(p_total, 0), 2) then 'Paid'
    else 'PartiallyPaid'
  end;
$$;

create or replace function public.recompute_invoice_payment(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_total  numeric;
  v_paid   numeric;
  v_status text;
begin
  -- serialise with every other writer of this invoice's payments (the overpayment guard takes the same lock)
  select coalesce(total_amount, 0) into v_total from public.invoices where id = p_invoice_id for update;
  if not found then
    return;
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.payments where invoice_id = p_invoice_id;
  v_status := public.invoice_payment_status(v_total, v_paid);

  -- marks this transaction's write as the sanctioned one (read by the step-2 guard); transaction-local
  perform set_config('fabflow.payment_recompute', 'on', true);
  update public.invoices
     set paid_amount = v_paid, status = v_status
   where id = p_invoice_id
     and (paid_amount is distinct from v_paid or status is distinct from v_status);
  perform set_config('fabflow.payment_recompute', 'off', true);
end;
$$;

-- payments -> invoice (replaces the INSERT/UPDATE-only body; same function and trigger names)
create or replace function public.update_invoice_status()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.recompute_invoice_payment(old.invoice_id);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id) then
    perform public.recompute_invoice_payment(new.invoice_id);
  end if;
  return null; -- AFTER trigger: the return value is ignored
end;
$$;

drop trigger if exists trg_payment_status on public.payments;
create trigger trg_payment_status
  after insert or update or delete on public.payments
  for each row execute function public.update_invoice_status();

-- invoice total changed (line edit, tax-rate edit) -> re-derive status
create or replace function public.invoice_total_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.recompute_invoice_payment(new.id);
  return null;
end;
$$;

drop trigger if exists trg_invoice_payment_recompute on public.invoices;
create trigger trg_invoice_payment_recompute
  after update of total_amount on public.invoices
  for each row
  when (old.total_amount is distinct from new.total_amount)
  execute function public.invoice_total_changed();

-- overpayment guard: INSERT and UPDATE, 2-decimal comparison, same-organisation check
create or replace function public.prevent_overpayment()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_total  numeric;
  v_org    uuid;
  v_others numeric;
begin
  select coalesce(total_amount, 0), organization_id into v_total, v_org
    from public.invoices where id = new.invoice_id for update;
  if not found then
    raise exception 'Invoice not found';
  end if;
  if v_org is distinct from new.organization_id then
    raise exception 'A payment must belong to the same organisation as its invoice';
  end if;
  select coalesce(sum(amount), 0) into v_others
    from public.payments
   where invoice_id = new.invoice_id and (tg_op = 'INSERT' or id <> new.id);
  if round(v_others + new.amount, 2) > round(v_total, 2) then
    raise exception 'Overpayment not allowed';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_overpayment on public.payments;
create trigger trg_overpayment
  before insert or update of amount, invoice_id on public.payments
  for each row execute function public.prevent_overpayment();

revoke all on function public.recompute_invoice_payment(uuid) from public, anon, authenticated;
revoke all on function public.invoice_total_changed() from public, anon, authenticated;
grant execute on function public.invoice_payment_status(numeric, numeric) to anon, authenticated, service_role;
