import { hasPermission } from "../permissions";
import type { MilestoneKey } from "./timeline";

type User = Parameters<typeof hasPermission>[0];

/** Money is shown only to people who can see invoices. */
export const canViewFinancials = (user: User) =>
  hasPermission(user, "invoices.view");

const NEEDS: [MilestoneKey, Parameters<typeof hasPermission>[1]][] = [
  ["quotation_issued", "quotations.view"],
  ["quotation_accepted", "quotations.view"],
  ["po_received", "purchase_orders.view"],
  ["production_started", "job_cards.view"],
  ["production_completed", "job_cards.view"],
  ["dispatch", "delivery_challans.view"],
  ["invoice_issued", "invoices.view"],
  ["payment_received", "payments.view"],
];

/** Timeline steps this user cannot see (their records never reach the browser). */
export const hiddenMilestones = (user: User): Set<MilestoneKey> =>
  new Set(NEEDS.filter(([, p]) => !hasPermission(user, p)).map(([k]) => k));
