-- invoices.cgst_rate / sgst_rate defaulted to 9 when an insert omitted them: a GST rate baked into the
-- schema. Quotations and company POs already default every rate to 0 (no tax unless stated); invoices now
-- match. Only affects an INSERT that omits the rates: every current writer (the invoice form, quotation and
-- Duplicate drafts, create_invoice, convert_dc_to_invoice, convert_quotation_to_invoice) sends them
-- explicitly, and existing rows are untouched. igst_rate already defaults to 0.

alter table public.invoices
  alter column cgst_rate set default 0,
  alter column sgst_rate set default 0;
