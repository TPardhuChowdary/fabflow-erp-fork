-- Invoice payment status is DERIVED (step 2 of 2): API clients can no longer write it.
--
-- APPLY ONLY AFTER the new frontend (without the manual "Update Status" dropdown and without the
-- browser-side paid_amount write) is live. With the frontend deployed before this migration, the dropdown
-- would appear to work and then silently revert.
--
-- Rule enforced for the API roles (anon / authenticated, i.e. everything that arrives through PostgREST,
-- including a stale browser tab or an older frontend):
--   * INSERT  -> paid_amount = 0 and status = 'Unpaid' (a new invoice has no payments; every creation path
--                already sends exactly that)
--   * UPDATE  -> status and paid_amount keep their current stored values; whatever the client sent for them
--                is ignored. (This also closes the stale-tab overwrite: an edit made from a tab loaded before a
--                payment used to write the old status/paid_amount back over the payment's result.)
-- The only way these two columns change is public.recompute_invoice_payment() (step 1), whose write carries
-- the transaction-local marker fabflow.payment_recompute.
--
-- NOT restricted: the table owner, service_role, migrations and backups/restores (their session role is not
-- anon/authenticated), so a dump restore or an administrative reconciliation is never distorted.
-- Rows are not touched by this migration; an invoice whose stored status is already stale stays as it is
-- until a payment/total change or an explicit, separately approved reconcile
-- (select public.recompute_invoice_payment('<invoice id>')).

create or replace function public.invoices_payment_state_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') then
    return new;
  end if;
  if coalesce(current_setting('fabflow.payment_recompute', true), 'off') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.paid_amount := 0;
    new.status := 'Unpaid';
  else
    new.paid_amount := old.paid_amount;
    new.status := old.status;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_invoices_payment_state_guard on public.invoices;
create trigger trg_invoices_payment_state_guard
  before insert or update on public.invoices
  for each row execute function public.invoices_payment_state_guard();

revoke all on function public.invoices_payment_state_guard() from public, anon, authenticated;
