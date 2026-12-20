// Phase 27 Batch 5 — Payments write persistence layer.
//
// Only create exists - confirmed via repo-wide grep, `updatePayment`/
// `deletePayment` do not exist anywhere in store.ts or any page (no UI,
// no store action). Nothing invented here beyond what the app already
// does.
//
// The database owns the payment state: on payments INSERT/UPDATE/DELETE the
// trg_payment_status trigger recomputes invoices.paid_amount (SUM of the
// payments) and invoices.status from the amounts (migration 20261216100000),
// and trg_overpayment (BEFORE INSERT/UPDATE) raises a Postgres exception - not
// RLS - if a payment would exceed the invoice total. This file therefore only
// inserts the payment and re-fetches the invoice so the caller gets the
// trigger-computed paid_amount and status in one authoritative row.
//
// The client-side overpayment pre-check in Payments.tsx (fast UX
// feedback) is preserved as-is; this layer additionally surfaces
// trg_overpayment's Postgres exception as a normal WriteResult error for
// the case a pre-check races a concurrent tab/session.

import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import type { Invoice, Payment } from "@/types";
import {
  INVOICE_COLUMNS,
  INVOICE_ITEM_COLUMNS,
  PAYMENT_COLUMNS,
  transformInvoiceRow,
  transformPaymentRow,
} from "./hydration";
import type { InvoiceRow, PaymentRow } from "./hydration";

export type WriteStatus = "success" | "denied" | "error" | "unauthenticated";

export interface WriteResult<T> {
  status: WriteStatus;
  data?: T;
  error?: string;
}

export type PaymentWritable = Omit<Payment, "id" | "createdAt">;

function toPaymentFields(v: PaymentWritable) {
  return {
    invoice_id: v.invoiceId,
    amount: v.amount,
    payment_date: v.paymentDate || null,
    mode: v.mode,
    reference_no: v.referenceNo || null,
    notes: v.notes || null,
    files: v.files ?? [],
  };
}

async function requireSession() {
  if (!isSupabaseConfigured) {
    return {
      ok: false as const,
      result: { status: "error" as const, error: "Supabase is not configured" },
    };
  }
  const client = getSupabase();
  const { data, error } = await client.auth.getSession();
  if (error) {
    return {
      ok: false as const,
      result: { status: "error" as const, error: error.message },
    };
  }
  if (!data.session) {
    return {
      ok: false as const,
      result: { status: "unauthenticated" as const },
    };
  }
  return { ok: true as const, client };
}

export interface CreatePaymentResult {
  payment: Payment;
  invoice: Invoice;
}

export async function createPaymentRemote(
  p: PaymentWritable,
): Promise<WriteResult<CreatePaymentResult>> {
  const gate = await requireSession();
  if (!gate.ok) return gate.result;

  const { data: paymentData, error: paymentError } = await gate.client
    .from("payments")
    .insert(toPaymentFields(p))
    .select(PAYMENT_COLUMNS)
    .single();

  if (paymentError) {
    // trg_overpayment raises a plain Postgres exception (not RLS) when
    // this payment would exceed the invoice's remaining balance -
    // surfaced here exactly like every other thrown-error case already
    // handled elsewhere in this migration (e.g. inventory_usages' stock
    // check).
    return { status: "error", error: paymentError.message };
  }

  const payment = transformPaymentRow(paymentData as unknown as PaymentRow);

  const { data: invoiceData, error: invoiceError } = await gate.client
    .from("invoices")
    .select(`${INVOICE_COLUMNS}, invoice_items(${INVOICE_ITEM_COLUMNS})`)
    .eq("id", p.invoiceId)
    .single();
  if (invoiceError) return { status: "error", error: invoiceError.message };

  return {
    status: "success",
    data: {
      payment,
      invoice: transformInvoiceRow(invoiceData as unknown as InvoiceRow),
    },
  };
}
