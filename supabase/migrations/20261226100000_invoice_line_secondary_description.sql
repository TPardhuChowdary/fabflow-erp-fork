-- Muted work-category text under an invoice line, a copy kept per document.
-- Quotation lines and challan project entries are jsonb and need no change.
-- Apply BEFORE the frontend that reads the column. Additive; existing rows stay null.
alter table public.invoice_items
  add column if not exists secondary_description text;

-- live definition plus the new column
CREATE OR REPLACE FUNCTION "public"."replace_invoice_items"("p_invoice_id" "uuid", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare it jsonb;
begin
  delete from public.invoice_items where invoice_id = p_invoice_id;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    insert into public.invoice_items
      (invoice_id, description, hsn, quantity, price, project_id, master_po_item_id,
       secondary_description, created_at)
    values (
      p_invoice_id,
      it->>'description',
      it->>'hsn',
      (it->>'quantity')::numeric,
      (it->>'price')::numeric,
      nullif(it->>'project_id', '')::uuid,
      nullif(it->>'master_po_item_id', '')::uuid,
      nullif(it->>'secondary_description', ''),
      clock_timestamp()  -- keeps line order (now() is identical inside one tx)
    );
  end loop;
end $$;

-- Delivery challan to invoice: keep each line's secondary description.
-- The live definition with that one column added.
CREATE OR REPLACE FUNCTION public.convert_dc_to_invoice(p_dc_ids uuid[], p_quantities numeric[], p_line_items jsonb, p_cgst_rate numeric DEFAULT 9, p_sgst_rate numeric DEFAULT 9, p_igst_rate numeric DEFAULT 0, p_invoice_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date, p_payment_terms text DEFAULT '30 days'::text, p_invoice_type text DEFAULT 'tax'::text, p_terms_and_conditions text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_organization_id();
  v_invoice_id uuid;
  v_inv_no text;
  v_attempt int;
  v_subtotal numeric := 0;
  v_cgst_amt numeric;
  v_sgst_amt numeric;
  v_igst_amt numeric;
  v_total numeric;
  v_terms text;
  v_days int;
  v_due_date date;
  v_customer_id uuid;
  v_project_id uuid;
  v_dc_org uuid;
  v_dc_customer uuid;
  v_dc_project uuid;
  v_dc_id uuid;
  v_dc_reference_dc_id uuid;
  v_buyer_gstin text;
  v_buyer_address text;
  v_buyer_state_name text;
  v_buyer_state_code text;
  v_selected_email text;
  v_item jsonb;
  i int;
  v_reference_quotation_id uuid;
  v_distinct_quotations int;
  v_constraint text;
begin
  if p_dc_ids is null or array_length(p_dc_ids,1) is null or array_length(p_dc_ids,1) = 0 then
    raise exception 'invalid_input: at least one delivery challan is required';
  end if;
  if p_quantities is null or array_length(p_quantities,1) <> array_length(p_dc_ids,1) then
    raise exception 'invalid_input: quantities array must match dc_ids array length';
  end if;
  if p_line_items is null or jsonb_array_length(p_line_items) = 0 then
    raise exception 'invalid_input: at least one line item is required';
  end if;
  if array_length(p_dc_ids,1) <> (select count(distinct x) from unnest(p_dc_ids) as x) then
    raise exception 'invalid_input: duplicate delivery challan selected';
  end if;

  if not (has_permission('delivery_challans','view') and has_permission('invoices','create')) then
    raise exception 'permission_denied: missing delivery_challans.view or invoices.create';
  end if;

  -- Validate every DC: exists, belongs to this org, positive quantity,
  -- and all DCs share the same customer (an invoice has one customer_id).
  for i in 1..array_length(p_dc_ids,1) loop
    v_dc_id := p_dc_ids[i];
    if p_quantities[i] is null or p_quantities[i] <= 0 then
      raise exception 'invalid_quantity: quantity for delivery challan % must be a positive number', v_dc_id;
    end if;

    select organization_id, customer_id, project_id
      into v_dc_org, v_dc_customer, v_dc_project
      from public.delivery_challans where id = v_dc_id;

    if v_dc_org is null or v_dc_org <> v_org then
      raise exception 'not_found: delivery challan % not found', v_dc_id;
    end if;

    if v_customer_id is null then
      v_customer_id := v_dc_customer;
      v_project_id := v_dc_project;
    elsif v_dc_customer is distinct from v_customer_id then
      raise exception 'invalid_input: all selected delivery challans must belong to the same customer';
    end if;
  end loop;

  select gstin, address, state_name, state_code, coalesce(primary_email, email)
    into v_buyer_gstin, v_buyer_address, v_buyer_state_name, v_buyer_state_code, v_selected_email
    from public.customers where id = v_customer_id;

  select coalesce(sum(((item->>'qty')::numeric) * ((item->>'rate')::numeric)), 0)
    into v_subtotal
    from jsonb_array_elements(p_line_items) as item;

  v_cgst_amt := round(v_subtotal * coalesce(p_cgst_rate,0) / 100);
  v_sgst_amt := round(v_subtotal * coalesce(p_sgst_rate,0) / 100);
  v_igst_amt := round(v_subtotal * coalesce(p_igst_rate,0) / 100);
  v_total := v_subtotal + v_cgst_amt + v_sgst_amt + v_igst_amt;

  v_terms := p_terms_and_conditions;
  if v_terms is null then
    select setting_value->>'companyTerms' into v_terms
      from public.company_settings
      where organization_id = v_org and setting_key = 'company_profile';
  end if;

  v_days := coalesce((regexp_match(p_payment_terms, '\d+'))[1]::int, 30);
  v_due_date := p_invoice_date + v_days;

  -- Legacy single-DC compatibility: populate invoices.dc_id only when
  -- exactly one DC was selected. For multi-DC invoices it stays NULL —
  -- invoice_delivery_challans is authoritative there (see chat).
  if array_length(p_dc_ids,1) = 1 then
    v_dc_reference_dc_id := p_dc_ids[1];
  else
    v_dc_reference_dc_id := null;
  end if;

  for v_attempt in 1..3 loop
    -- Centralized, atomic numbering (document_counters + the org's
    -- configured prefix/year/width). Called OUTSIDE the exception block
    -- below on purpose: if the insert hits a unique_violation (a manually
    -- typed number sitting ahead of the counter), only the insert's own
    -- subtransaction rolls back, so the counter increment survives and the
    -- next attempt gets the next number instead of the same one again.
    select a.formatted_number into v_inv_no from public.allocate_document_number('INV') a;

    begin
      insert into public.invoices (
        organization_id, inv_no, customer_id, project_id, dc_id, subtotal,
        cgst_rate, sgst_rate, igst_rate, cgst_amt, sgst_amt, igst_amt, total_amount,
        invoice_date, due_date, payment_terms, status, paid_amount, invoice_type,
        buyer_gstin, buyer_address, buyer_state_name, buyer_state_code, selected_email,
        terms_and_conditions
      ) values (
        v_org, v_inv_no, v_customer_id, v_project_id, v_dc_reference_dc_id, v_subtotal,
        p_cgst_rate, p_sgst_rate, p_igst_rate, v_cgst_amt, v_sgst_amt, v_igst_amt, v_total,
        p_invoice_date, v_due_date, p_payment_terms, 'Unpaid', 0, p_invoice_type,
        v_buyer_gstin, v_buyer_address, v_buyer_state_name, v_buyer_state_code, v_selected_email,
        v_terms
      )
      returning id into v_invoice_id;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'uq_invoices_org_invno' then
        raise;
      end if;
      if v_attempt = 3 then
        raise exception 'duplicate_conversion: could not allocate a unique invoice number after 3 attempts';
      end if;
    end;
  end loop;

  for v_item in select * from jsonb_array_elements(p_line_items) loop
    insert into public.invoice_items (invoice_id, description, hsn, quantity, price, organization_id, project_id, secondary_description)
    values (
      v_invoice_id,
      v_item->>'desc',
      v_item->>'hsn',
      (v_item->>'qty')::numeric,
      (v_item->>'rate')::numeric,
      v_org,
      v_project_id,
      nullif(v_item->>'secondaryDesc', '')
    );
  end loop;

  -- Reference-only PO copy: only when every selected DC traces back to
  -- exactly the same single quotation (unambiguous). Multiple/mixed
  -- quotations across the selected DCs is deliberately left alone here
  -- — no PO is guessed or merged. This never writes quotation_invoices;
  -- see the migration header note and the mutual-exclusion rule.
  -- min()/max() have no built-in implementation for uuid (confirmed live
  -- — this exact query previously raised "function min(uuid) does not
  -- exist" when tested against a real DC-from-a-quotation row). Since
  -- count(distinct quotation_id) already guarantees at most one distinct
  -- value when it equals 1, any arbitrary row's value is the right one —
  -- (array_agg(quotation_id))[1] picks one without needing an ordering
  -- operator uuid doesn't have.
  select count(distinct quotation_id), (array_agg(quotation_id))[1]
    into v_distinct_quotations, v_reference_quotation_id
    from public.delivery_challan_quotations
    where delivery_challan_id = any(p_dc_ids);

  if v_distinct_quotations = 1 then
    perform public._copy_quotation_po_to_invoice(v_reference_quotation_id, v_invoice_id, v_org);
  end if;

  -- Lineage insert(s) — one per selected DC. The Phase 1 trigger
  -- (check_dc_remaining) is the sole authority for each; any rejection
  -- rolls back the entire transaction, including the invoice and all
  -- invoice_items rows inserted above, and any invoice_delivery_challans
  -- rows already inserted earlier in this same loop.
  for i in 1..array_length(p_dc_ids,1) loop
    insert into public.invoice_delivery_challans (invoice_id, delivery_challan_id, quantity, organization_id)
    values (v_invoice_id, p_dc_ids[i], p_quantities[i], v_org);
  end loop;

  return v_invoice_id;
end;
$function$;
