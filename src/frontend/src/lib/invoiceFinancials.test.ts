// Run: npx tsx src/lib/invoiceFinancials.test.ts
import type { Invoice } from "../types";
import {
  type Money,
  UNALLOCATED,
  allocateInvoice,
  invoiceMetrics,
  invoiceTotals,
  isTaxInvoice,
  projectFinancials,
  projectShare,
  sumMoney,
} from "./invoiceFinancials";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};
const lines = (...l: [string | undefined, number][]) =>
  l.map(([projectId, amount]) => ({ projectId, amount })) as never;
// A realistic invoice: subtotal = sum of lines, total given (so GST = total - subtotal).
const inv = (id: string, totalAmount: number, o: Partial<Invoice> = {}) => {
  const li = (o.lineItems ?? []) as { amount: number }[];
  return {
    id,
    totalAmount,
    invoiceType: "tax",
    lineItems: [],
    subtotal: li.reduce((a, l) => a + l.amount, 0),
    paidAmount: 0,
    ...o,
  } as Invoice;
};
const P = (r: number) => Math.round(r * 100); // paise
const gross = (m: Map<string, Money>) =>
  Object.fromEntries([...m].map(([k, v]) => [k, v.gross]));
const field = (m: Map<string, Money>, f: keyof Money) =>
  Object.fromEntries([...m].map(([k, v]) => [k, v[f]]));
const sum = (m: Map<string, Money>, f: keyof Money) =>
  [...m.values()].reduce((a, v) => a + P(v[f]), 0);

// ---- the five metrics of a whole invoice, straight from stored values
const real = inv("r", 70800, {
  subtotal: 60000,
  cgstAmt: 5400,
  sgstAmt: 5400,
  igstAmt: 0,
  paidAmount: 20000,
});
eq(
  "whole invoice: taxable / gst / gross / paid / outstanding",
  invoiceMetrics(real),
  {
    taxable: 60000,
    gst: 10800,
    gross: 70800,
    paid: 20000,
    outstanding: 50800,
  },
);
eq(
  "gst = gross - taxable equals the stored CGST+SGST+IGST on a consistent invoice",
  invoiceMetrics(real).gst,
  (real.cgstAmt ?? 0) + (real.sgstAmt ?? 0) + (real.igstAmt ?? 0),
);
eq(
  "IGST invoice: same separation",
  invoiceMetrics(inv("i", 11800, { subtotal: 10000, igstAmt: 1800 })).gst,
  1800,
);
eq(
  "legacy row with no subtotal falls back to the line total",
  invoiceMetrics(inv("l", 1180, { subtotal: 0, lineItems: lines(["A", 1000]) }))
    .taxable,
  1000,
);
eq(
  "no GST at all: gst 0",
  invoiceMetrics(inv("n", 500, { subtotal: 500 })).gst,
  0,
);
eq(
  "an overpaid invoice shows a negative outstanding, not hidden",
  invoiceMetrics(inv("o", 100, { subtotal: 100, paidAmount: 130 })).outstanding,
  -30,
);
eq(
  "tax is tax, proforma is not",
  [
    isTaxInvoice(inv("a", 1)),
    isTaxInvoice(inv("b", 1, { invoiceType: "proforma" })),
    isTaxInvoice({} as Invoice),
  ],
  [true, false, true],
);

// ---- unchanged behaviour: one project gets the whole invoice
eq(
  "header project, lines unassigned -> whole invoice (as before)",
  gross(
    allocateInvoice(
      inv("a", 151926, {
        projectId: "H",
        lineItems: lines([undefined, 128750]),
      }),
    ),
  ),
  { H: 151926 },
);
eq(
  "one project via its lines only -> whole invoice",
  gross(allocateInvoice(inv("a", 94400, { lineItems: lines(["A", 80000]) }))),
  { A: 94400 },
);

// ---- the three approved allocation rules
eq(
  "RULE 1: a line with no project inherits the invoice header project",
  gross(
    allocateInvoice(
      inv("m", 1000, {
        projectId: "H",
        lineItems: lines(["Q", 600], [undefined, 400]),
      }),
    ),
  ),
  { Q: 600, H: 400 },
);
eq(
  "RULE 2: a header project gets nothing from lines explicitly on other projects",
  gross(
    allocateInvoice(
      inv("m", 500, { projectId: "H", lineItems: lines(["Q", 100]) }),
    ),
  ),
  { Q: 500 },
);
const orphan = allocateInvoice(
  inv("m", 1000, { lineItems: lines(["Q", 600], [undefined, 400]) }),
);
eq(
  "RULE 3: lines with neither a line nor a header project stay unallocated",
  gross(orphan),
  { Q: 600, [UNALLOCATED]: 400 },
);
eq(
  "RULE 3: ...and the unallocated part is never credited to any project",
  projectFinancials(
    [inv("m", 1000, { lineItems: lines(["Q", 600], [undefined, 400]) })],
    "Q",
  ).totals.gross,
  600,
);
eq(
  "invoice with no project anywhere is wholly unallocated",
  gross(
    allocateInvoice(inv("m", 6278, { lineItems: lines([undefined, 5320]) })),
  ),
  { [UNALLOCATED]: 6278 },
);
eq(
  "invoice with no lines goes to its header project",
  gross(allocateInvoice(inv("m", 700, { projectId: "H" }))),
  { H: 700 },
);
eq(
  "zero-value lines fall back to the header project",
  gross(
    allocateInvoice(
      inv("m", 700, { projectId: "H", lineItems: lines(["Q", 0]) }),
    ),
  ),
  { H: 700 },
);
eq(
  "a discount line (negative) lowers its project's share, total still exact",
  sum(
    allocateInvoice(
      inv("d", 900, { lineItems: lines(["A", 1000], ["B", -100]) }),
    ),
    "gross",
  ),
  P(900),
);
eq(
  "a project not on the invoice has no share",
  projectShare(inv("m", 1000, { lineItems: lines(["A", 1000]) }), "OTHER"),
  undefined,
);

// ---- REAL production invoices (Nov/Dec 2026) — expected gross shares were cross-checked
// with an independent Python Decimal largest-remainder split of the invoice total.
const i209 = inv("209", 643974, {
  lineItems: lines(
    ["SECURE C (NEW)", 84525],
    ["POWER DISTRUBUTION BOXES", 49400],
    ["SYREN BOXES", 17595],
    ["E-DAIL G.S.M", 149500],
    ["SECURE C", 244720],
  ),
});
const a209 = allocateInvoice(i209);
eq(
  "INV-209 (5 projects): gross shares add up to the invoice exactly",
  sum(a209, "gross"),
  P(643974),
);
eq(
  "INV-209: no project gets the whole invoice",
  [...a209.values()].every((v) => v.gross < 643974),
  true,
);
eq("INV-209: gross shares follow line value", gross(a209), {
  "SECURE C (NEW)": 99739.62,
  "POWER DISTRUBUTION BOXES": 58292.07,
  "SYREN BOXES": 20762.13,
  "E-DAIL G.S.M": 176410.22,
  "SECURE C": 288769.96,
});
eq(
  "INV-209: taxable shares ARE the line values (ex-GST)",
  field(a209, "taxable"),
  {
    "SECURE C (NEW)": 84525,
    "POWER DISTRUBUTION BOXES": 49400,
    "SYREN BOXES": 17595,
    "E-DAIL G.S.M": 149500,
    "SECURE C": 244720,
  },
);
const i212 = inv("212", 17346, {
  lineItems: lines(["6 SIP", 6450], ["15 KWH", 6250], ["SCREEN", 2000]),
});
eq("INV-212 (3 projects): gross shares", gross(allocateInvoice(i212)), {
  "6 SIP": 7611,
  "15 KWH": 7375,
  SCREEN: 2360,
});
eq("INV-212: exact total", sum(allocateInvoice(i212), "gross"), P(17346));

// ---- GST and payments split with the same shares
const gst = inv("g", 11800, { lineItems: lines(["A", 6000], ["B", 4000]) }); // 10000 + 18% GST
const ag = allocateInvoice(gst);
eq("GST split in proportion (A 6000 -> 7080 = 6000 + 1080 GST)", gross(ag), {
  A: 7080,
  B: 4720,
});
eq(
  "taxable and GST shown separately per project",
  [
    ag.get("A")!.taxable,
    ag.get("A")!.gst,
    ag.get("B")!.taxable,
    ag.get("B")!.gst,
  ],
  [6000, 1080, 4000, 720],
);

const partly = allocateInvoice(
  inv("p", 11800, {
    lineItems: lines(["A", 6000], ["B", 4000]),
    paidAmount: 5900,
  }),
);
eq(
  "half-paid invoice: each project has paid half of ITS share",
  field(partly, "paid"),
  { A: 3540, B: 2360 },
);
eq("...and owes the other half", field(partly, "outstanding"), {
  A: 3540,
  B: 2360,
});
const paidUp = allocateInvoice(
  inv("p", 11800, {
    lineItems: lines(["A", 6000], ["B", 4000]),
    paidAmount: 11800,
  }),
);
eq(
  "fully paid invoice: nothing outstanding on any project",
  field(paidUp, "outstanding"),
  { A: 0, B: 0 },
);
const unpaid = allocateInvoice(
  inv("p", 11800, { lineItems: lines(["A", 6000], ["B", 4000]) }),
);
eq(
  "unpaid invoice: outstanding = the project's whole share",
  field(unpaid, "outstanding"),
  { A: 7080, B: 4720 },
);

// ---- rounding: whole paise, never lose or invent one, deterministic
const thirds = allocateInvoice(
  inv("t", 100, { lineItems: lines(["A", 1], ["B", 1], ["C", 1]) }),
);
eq(
  "100 split three ways = 33.34 + 33.33 + 33.33",
  [...thirds.values()].map((v) => v.gross).sort((a, b) => b - a),
  [33.34, 33.33, 33.33],
);
eq("a tie on the spare paisa goes to the lowest project id", gross(thirds), {
  A: 33.34,
  B: 33.33,
  C: 33.33,
});
eq(
  "...whatever order the lines arrive in",
  gross(
    allocateInvoice(
      inv("t", 100, { lineItems: lines(["C", 1], ["B", 1], ["A", 1]) }),
    ),
  ),
  { C: 33.33, B: 33.33, A: 33.34 },
);
const paidThirds = allocateInvoice(
  inv("t", 100, {
    lineItems: lines(["A", 1], ["B", 1], ["C", 1]),
    paidAmount: 10,
  }),
);
eq(
  "payment of 10.00 over three equal shares: 3.34 / 3.33 / 3.33",
  field(paidThirds, "paid"),
  { A: 3.34, B: 3.33, C: 3.33 },
);
eq(
  "...and what remains outstanding adds up",
  sum(paidThirds, "outstanding"),
  P(90),
);
eq(
  "odd paise still add up exactly",
  sum(
    allocateInvoice(
      inv("t", 0.07, { lineItems: lines(["A", 1], ["B", 1], ["C", 1]) }),
    ),
    "gross",
  ),
  7,
);
const crore = inv("c", 100_000_000.07, {
  lineItems: lines(
    ["A", 33_333_333.33],
    ["B", 33_333_333.33],
    ["C", 33_333_333.34],
  ),
  paidAmount: 12_345_678.91,
});
eq(
  "a ₹10-crore invoice splits exactly (no float drift)",
  [
    sum(allocateInvoice(crore), "gross"),
    sum(allocateInvoice(crore), "paid"),
    sum(allocateInvoice(crore), "outstanding"),
  ],
  [P(100_000_000.07), P(12_345_678.91), P(100_000_000.07) - P(12_345_678.91)],
);

// ---- property test: 500 random invoices reconcile exactly, in any line order
let seed = 20261210;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
let reconciled = 0;
let orderFree = 0;
let identity = 0;
for (let n = 0; n < 500; n++) {
  const count = 1 + Math.floor(rnd() * 6);
  const ls = Array.from({ length: count }, () => ({
    projectId: pick<string | undefined>(["P1", "P2", "P3", undefined]),
    amount: Math.round(rnd() * 5_000_000) / 100,
  }));
  const subtotal = Math.round(ls.reduce((a, l) => a + l.amount, 0) * 100) / 100;
  const rate = pick([0, 5, 12, 18, 28]);
  const total = Math.round((subtotal * (100 + rate)) / 100);
  const paid = pick([0, total, Math.round(rnd() * total * 100) / 100]);
  const header = pick<string | undefined>([undefined, "P1", "P9"]);
  const invoice = inv(`r${n}`, total, {
    lineItems: ls as never,
    subtotal,
    projectId: header,
    paidAmount: paid,
  });
  const a = allocateInvoice(invoice);
  const m = invoiceMetrics(invoice);
  if (
    (["taxable", "gst", "gross", "paid", "outstanding"] as const).every(
      (f) => sum(a, f) === P(m[f]),
    )
  )
    reconciled++;
  if (
    [...a.values()].every(
      (v) =>
        P(v.gross) === P(v.taxable) + P(v.gst) &&
        P(v.outstanding) === P(v.gross) - P(v.paid),
    )
  )
    identity++;
  const shuffled = allocateInvoice({
    ...invoice,
    lineItems: [...ls].reverse() as never,
  });
  if (
    JSON.stringify(Object.fromEntries([...a].sort())) ===
    JSON.stringify(Object.fromEntries([...shuffled].sort()))
  )
    orderFree++;
}
eq(
  "500 random invoices: every metric adds up to the invoice to the paisa",
  reconciled,
  500,
);
eq(
  "500 random invoices: gross = taxable + gst and outstanding = gross - paid per project",
  identity,
  500,
);
eq(
  "500 random invoices: reversing the line order changes nothing",
  orderFree,
  500,
);

// ---- project totals: proforma excluded, no double counting, all metrics
const book: Invoice[] = [
  inv("x1", 1000, {
    projectId: "P",
    lineItems: lines([undefined, 1000]),
    paidAmount: 400,
  }),
  inv("x2", 2000, {
    lineItems: lines(["P", 500], ["Q", 1500]),
    paidAmount: 2000,
  }),
  inv("x3", 5000, {
    invoiceType: "proforma",
    projectId: "P",
    lineItems: lines([undefined, 5000]),
  }),
  inv("x4", 300, { projectId: "Q", lineItems: lines([undefined, 300]) }),
];
const p = projectFinancials(book, "P");
const q = projectFinancials(book, "Q");
eq(
  "P gross = all of x1 + its 500/2000 of x2 (proforma ignored)",
  p.totals.gross,
  1500,
);
eq(
  "P paid / outstanding: 400 of x1 + 500 of x2 paid; 600 still due",
  [p.totals.paid, p.totals.outstanding],
  [900, 600],
);
eq("Q gross = 1500/2000 of x2 + x4", q.totals.gross, 1800);
eq(
  "counted invoices for P exclude proforma",
  p.invoices.map((r) => r.invoice.id),
  ["x1", "x2"],
);
eq(
  "projects together = the invoices' own totals, nothing counted twice",
  [
    p.totals.gross + q.totals.gross,
    p.totals.paid + q.totals.paid,
    p.totals.outstanding + q.totals.outstanding,
  ],
  [3300, 2400 + 0, 900],
);
eq(
  "a project with no invoices has zero of everything",
  projectFinancials(book, "NONE").totals,
  { taxable: 0, gst: 0, gross: 0, paid: 0, outstanding: 0 },
);
eq(
  "customer-level totals: whole tax invoices, GST included, proforma excluded",
  invoiceTotals(book),
  sumMoney(book.filter(isTaxInvoice).map(invoiceMetrics)),
);
eq(
  "customer outstanding includes GST",
  invoiceTotals([inv("g", 11800, { subtotal: 10000 })]).outstanding,
  11800,
);
const frozen = JSON.stringify(book);
projectFinancials(book, "P");
eq("inputs are not modified", JSON.stringify(book), frozen);

if (fail) process.exit(1);
console.log("all passed");
