-- Place of supply for GST: the state where the supply is made, when it is not the buyer's billing state.
-- Used only to SUGGEST CGST+SGST vs IGST on a new invoice (lib/taxRegime.ts); blank = use the buyer's state.
-- Additive and nullable. The previous frontend neither reads nor writes it, and existing rows stay NULL,
-- so no invoice, total or document changes. Order: apply BEFORE the new frontend (which selects the column).

alter table public.invoices
  add column if not exists place_of_supply_state_code text;

alter table public.invoices
  drop constraint if exists invoices_place_of_supply_state_code_chk;
alter table public.invoices
  add constraint invoices_place_of_supply_state_code_chk
  check (place_of_supply_state_code is null or place_of_supply_state_code ~ '^[0-9]{2}$');

comment on column public.invoices.place_of_supply_state_code is
  'Two-digit GST state code of the place of supply; NULL = the buyer''s state. Drives the CGST+SGST vs IGST suggestion only.';
