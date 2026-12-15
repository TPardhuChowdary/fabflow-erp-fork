-- Atomic invoice creation: number allocation, invoice, line items, PO references and quotation
-- lineage in ONE transaction.
--
-- Before: the browser allocated the number (committed immediately), then inserted the invoice, each
-- line, each PO reference and the lineage as separate requests, deleting the invoice again on
-- failure. A rejected save (PO or quotation over-billing, lost connection, validation) therefore
-- burned an invoice number and could leave partial rows behind.
--
-- After: public.create_invoice() does it all in one transaction. If anything is rejected the whole
-- transaction rolls back - including the counter increment - so no partial record is left and no
-- number is consumed. Concurrent creators queue on the counter row and each sees the other's
-- committed result.
--
-- SECURITY INVOKER on purpose: every insert still goes through the caller's RLS policies and the
-- existing triggers (check_po_item_remaining, the hardened check_quotation_remaining,
-- update_invoice_total), exactly like the separate inserts did. The payload is the same row objects
-- the browser sent to PostgREST; rows are inserted with PostgREST's own technique
-- (jsonb_populate_record over the keys supplied), so columns left out keep their defaults.
--
--   p_allocate_number = true   the server allocates the next INV number (allocate_document_number);
--                              a collision with a number created outside the counter (for example by the
--                              AI Agent, or typed by hand) simply takes the next one, up to 25 times.
--   p_allocate_number = false  the supplied inv_no is used as is; a duplicate raises unique_violation.
--
-- convert_quotation_to_invoice() / convert_dc_to_invoice() are untouched and still callable by older
-- frontends.

create or replace function public._insert_json_row(p_table text, p_row jsonb)
returns uuid
language plpgsql
set search_path to 'public'
as $function$
declare
  v_cols text;
  v_id uuid;
begin
  if p_table not in ('invoices', 'invoice_items', 'invoice_purchase_orders') then
    raise exception 'insert into % is not allowed through this function', p_table;
  end if;
  select string_agg(quote_ident(k), ', ') into v_cols from jsonb_object_keys(p_row) as k;
  execute format(
    'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) returning id',
    p_table, v_cols
  ) into v_id using p_row;
  return v_id;
end;
$function$;

create or replace function public.create_invoice(
  p_invoice jsonb,
  p_items jsonb default '[]'::jsonb,
  p_po_refs jsonb default '[]'::jsonb,
  p_allocate_number boolean default false,
  p_quotation_id uuid default null,
  p_quotation_qty numeric default null
) returns uuid
language plpgsql
set search_path to 'public'
as $function$
declare
  v_org uuid := public.current_organization_id();
  v_inv jsonb := p_invoice;
  v_id uuid;
  v_attempt int;
  v_constraint text;
  v_row jsonb;
  v_n int;
  v_base timestamptz := clock_timestamp();
begin
  if v_org is null then
    raise exception 'No organization for current user';
  end if;
  if jsonb_typeof(p_invoice) is distinct from 'object'
     or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_po_refs, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'invalid_input: invoice must be an object; items and PO references must be arrays';
  end if;
  if p_quotation_id is not null then
    if p_quotation_qty is null or p_quotation_qty <= 0 then
      raise exception 'invalid_quantity: quantity must be a positive number';
    end if;
    -- Same gate as convert_quotation_to_invoice().
    if not (has_permission('quotations', 'view') and has_permission('invoices', 'create')) then
      raise exception 'permission_denied: missing quotations.view or invoices.create';
    end if;
  end if;

  for v_attempt in 1..25 loop
    if p_allocate_number then
      -- Called OUTSIDE the exception block: if the insert below hits a unique_violation only that
      -- sub-transaction rolls back, so the counter keeps advancing past the colliding number.
      v_inv := p_invoice || jsonb_build_object(
        'inv_no', (select a.formatted_number from public.allocate_document_number('INV') a)
      );
    end if;
    begin
      v_id := public._insert_json_row('invoices', v_inv);
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if not p_allocate_number or v_constraint is distinct from 'uq_invoices_org_invno' or v_attempt = 25 then
        raise;
      end if;
    end;
  end loop;

  -- Line order is carried by created_at (now() is identical inside one transaction), so step it.
  v_n := 0;
  for v_row in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_n := v_n + 1;
    perform public._insert_json_row('invoice_items', v_row || jsonb_build_object(
      'invoice_id', v_id, 'created_at', v_base + v_n * interval '1 millisecond'));
  end loop;

  v_n := 0;
  for v_row in select value from jsonb_array_elements(coalesce(p_po_refs, '[]'::jsonb)) loop
    v_n := v_n + 1;
    perform public._insert_json_row('invoice_purchase_orders', v_row || jsonb_build_object(
      'invoice_id', v_id, 'created_at', v_base + v_n * interval '1 millisecond'));
  end loop;

  -- The BEFORE INSERT trigger (check_quotation_remaining) is the authority on remaining quantity and
  -- serialises concurrent requests; a rejection rolls back everything above, number included.
  if p_quotation_id is not null then
    insert into public.quotation_invoices (quotation_id, invoice_id, quantity, organization_id)
    values (p_quotation_id, v_id, p_quotation_qty, v_org);
  end if;

  return v_id;
end;
$function$;

revoke all on function public._insert_json_row(text, jsonb) from public, anon;
grant execute on function public._insert_json_row(text, jsonb) to authenticated, service_role;
revoke all on function public.create_invoice(jsonb, jsonb, jsonb, boolean, uuid, numeric) from public, anon;
grant execute on function public.create_invoice(jsonb, jsonb, jsonb, boolean, uuid, numeric) to authenticated, service_role;
