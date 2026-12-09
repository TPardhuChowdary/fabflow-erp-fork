-- =====================================================================
-- DRAFT — NOT APPLIED. Written during the Commercial Documents &
-- Invoicing Enhancement pass; requires explicit approval before running
-- against the live project. The frontend that depends on it is in the
-- working tree (Invoices.tsx, hydration.ts, invoicesApi.ts, print
-- layouts): apply this migration BEFORE running/deploying it.
-- =====================================================================
--
-- Two small, additive changes (no data is rewritten or deleted):
--
--  1. invoices.notes — "Notes / Special Instructions", a free-text field
--     printed in a highlighted box, deliberately separate from
--     terms_and_conditions. (quotations.notes / quotation_revisions.notes
--     already exist; the Quotations form used to overwrite them with a
--     copy of the T&C text — see the frontend change, no data fix here.)
--
--  2. invoice_purchase_orders gets a reference TYPE and an optional custom
--     label, so a row can be a Purchase Order, Order Number, Work Order,
--     Customer Reference or Other, with the customer's exact text kept in
--     po_number. This never touches invoices.inv_no or document_counters
--     (FabFlow's internal numbering). Existing rows become 'Purchase Order'.
--     It also gains master_po_id: a real FK to the Customer PO record
--     (master_pos), so an invoice can reference a Customer PO that has no
--     quotation (Workflow B) without matching on names or numbers.
--
-- Rollback: alter table public.invoices drop column notes;
--           alter table public.invoice_purchase_orders
--             drop column ref_type, drop column ref_label, drop column master_po_id;
-- =====================================================================

begin;

alter table public.invoices
  add column if not exists notes text;

alter table public.invoice_purchase_orders
  add column if not exists ref_type text not null default 'Purchase Order'
    check (ref_type in (
      'Purchase Order', 'Order Number', 'Work Order', 'Customer Reference', 'Other'
    )),
  add column if not exists ref_label text,
  add column if not exists master_po_id uuid
    references public.master_pos(id) on delete set null;

create index if not exists idx_invoice_purchase_orders_master_po
  on public.invoice_purchase_orders (master_po_id)
  where master_po_id is not null;

commit;
