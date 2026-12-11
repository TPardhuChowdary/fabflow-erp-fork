// Run: npx tsx src/lib/financialReconciliation.test.ts
// One book of invoices + payments, read through every module that reports
// money: the shared module, the customer ledger, and the AI agent's real
// queries (run against the real store). They must all tell the same story.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The store persists to localStorage; give it an in-memory one before import.
const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => mem[k] ?? null,
  setItem: (k: string, v: string) => {
    mem[k] = v;
  },
  removeItem: (k: string) => {
    delete mem[k];
  },
  clear: () => {},
  key: () => null,
  length: 0,
};
(globalThis as any).window = (globalThis as any).window ?? globalThis;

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

const run = async () => {
  const { useStore } = await import("../store");
  const q = await import("../agent/queries");
  const { investigateCustomerStatus } = await import(
    "../agent/investigate"
  ).catch(() => ({ investigateCustomerStatus: undefined }));
  const fin = await import("./invoiceFinancials");
  const { buildCustomerLedgerEntries, computeLedger } = await import(
    "./ledger"
  );
  void investigateCustomerStatus;

  const lines = (...l: [string | undefined, number][]) =>
    l.map(([projectId, amount]) => ({ projectId, amount }));
  const mk = (id: string, o: Record<string, unknown>) =>
    ({
      id,
      invNo: `INV-${id}`,
      customerId: "C1",
      invoiceType: "tax",
      status: "Pending",
      dueDate: "2020-01-01",
      invoiceDate: "2026-11-01",
      createdAt: 1,
      paidAmount: 0,
      lineItems: [],
      ...o,
    }) as any;

  // A: two projects, GST 18%, half paid    B: one project, fully paid
  // C: proforma (not a sale)               D: no project anywhere, unpaid
  const A = mk("A", {
    projectId: "P1",
    subtotal: 10000,
    totalAmount: 11800,
    paidAmount: 5900,
    lineItems: lines(["P1", 6000], ["P2", 4000]),
  });
  const B = mk("B", {
    projectId: "P1",
    subtotal: 5000,
    totalAmount: 5900,
    paidAmount: 5900,
    status: "Paid",
    lineItems: lines([undefined, 5000]),
  });
  const C = mk("C", {
    projectId: "P1",
    invoiceType: "proforma",
    subtotal: 8000,
    totalAmount: 9440,
    lineItems: lines([undefined, 8000]),
  });
  const D = mk("D", {
    subtotal: 1000,
    totalAmount: 1180,
    lineItems: lines([undefined, 1000]),
  });
  const payments = [
    {
      id: "pay1",
      invoiceId: "A",
      amount: 5900,
      mode: "Bank",
      createdAt: 2,
      paymentDate: "2026-11-05",
    },
    {
      id: "pay2",
      invoiceId: "B",
      amount: 5900,
      mode: "Bank",
      createdAt: 3,
      paymentDate: "2026-11-06",
    },
  ] as any[];
  const project = (id: string) =>
    ({
      id,
      customerId: "C1",
      projectName: `Project ${id}`,
      assignedEmployeeIds: [],
    }) as any;

  useStore.setState({
    invoices: [A, B, C, D],
    payments,
    customers: [{ id: "C1", name: "Test Customer" } as any],
    projects: [project("P1"), project("P2")],
    quotations: [],
  } as any);
  const ctx = { currentUser: { role: "admin" } } as any;
  const book = [A, B, C, D];

  // ---- the book, by hand: gross 18,880 - received 11,800 = 7,080 owed (A 5,900 + D 1,180)
  const whole = fin.invoiceTotals(book);
  eq(
    "whole book: taxable / gst / gross / paid / outstanding (proforma ignored)",
    whole,
    {
      taxable: 16000,
      gst: 2880,
      gross: 18880,
      paid: 11800,
      outstanding: 7080,
    },
  );

  // ---- ledger agrees with the shared receivable
  const ledger = computeLedger(
    buildCustomerLedgerEntries({
      customerId: "C1",
      quotations: [],
      invoices: book,
      payments,
    }),
    { start: "", end: "" },
  );
  eq(
    "customer ledger outstanding == shared customer receivable (GST included)",
    ledger.outstanding,
    whole.outstanding,
  );

  // ---- projects + unallocated add up to the whole book, for every metric
  const p1 = fin.projectFinancials(book, "P1").totals;
  const p2 = fin.projectFinancials(book, "P2").totals;
  const unalloc = fin.sumMoney(
    book.filter(fin.isTaxInvoice).flatMap((i) => {
      const m = fin.allocateInvoice(i).get(fin.UNALLOCATED);
      return m ? [m] : [];
    }),
  );
  eq(
    "P1 + P2 + unallocated == whole book, all five metrics",
    fin.sumMoney([p1, p2, unalloc]),
    whole,
  );
  eq("unallocated is exactly invoice D (no project anywhere)", unalloc, {
    taxable: 1000,
    gst: 180,
    gross: 1180,
    paid: 0,
    outstanding: 1180,
  });
  eq("P1: A's 60% + all of B", p1, {
    taxable: 11000,
    gst: 1980,
    gross: 12980,
    paid: 9440,
    outstanding: 3540,
  });
  eq("P2: A's 40%", p2, {
    taxable: 4000,
    gst: 720,
    gross: 4720,
    paid: 2360,
    outstanding: 2360,
  });

  // ---- the AI agent's real answers match
  const status1 = (await q.getInvoiceStatus.execute(
    { projectId: "P1" },
    ctx,
  )) as any;
  const status2 = (await q.getInvoiceStatus.execute(
    { projectId: "P2" },
    ctx,
  )) as any;
  eq(
    "agent getInvoiceStatus P1 outstanding == shared (GST incl.)",
    status1.data.totalOutstanding,
    p1.outstanding,
  );
  eq(
    "agent getInvoiceStatus P2 outstanding == shared",
    status2.data.totalOutstanding,
    p2.outstanding,
  );
  eq(
    "agent getInvoiceStatus lists invoices that touch the project (A via a line, B, proforma C)",
    status2.data.invoices.map((i: any) => i.invNo),
    ["INV-A"],
  );
  eq(
    "agent getInvoiceStatus P1 lists A, B and the proforma",
    status1.data.invoices.map((i: any) => i.invNo),
    ["INV-A", "INV-B", "INV-C"],
  );
  eq(
    "agent: a proforma carries no project share",
    status1.data.invoices.find((i: any) => i.invNo === "INV-C").projectShare,
    undefined,
  );

  const profit1 = (await q.getProjectProfitability.execute(
    { projectId: "P1" },
    ctx,
  )) as any;
  eq(
    "agent getProjectProfitability revenue == shared taxable (excl. GST)",
    profit1.data.totalRevenue,
    p1.taxable,
  );
  eq(
    "agent profit % is on revenue excl. GST",
    Math.round(profit1.data.profitPct * 100) / 100,
    100,
  ); // no cost recorded
  const noInv = (await q.getProjectProfitability.execute({ projectId: "P1" }, {
    currentUser: { role: "viewer", permissions: {} },
  } as any)) as any;
  eq("agent without invoices.view sees no revenue", noInv.data.totalRevenue, 0);

  const overview = (await q.getCustomerOverview.execute(
    { customerId: "C1" },
    ctx,
  )) as any;
  eq(
    "agent customer overview receivables == ledger outstanding",
    overview.data.receivables.outstanding,
    ledger.outstanding,
  );
  eq(
    "agent customer overview open invoices: A and D (B paid, C is proforma)",
    overview.data.openInvoices.map((i: any) => i.invNo).sort(),
    ["INV-A", "INV-D"],
  );

  const overdue =
    (await q.findCustomersWithOverdueBalanceAndActiveQuotation.execute(
      {},
      ctx,
    )) as any;
  eq(
    "overdue scan runs without a quotation (no match) and never counts the proforma",
    overdue.data,
    [],
  );
  useStore.setState({
    quotations: [
      {
        id: "Q1",
        customerId: "C1",
        status: "Sent",
        qtNo: "QT-1",
        totalAmount: 1,
        createdAt: 1,
      } as any,
    ],
  } as any);
  const overdue2 =
    (await q.findCustomersWithOverdueBalanceAndActiveQuotation.execute(
      {},
      ctx,
    )) as any;
  eq(
    "overdue balances are GST-inclusive and tax-only",
    overdue2.data[0].overdueInvoices
      .map((i: any) => [i.invNo, i.balance])
      .sort(),
    [
      ["INV-A", 5900],
      ["INV-D", 1180],
    ],
  );

  // ---- nobody re-implements invoice money: the modules that report it import the shared one
  const here = dirname(fileURLToPath(import.meta.url));
  const src = (f: string) => readFileSync(join(here, "..", f), "utf8");
  for (const f of [
    "pages/ProjectDetail.tsx",
    "pages/ExportEngine.tsx",
    "pages/CustomerHistory.tsx",
    "components/AttentionLayer.tsx",
    "agent/queries.ts",
  ])
    eq(
      `${f} uses lib/invoiceFinancials`,
      /lib\/invoiceFinancials"/.test(src(f)),
      true,
    );
  eq(
    "components/AttentionLayer.tsx totals overdue invoices via the shared module (its payables sum is purchase-side)",
    /overdueInvoices\.reduce/.test(src("components/AttentionLayer.tsx")),
    false,
  );
  for (const f of [
    "pages/ExportEngine.tsx",
    "pages/CustomerHistory.tsx",
    "agent/investigate.ts",
  ])
    eq(
      `${f} does not sum invoice totals itself`,
      /totalAmount[^\n]*paidAmount|reduce\([^)]*totalAmount/.test(
        src(f)
          .replace(/\n\s*/g, " ")
          .replace(/quotation[^;]*/gi, ""),
      ),
      false,
    );

  if (fail) process.exit(1);
  console.log("all passed");
};
run().catch((e) => {
  console.error("TEST ERROR", e);
  process.exit(1);
});
