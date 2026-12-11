-- =====================================================================
-- DRAFT — NOT APPLIED. Requires explicit approval before running against
-- the live project. Independent of 20261210100000 — approve either alone.
-- =====================================================================
--
-- The year in a generated document number (INV-2026-193, QT-2026-004,
-- PROJ-2026-012, FLT-2026-003, EMP-2026-007) is taken from now() in the
-- database's UTC session. In India (UTC+05:30) that makes the first 5½ hours
-- of 1 January still carry the OLD year: a number allocated at 02:00 IST on
-- 1 Jan 2027 would read INV-2026-… . The next occurrence is 1 Jan 2027.
--
-- The year segment now comes from the Asia/Kolkata calendar year:
--     extract(year from now())  ->  extract(year from (now() at time zone 'Asia/Kolkata'))
--
-- Counters are NOT year-keyed (the sequence simply continues), so nothing
-- about numbering, uniqueness or the next number changes; only the 4-digit
-- label at the 1 Jan boundary. Existing numbers and rows are not touched.
--
--   allocate_document_number   (used when the numbering setting includes the year)
--   generate_project_number / generate_quotation_number /
--   generate_float_number / generate_employee_code
--
-- Rewritten from the LIVE definition (pg_get_functiondef); ownership,
-- SECURITY DEFINER, search_path and grants are kept. Fails and rolls back if a
-- function is missing or a UTC year expression is left behind. Idempotent.
--
-- Rollback: rollback_ist_document_number_year.sql
-- =====================================================================

begin;

do $mig$
declare
  r record;
  v_def text;
  v_new text;
  v_found int := 0;
  v_pat constant text := 'extract\(\s*year\s+from\s+now\(\)\s*\)';
  v_ist constant text := $e$extract(year from (now() at time zone 'Asia/Kolkata'))$e$;
begin
  for r in
    select p.oid
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('allocate_document_number', 'generate_project_number',
                        'generate_quotation_number', 'generate_float_number',
                        'generate_employee_code')
  loop
    v_found := v_found + 1;
    v_def := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_def, v_pat, v_ist, 'gi');
    if v_new <> v_def then
      execute v_new;
    end if;
  end loop;

  if v_found < 5 then
    raise exception 'expected 5 functions, found %', v_found;
  end if;
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('allocate_document_number', 'generate_project_number',
                        'generate_quotation_number', 'generate_float_number',
                        'generate_employee_code')
      and pg_get_functiondef(p.oid) ~* v_pat
  ) then
    raise exception 'a UTC year expression is still present';
  end if;
end
$mig$;

commit;
