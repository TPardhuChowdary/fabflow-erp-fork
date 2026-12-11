-- =====================================================================
-- DRAFT — NOT APPLIED. Requires explicit approval before running against
-- the live project.
-- =====================================================================
--
-- Business dates default to the UTC calendar day. FabFlow is run in India
-- (Asia/Kolkata, UTC+05:30), so between 00:00 and 05:30 IST the database's
-- "today" is still YESTERDAY: an invoice raised at 02:00 IST on 11 Dec and
-- left on its default date would be dated 10 Dec.
--
-- This changes ONLY where a calendar date is filled in when the caller did
-- not supply one:
--
--   convert_quotation_to_invoice   p_invoice_date   DEFAULT CURRENT_DATE
--   convert_dc_to_invoice          p_invoice_date   DEFAULT CURRENT_DATE
--   convert_quotation_to_dc        p_dispatch_date  DEFAULT CURRENT_DATE
--   receive_company_po_item        fallback received date   current_date
--   employee_rewards.awarded_at    column default   CURRENT_DATE
--   machine_service_usage.usage_date  column default CURRENT_DATE
--
-- each now = (now() AT TIME ZONE 'Asia/Kolkata')::date, which does not depend
-- on the session time zone.
--
-- NOT touched: any existing row (no UPDATE anywhere); every timestamptz
-- column / now() used as an instant (created_at, updated_at, audit and
-- activity timestamps, settled_at, receivedAt epochs); function bodies other
-- than the date expression; ownership, SECURITY DEFINER, search_path and
-- grants (CREATE OR REPLACE keeps them). Idempotent: a second run finds
-- nothing left to change.
--
-- The functions are rewritten from their LIVE definition (pg_get_functiondef)
-- rather than from a pasted copy, so nothing else in them can drift. The
-- migration fails, and rolls back, if a function is missing or a
-- CURRENT_DATE is left behind.
--
-- Rollback: rollback_ist_business_date_defaults.sql
-- =====================================================================

begin;

do $mig$
declare
  r record;
  v_def text;
  v_new text;
  v_found int := 0;
  v_ist constant text := $e$((now() at time zone 'Asia/Kolkata')::date)$e$;
begin
  for r in
    select p.oid
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('convert_quotation_to_invoice', 'convert_dc_to_invoice',
                        'convert_quotation_to_dc', 'receive_company_po_item')
  loop
    v_found := v_found + 1;
    v_def := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_def, '\mcurrent_date\M', v_ist, 'gi');
    if v_new <> v_def then
      execute v_new;
    end if;
  end loop;

  if v_found < 4 then
    raise exception 'expected 4 functions, found %', v_found;
  end if;
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('convert_quotation_to_invoice', 'convert_dc_to_invoice',
                        'convert_quotation_to_dc', 'receive_company_po_item')
      and pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  ) then
    raise exception 'a CURRENT_DATE is still present';
  end if;
end
$mig$;

-- Future inserts only; existing rows are not changed.
alter table public.employee_rewards
  alter column awarded_at set default ((now() at time zone 'Asia/Kolkata')::date);
alter table public.machine_service_usage
  alter column usage_date set default ((now() at time zone 'Asia/Kolkata')::date);

commit;
