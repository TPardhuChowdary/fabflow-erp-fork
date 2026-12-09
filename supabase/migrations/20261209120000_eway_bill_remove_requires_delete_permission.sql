-- =====================================================================
-- DRAFT — NOT APPLIED. Commercial Documents & Invoicing Enhancement pass;
-- requires explicit approval before running against the live project.
-- =====================================================================
--
-- The E-Way Bill is a jsonb document on invoices.eway_bill_document (no
-- Storage object, so replacing/removing it cannot orphan a file). Until now
-- anyone with invoices.edit could null it out with a plain UPDATE. The UI
-- now offers "Remove E-Way Bill" only to users with invoices.delete; this
-- trigger makes that rule real in the database instead of leaving it as a
-- hidden button.
--
--   attach  (NULL -> doc)      invoices.edit   (unchanged, plain RLS)
--   replace (doc  -> doc)      invoices.edit   (unchanged, plain RLS)
--   remove  (doc  -> NULL)     invoices.delete (new)
--
-- Fires only when eway_bill_document is in the UPDATE's SET list, so the
-- normal invoice save and reminder updates are unaffected. Calls with no
-- authenticated user (auth.uid() is null: service role / maintenance) are
-- not blocked. The invoice row itself is never touched by this change.
--
-- Rollback: drop trigger trg_invoices_eway_remove_guard on public.invoices;
--           drop function public.invoices_eway_remove_guard();
-- =====================================================================

begin;

create or replace function public.invoices_eway_remove_guard()
returns trigger language plpgsql security invoker set search_path = 'public' as $$
begin
  if old.eway_bill_document is not null
     and new.eway_bill_document is null
     and auth.uid() is not null
     and not has_permission('invoices', 'delete') then
    raise exception 'Removing an E-Way Bill requires invoice delete permission'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_invoices_eway_remove_guard on public.invoices;
create trigger trg_invoices_eway_remove_guard
  before update of eway_bill_document on public.invoices
  for each row execute function public.invoices_eway_remove_guard();

commit;
