// Payables and expenses, which had no organisation-wide read tool.
import { todayIST } from "@/lib/businessDate";
import { useStore } from "@/store";
import type { AgentQuery } from "./queries";

const round = (n: number) => Math.round(n * 100) / 100;

const getPayablesSummary: AgentQuery<Record<string, never>> = {
  name: "getPayablesSummary",
  description:
    "What the company owes vendors: total outstanding, overdue, and the amount per vendor.",
  permission: "payables.view",
  parameters: { type: "object", properties: {}, required: [] },
  execute: async () => {
    const today = todayIST();
    const open = useStore
      .getState()
      .payables.map((p) => ({
        ...p,
        due: round(p.totalAmount - p.paidAmount),
      }))
      .filter((p) => p.due > 0);
    const byVendor = new Map<
      string,
      { outstanding: number; overdue: number }
    >();
    for (const p of open) {
      const v = byVendor.get(p.vendorName) ?? { outstanding: 0, overdue: 0 };
      v.outstanding = round(v.outstanding + p.due);
      if (p.dueDate && p.dueDate < today) v.overdue = round(v.overdue + p.due);
      byVendor.set(p.vendorName, v);
    }
    const vendors = [...byVendor]
      .map(([vendor, v]) => ({ vendor, ...v }))
      .sort((a, b) => b.outstanding - a.outstanding);
    const total = round(vendors.reduce((s, v) => s + v.outstanding, 0));
    const overdue = round(vendors.reduce((s, v) => s + v.overdue, 0));
    return {
      ok: true,
      message: `Outstanding payables ₹${total} across ${vendors.length} vendor(s), of which ₹${overdue} is overdue.`,
      data: {
        total,
        overdue,
        vendorCount: vendors.length,
        vendors: vendors.slice(0, 20),
      },
    };
  },
};

const getExpenseSummary: AgentQuery<{ from?: string; to?: string }> = {
  name: "getExpenseSummary",
  description:
    "Petty expenses between two dates (default: this month), totalled by type.",
  permission: "petty_expenses.view",
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "YYYY-MM-DD" },
      to: { type: "string", description: "YYYY-MM-DD" },
    },
    required: [],
  },
  execute: async ({ from, to }) => {
    const today = todayIST();
    const start = from || `${today.slice(0, 7)}-01`;
    const end = to || today;
    const rows = useStore
      .getState()
      .pettyExpenses.filter((e) => e.date >= start && e.date <= end);
    const byType = new Map<string, number>();
    for (const e of rows)
      byType.set(
        e.expenseType,
        round((byType.get(e.expenseType) ?? 0) + e.amount),
      );
    const total = round(rows.reduce((s, e) => s + e.amount, 0));
    return {
      ok: true,
      message: `Petty expenses ${start} to ${end}: ₹${total} in ${rows.length} entr${rows.length === 1 ? "y" : "ies"}.`,
      data: { from: start, to: end, total, byType: Object.fromEntries(byType) },
    };
  },
};

export const BUSINESS_QUERIES = { getPayablesSummary, getExpenseSummary };
