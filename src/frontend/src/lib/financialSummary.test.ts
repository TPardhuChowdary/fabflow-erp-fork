// Run: npx tsx src/lib/financialSummary.test.ts   (any TZ)
// One small book, every expected figure worked out by hand (comments).
import type { Invoice } from "../types";
import {
  isIsoDate,
  listInvoices,
  periodRange,
  summariseInvoices,
} from "./financialSummary";
import { UNALLOCATED, invoiceTotals } from "./invoiceFinancials";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};
const m = (
  taxable: number,
  gst: number,
  gross: number,
  paid: number,
  outstanding: number,
) => ({
  taxable,
  gst,
  gross,
  paid,
  outstanding,
});
const lines = (...l: [string | undefined, number][]) =>
  l.map(([projectId, amount]) => ({ projectId, amount }));
const inv = (id: string, customerId: string, o: Partial<Invoice>) =>
  ({
    id,
    invNo: `INV-${id}`,
    customerId,
    invoiceType: "tax",
    status: "Unpaid",
    paidAmount: 0,
    lineItems: [],
    invoiceDate: "2026-12-01",
    dueDate: "2027-12-31",
    ...o,
  }) as unknown as Invoice;

const TODAY = "2026-12-16";
const A = inv("A", "C1", {
  subtotal: 10000,
  totalAmount: 11800,
  invoiceDate: "2026-11-05",
  dueDate: "2026-12-01",
  lineItems: lines(["P1", 6000], ["P2", 4000]) as never,
});
const B = inv("B", "C1", {
  subtotal: 20000,
  totalAmount: 23600,
  paidAmount: 23600,
  status: "Paid",
  invoiceDate: "2026-11-20",
  projectId: "P1",
  lineItems: lines([undefined, 20000]) as never,
});
const C = inv("C", "C2", {
  subtotal: 5000,
  totalAmount: 5900,
  paidAmount: 2000,
  status: "PartiallyPaid",
  invoiceDate: "2026-12-10",
  dueDate: "2027-01-10",
  lineItems: lines([undefined, 5000]) as never,
});
const D = inv("D", "C2", {
  subtotal: 10000,
  totalAmount: 11800,
  invoiceType: "proforma",
  invoiceDate: "2026-12-11",
});
const E = inv("E", "C3", {
  subtotal: 1000,
  totalAmount: 1180,
  invoiceDate: "2026-12-16",
  dueDate: "2026-12-16",
  projectId: "P2",
  lineItems: lines([undefined, 1000]) as never,
});
const F = inv("F", "C3", {
  subtotal: 0,
  totalAmount: 0,
  status: "PartiallyPaid",
  invoiceDate: "2026-10-01",
}); // stale stored status, owes nothing
const G = inv("G", "C1", {
  subtotal: 3000,
  totalAmount: 3000,
  status: "Paid",
  invoiceDate: "2026-10-15",
  dueDate: "2026-11-15",
  lineItems: lines([undefined, 3000]) as never,
}); // stale "Paid", nothing received
const BOOK = [A, B, C, D, E, F, G];
const sum = (o = {}) => summariseInvoices(BOOK, { today: TODAY, ...o });

// ---- named periods (inclusive IST ranges; India fiscal year Apr-Mar)
eq("this_month", periodRange("this_month", "2026-12-16"), {
  from: "2026-12-01",
  to: "2026-12-31",
});
eq("last_month", periodRange("last_month", "2026-12-16"), {
  from: "2026-11-01",
  to: "2026-11-30",
});
eq(
  "last_month in January wraps the year",
  periodRange("last_month", "2026-01-05"),
  { from: "2025-12-01", to: "2025-12-31" },
);
eq("February in a leap year", periodRange("this_month", "2028-02-10"), {
  from: "2028-02-01",
  to: "2028-02-29",
});
eq("this_year", periodRange("this_year", "2026-12-16"), {
  from: "2026-01-01",
  to: "2026-12-31",
});
eq("last_year", periodRange("last_year", "2026-12-16"), {
  from: "2025-01-01",
  to: "2025-12-31",
});
eq("this_fy in December", periodRange("this_fy", "2026-12-16"), {
  from: "2026-04-01",
  to: "2027-03-31",
});
eq(
  "this_fy on 31 March still belongs to the old FY",
  periodRange("this_fy", "2026-03-31"),
  { from: "2025-04-01", to: "2026-03-31" },
);
eq(
  "this_fy on 1 April starts the new FY",
  periodRange("this_fy", "2026-04-01"),
  { from: "2026-04-01", to: "2027-03-31" },
);
eq("last_fy", periodRange("last_fy", "2026-12-16"), {
  from: "2025-04-01",
  to: "2026-03-31",
});
eq("all = no bounds", periodRange("all", "2026-12-16"), {});

// ---- date validation (rejects impossible days; accepts leap day only in a leap year)
eq(
  "isIsoDate: real dates",
  [isIsoDate("2028-02-29"), isIsoDate("2026-12-31"), isIsoDate("2026-01-01")],
  [true, true, true],
);
eq(
  "isIsoDate: impossible or malformed",
  [
    isIsoDate("2026-02-30"),
    isIsoDate("2027-02-29"),
    isIsoDate("2026-13-01"),
    isIsoDate("2026-00-10"),
    isIsoDate("26-1-1"),
    isIsoDate("2026-12-16T00:00"),
    isIsoDate(""),
  ],
  [false, false, false, false, false, false, false],
);

// ---- whole organisation: tax invoices only, figures straight from the shared rules
const all = sum();
eq(
  "counts 6 tax invoices; the proforma is shown, not counted",
  [all.invoicesCounted, all.proformaExcluded],
  [6, { count: 1, gross: 11800 }],
);
eq(
  "totals: taxable 39,000 | GST 6,480 | gross 45,480 | received 25,600 | outstanding 19,880",
  all.totals,
  m(39000, 6480, 45480, 25600, 19880),
);
eq(
  "totals equal the shared invoiceTotals (Dashboard / Ledger / Export use it)",
  all.totals,
  invoiceTotals(BOOK),
);
eq(
  "Unpaid = A, E and the stale 'Paid' G (money decides)",
  all.byStatus.Unpaid,
  { ...m(14000, 1980, 15980, 0, 15980), invoices: 3 },
);
eq("PartiallyPaid = C", all.byStatus.PartiallyPaid, {
  ...m(5000, 900, 5900, 2000, 3900),
  invoices: 1,
});
eq("Paid = B", all.byStatus.Paid, {
  ...m(20000, 3600, 23600, 23600, 0),
  invoices: 1,
});
eq(
  "a zero-value invoice owes nothing, whatever its stored status says",
  all.byStatus.NoBalance,
  { ...m(0, 0, 0, 0, 0), invoices: 1 },
);
eq(
  "status buckets add up to the totals",
  [
    all.byStatus.Unpaid,
    all.byStatus.PartiallyPaid,
    all.byStatus.Paid,
    all.byStatus.NoBalance,
  ].reduce((a, s) => a + s.outstanding, 0),
  all.totals.outstanding,
);
eq(
  "overdue today (IST): A (due 1 Dec) and G (due 15 Nov); E is due today so not overdue",
  all.overdue,
  { invoices: 2, outstanding: 14800 },
);

// ---- period / date range (invoice date, inclusive)
eq(
  "November only: A and B",
  sum({ from: "2026-11-01", to: "2026-11-30" }).totals,
  m(30000, 5400, 35400, 23600, 11800),
);
eq(
  "a 'to' date includes invoices dated that day (B on 20 Nov)",
  sum({ to: "2026-11-20" }).invoicesCounted,
  4,
); // A, B, F, G
eq(
  "a 'from' date excludes earlier days",
  sum({ from: "2026-11-21" }).invoicesCounted,
  2,
); // C, E
eq(
  "the proforma follows the same range",
  sum({ from: "2026-12-11", to: "2026-12-11" }).proformaExcluded.count,
  1,
);
eq(
  "an undated invoice is dropped only when a range is asked for",
  [
    summariseInvoices([{ ...A, invoiceDate: "" }], { today: TODAY })
      .invoicesCounted,
    summariseInvoices([{ ...A, invoiceDate: "" }], {
      today: TODAY,
      from: "2026-01-01",
    }).undatedExcluded,
  ],
  [1, 1],
);

// ---- customer-wise (highest outstanding first), others rolled up so rows + others = totals
const byCust = sum({ groupBy: "customer" }).groups!;
eq(
  "customers ranked by outstanding",
  byCust.rows.map((r) => [r.key, r.invoices, r.outstanding]),
  [
    ["C1", 3, 14800],
    ["C2", 1, 3900],
    ["C3", 2, 1180],
  ],
);
eq(
  "C1 taxable/GST breakdown",
  [byCust.rows[0].taxable, byCust.rows[0].gst],
  [33000, 5400],
);
const top2 = sum({ groupBy: "customer", topN: 2 }).groups!;
eq(
  "topN 2 keeps 2 rows and rolls the rest into others",
  [
    top2.rows.length,
    top2.others && [top2.others.invoices, top2.others.outstanding],
    top2.groupCount,
  ],
  [2, [2, 1180], 3],
);
eq(
  "rows + others = totals",
  top2.rows
    .concat(top2.others ? [top2.others] : [])
    .reduce((a, r) => a + Math.round(r.gross * 100), 0),
  4548000,
);
eq(
  "sorted by gross instead",
  sum({ groupBy: "customer", sortBy: "gross" }).groups!.rows.map((r) => r.key),
  ["C1", "C2", "C3"],
);
eq(
  "customer filter",
  sum({ customerId: "C2" }).totals,
  m(5000, 900, 5900, 2000, 3900),
);

// ---- project-wise: allocated shares + the amount no project owns
const byProj = sum({ groupBy: "project" }).groups!;
const P = (k: string) => byProj.rows.find((r) => r.key === k)!;
eq(
  "P1 = 60% of A + all of B",
  [
    P("P1").taxable,
    P("P1").gst,
    P("P1").gross,
    P("P1").paid,
    P("P1").outstanding,
  ],
  [26000, 4680, 30680, 23600, 7080],
);
eq(
  "P2 = 40% of A + E",
  [
    P("P2").taxable,
    P("P2").gst,
    P("P2").gross,
    P("P2").paid,
    P("P2").outstanding,
  ],
  [5000, 900, 5900, 0, 5900],
);
eq(
  "Unallocated = C + F + G (no project owns them)",
  [
    P(UNALLOCATED).taxable,
    P(UNALLOCATED).gross,
    P(UNALLOCATED).paid,
    P(UNALLOCATED).outstanding,
    P(UNALLOCATED).invoices,
  ],
  [8000, 8900, 2000, 6900, 3],
);
eq(
  "projects + Unallocated = the organisation totals, to the paisa",
  byProj.rows.reduce((a, r) => a + Math.round(r.outstanding * 100), 0),
  Math.round(all.totals.outstanding * 100),
);
eq(
  "an invoice touching two projects is counted once in each (A in P1 and P2), never twice in totals",
  [P("P1").invoices, P("P2").invoices, all.invoicesCounted],
  [2, 2, 6],
);
eq(
  "project filter = that project's share",
  sum({ projectId: "P2" }).totals,
  m(5000, 900, 5900, 0, 5900),
);
eq(
  "project filter keeps the invoice-level overdue test",
  sum({ projectId: "P1" }).overdue,
  { invoices: 1, outstanding: 7080 },
); // A's P1 share (6,000 + 1,080 GST)

// ---- monthly
const byMonth = sum({ groupBy: "month" }).groups!;
eq(
  "months in order",
  byMonth.rows.map((r) => [r.key, r.invoices, r.taxable, r.outstanding]),
  [
    ["2026-10", 2, 3000, 3000],
    ["2026-11", 2, 30000, 11800],
    ["2026-12", 2, 6000, 5080],
  ],
);
eq(
  "monthly outstanding adds up to the total",
  byMonth.rows.reduce((a, r) => a + Math.round(r.outstanding * 100), 0),
  1988000,
);

// ---- status grouping has a fixed order
eq(
  "status groups",
  sum({ groupBy: "status" }).groups!.rows.map((r) => [r.key, r.invoices]),
  [
    ["Unpaid", 3],
    ["PartiallyPaid", 1],
    ["Paid", 1],
    ["NoBalance", 1],
  ],
);

// ---- order of the input never changes the answer
const shuffled = [...BOOK].reverse();
eq(
  "same answer for any invoice order",
  JSON.stringify(
    summariseInvoices(shuffled, { today: TODAY, groupBy: "project" }),
  ),
  JSON.stringify(sum({ groupBy: "project" })),
);
const frozen = JSON.stringify(BOOK);
sum({ groupBy: "customer" });
eq("inputs are not modified", JSON.stringify(BOOK), frozen);
eq(
  "empty book is zeros, not an error",
  summariseInvoices([], { today: TODAY }).totals,
  m(0, 0, 0, 0, 0),
);

// ---- invoice lists
const ids = (o: object) =>
  listInvoices(BOOK, { today: TODAY, ...o } as never).rows.map((r) =>
    r.invNo.slice(4),
  );
eq(
  "overdue: most overdue first (G 31 days, A 15 days)",
  ids({ status: "overdue" }),
  ["G", "A"],
);
eq(
  "open = money still owed, most overdue first then largest balance",
  ids({ status: "open" }),
  ["G", "A", "C", "E"],
);
eq("unpaid", ids({ status: "unpaid" }), ["G", "A", "E"]);
eq("partially_paid", ids({ status: "partially_paid" }), ["C"]);
eq("paid (the zero-value invoice is not 'paid')", ids({ status: "paid" }), [
  "B",
]);
const lim = listInvoices(BOOK, { today: TODAY, status: "open", limit: 1 });
eq(
  "limit cuts the rows, not the totals",
  [lim.rows.length, lim.matched, lim.totals.outstanding],
  [1, 4, 19880],
);
const BIG = Array.from({ length: 120 }, (_, k) =>
  inv(`X${k}`, "C1", {
    subtotal: 100,
    totalAmount: 118,
    dueDate: "2026-01-01",
    invoiceDate: "2026-01-01",
  }),
);
eq(
  "a list never returns more than MAX_LIST_ROWS rows, however many are asked for (the Agent cuts replies at 20,000 characters)",
  [
    listInvoices(BIG, { today: TODAY, status: "open", limit: 1000 }).rows
      .length,
    listInvoices(BIG, { today: TODAY, status: "open", limit: 1000 }).matched,
    listInvoices(BIG, { today: TODAY, status: "open", limit: 0 }).rows.length,
  ],
  [50, 120, 1],
);
eq(
  "overdue day counts",
  listInvoices(BOOK, { today: TODAY, status: "overdue" }).rows.map(
    (r) => r.daysOverdue,
  ),
  [31, 15],
);
eq(
  "derived status is shown, not the stored one (G stored Paid)",
  listInvoices(BOOK, { today: TODAY, status: "open" }).rows.find(
    (r) => r.invNo === "INV-G",
  )!.status,
  "Unpaid",
);
eq("list for one customer", ids({ status: "open", customerId: "C1" }), [
  "G",
  "A",
]);
eq(
  "list for one project shows that project's share",
  listInvoices(BOOK, {
    today: TODAY,
    status: "open",
    projectId: "P2",
  }).rows.map((r) => [r.invNo.slice(4), r.outstanding]),
  [
    ["A", 4720],
    ["E", 1180],
  ],
); // A's P2 share, all of E
eq(
  "no matches is an empty list with zero totals",
  [
    listInvoices([], { today: TODAY, status: "overdue" }).matched,
    listInvoices([], { today: TODAY, status: "overdue" }).totals.outstanding,
  ],
  [0, 0],
);

if (fail) process.exit(1);
console.log("all passed");
