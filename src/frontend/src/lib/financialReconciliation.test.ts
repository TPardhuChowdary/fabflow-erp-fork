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
    invoicesHydration: { status: "success" },
  } as any);
  const ctx = { currentUser: { role: "admin" } } as any;
  q.invoiceSource.refresh = async () => true; // no server in this run: the store set by each case IS the "server"
  q.invoiceSource.count = async () => null;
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
  eq(
    "agent profit for a user WITHOUT invoices.view is refused (no revenue 0, no cost-only 'loss')",
    [noInv.ok, noInv.data, /invoices\.view/.test(noInv.message)],
    [false, undefined, true],
  );
  const withInv = (await q.getProjectProfitability.execute(
    { projectId: "P1" },
    {
      currentUser: { role: "viewer", permissions: { "invoices.view": true } },
    } as any,
  )) as any;
  eq(
    "...while a viewer who may see invoices gets the same revenue as an admin",
    withInv.data.totalRevenue,
    p1.taxable,
  );
  useStore.setState({
    invoicesHydration: { status: "error", error: "net" },
  } as any);
  q.invoiceSource.refresh = async () => false;
  const brokenProfit = (await q.getProjectProfitability.execute(
    { projectId: "P1" },
    ctx,
  )) as any;
  eq(
    "profit with the invoices not loaded is refused, never a zero-revenue loss",
    [brokenProfit.ok, brokenProfit.data],
    [false, undefined],
  );
  q.invoiceSource.refresh = async () => true;
  useStore.setState({ invoicesHydration: { status: "success" } } as any);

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

  // ---- Agent financial tools read the SAME money (Dashboard / Ledger / Project Details / Export Engine use invoiceFinancials)
  useStore.setState({ invoicesHydration: { status: "success" } } as any);
  const fsum = (await q.getFinancialSummary.execute({}, ctx)) as any;
  eq(
    "getFinancialSummary totals == shared invoiceTotals",
    fsum.data.totals,
    whole,
  );
  eq(
    "getFinancialSummary counts tax invoices only (A, B, D); the proforma is listed apart",
    [fsum.data.invoicesCounted, fsum.data.proformaExcluded],
    [3, { count: 1, gross: 9440 }],
  );
  eq(
    "getFinancialSummary is flagged complete only when the server count was verified",
    fsum.data.scope.invoicesVerifiedComplete,
    false,
  ); // no server in a unit test
  eq(
    "...and says so in a caveat instead of pretending",
    /Could not re-check/.test((fsum.caveats ?? []).join(" ")),
    true,
  );
  const fProj = (await q.getFinancialSummary.execute(
    { groupBy: "project" },
    ctx,
  )) as any;
  eq(
    "project breakdown for P1 == shared projectFinancials(P1)",
    fProj.data.groups.rows.find((r: any) => r.label.includes("Project P1")) &&
      (({ taxable, gst, gross, paid, outstanding }: any) => ({
        taxable,
        gst,
        gross,
        paid,
        outstanding,
      }))(
        fProj.data.groups.rows.find((r: any) => r.label.includes("Project P1")),
      ),
    p1,
  );
  eq(
    "project breakdown for P2 == shared projectFinancials(P2)",
    (({ taxable, gst, gross, paid, outstanding }: any) => ({
      taxable,
      gst,
      gross,
      paid,
      outstanding,
    }))(
      fProj.data.groups.rows.find((r: any) => r.label.includes("Project P2")),
    ),
    p2,
  );
  const unal = fProj.data.groups.rows.find((r: any) =>
    r.label.startsWith("Unallocated"),
  );
  eq(
    "Unallocated amount shown (D has no project)",
    [unal.gross, unal.outstanding],
    [1180, 1180],
  );
  eq(
    "projects + Unallocated reconcile to the whole book",
    fProj.data.groups.rows.reduce(
      (a: number, r: any) => a + Math.round(r.outstanding * 100),
      0,
    ),
    Math.round(whole.outstanding * 100),
  );
  const fCust = (await q.getFinancialSummary.execute(
    { groupBy: "customer" },
    ctx,
  )) as any;
  eq(
    "customer breakdown is named and equals the ledger outstanding",
    [fCust.data.groups.rows[0].label, fCust.data.groups.rows[0].outstanding],
    ["Test Customer", ledger.outstanding],
  );
  const fOpen = (await q.listInvoicesByStatus.execute(
    { status: "open" },
    ctx,
  )) as any;
  eq(
    "listInvoicesByStatus(open) == the open invoices the customer overview shows",
    fOpen.data.invoices.map((i: any) => i.invNo).sort(),
    ["INV-A", "INV-D"],
  );
  eq(
    "its totals cover every matched invoice",
    fOpen.data.totals.outstanding,
    7080,
  );
  const fOver = (await q.listInvoicesByStatus.execute(
    { status: "overdue" },
    ctx,
  )) as any;
  eq(
    "overdue list excludes the proforma and the paid invoice (A and D are past the old due date)",
    fOver.data.invoices.map((i: any) => i.invNo).sort(),
    ["INV-A", "INV-D"],
  );
  eq(
    "bad input is refused, not guessed",
    [
      ((await q.getFinancialSummary.execute({ period: "someday" }, ctx)) as any)
        .ok,
      (
        (await q.getFinancialSummary.execute(
          { fromDate: "2026-02-30" },
          ctx,
        )) as any
      ).ok,
      ((await q.listInvoicesByStatus.execute({ status: "weird" }, ctx)) as any)
        .ok,
    ],
    [false, false, false],
  );

  // permissions: the server (RLS) still decides what is loaded; the Agent adds role checks on top
  const as = (permissions: Record<string, boolean>) =>
    ({ currentUser: { role: "viewer", permissions } }) as any;
  eq(
    "no invoices.view: runQuery refuses before any figure is computed",
    ((await q.runQuery("getFinancialSummary", {}, as({}))) as any).ok,
    false,
  );
  const invOnly = as({ "invoices.view": true });
  const iSum = (await q.runQuery("getFinancialSummary", {}, invOnly)) as any;
  eq(
    "invoices.view alone still gets the whole-organisation totals",
    iSum.ok && iSum.data.totals.outstanding,
    7080,
  );
  eq(
    "...and is told its breakdowns are limited, so partial visibility is never mistaken for the whole story",
    /whole organisation.*customer or project-wise/.test(
      (iSum.caveats ?? []).join(" "),
    ),
    true,
  );
  eq(
    "...but customer-wise figures need customers.view",
    (
      (await q.runQuery(
        "getFinancialSummary",
        { groupBy: "customer" },
        invOnly,
      )) as any
    ).ok,
    false,
  );
  eq(
    "...and project-wise figures need projects.view",
    [
      (
        (await q.runQuery(
          "getFinancialSummary",
          { groupBy: "project" },
          invOnly,
        )) as any
      ).ok,
      (
        (await q.runQuery(
          "getFinancialSummary",
          { projectId: "P1" },
          invOnly,
        )) as any
      ).ok,
    ],
    [false, false],
  );
  const iList = (await q.runQuery(
    "listInvoicesByStatus",
    { status: "open" },
    invOnly,
  )) as any;
  eq(
    "without customers.view the invoice list carries no customer names",
    [
      iList.ok,
      iList.data.invoices.every((i: any) => i.customer === undefined),
      /hidden/.test((iList.caveats ?? []).join(" ")),
    ],
    [true, true, true],
  );
  const full = as({
    "invoices.view": true,
    "customers.view": true,
    "projects.view": true,
  });
  eq(
    "with customers.view + projects.view the breakdowns are allowed",
    [
      (
        (await q.runQuery(
          "getFinancialSummary",
          { groupBy: "customer" },
          full,
        )) as any
      ).ok,
      (
        (await q.runQuery(
          "getFinancialSummary",
          { groupBy: "project" },
          full,
        )) as any
      ).ok,
    ],
    [true, true],
  );

  // nothing visible to this account is reported as "not a confirmed zero", never as a plain zero
  useStore.setState({
    invoices: [],
    invoicesHydration: { status: "success" },
  } as any);
  const empty = (await q.runQuery("getFinancialSummary", {}, ctx)) as any;
  eq(
    "an empty visible book answers, but warns it is not a confirmed zero",
    [
      empty.ok,
      empty.data.invoicesCounted,
      /not a confirmed zero/.test((empty.caveats ?? []).join(" ")),
    ],
    [true, 0, true],
  );
  const emptyList = (await q.runQuery(
    "listInvoicesByStatus",
    { status: "open" },
    ctx,
  )) as any;
  eq(
    "...and so does the invoice list",
    /not a confirmed zero/.test((emptyList.caveats ?? []).join(" ")),
    true,
  );
  useStore.setState({
    invoices: [A, B, C, D],
    invoicesHydration: { status: "success" },
  } as any);

  // completeness guard: an incomplete load must refuse, never return partial or zero totals
  const none = async () => null;
  const fine = async () => true;
  const guard = async (
    patch: any,
    count: () => Promise<number | null> = none,
    refresh: () => Promise<boolean> = fine,
  ) => {
    useStore.setState(patch as any);
    return q.ensureInvoicesComplete(count, refresh) as Promise<any>;
  };
  const okBook = {
    invoices: [A, B, C, D],
    invoicesHydration: { status: "success" },
  };
  eq(
    "complete + count matches: ok and verified",
    await guard(okBook, async () => 4).then((r) => [r.ok, r.verified]),
    [true, true],
  );
  eq(
    "count unavailable: ok but NOT verified (stated as a caveat)",
    await guard(okBook).then((r) => [r.ok, r.verified]),
    [true, false],
  );
  for (const st of ["loading", "idle", "error", "unauthenticated"])
    eq(
      `hydration ${st}: refuses with a message, no totals`,
      await guard({
        ...okBook,
        invoicesHydration: { status: st, error: "boom" },
      }).then((r) => [r.ok, typeof r.message, r.invoices]),
      [false, "string", undefined],
    );
  eq(
    "failed load of an EMPTY store refuses instead of reporting zero",
    await guard({
      invoices: [],
      invoicesHydration: { status: "error", error: "x" },
    }).then((r) => r.ok),
    false,
  );
  eq(
    "server has 5, store has 4, the re-read does not bring the 5th: refuses and says 4 of 5",
    await guard(
      okBook,
      async () => 5,
      async () => true,
    ).then((r) => [r.ok, /4 of 5/.test(r.message)]),
    [false, true],
  );
  eq(
    "the re-read itself fails: refuses, says it could not re-read, returns no invoices",
    await guard(
      okBook,
      async () => 4,
      async () => false,
    ).then((r) => [r.ok, /could not be re-read/.test(r.message), r.invoices]),
    [false, true, undefined],
  );
  // an equal COUNT proves nothing about edits: the guard always re-reads, and uses what it read
  let reads = 0;
  const A2 = { ...A, paidAmount: (A.paidAmount ?? 0) + 777 };
  const editedElsewhere = await guard(
    okBook,
    async () => 4,
    async () => {
      reads++;
      useStore.setState({ invoices: [A2, B, C, D] } as any);
      return true;
    },
  );
  eq(
    "same count, one invoice edited (payment recorded) since the last load: the fresh copy is returned",
    [
      editedElsewhere.ok,
      reads,
      editedElsewhere.invoices.find((i: any) => i.id === A.id).paidAmount,
    ],
    [true, 1, (A.paidAmount ?? 0) + 777],
  );
  let reads2 = 0;
  await guard(
    okBook,
    async () => 4,
    async () => {
      reads2++;
      return true;
    },
  );
  eq("a clean check re-reads exactly once (no loop)", reads2, 1);
  eq(
    "duplicate ids in the store: refuses",
    await guard(
      { invoices: [A, A, B, C, D], invoicesHydration: { status: "success" } },
      async () => 5,
      async () => false,
    ).then((r) => r.ok),
    false,
  );
  let n = 0;
  eq(
    "one reload repairs a stale store (server 4 vs 3 loaded, reload brings the 4th)",
    await guard(
      { invoices: [A, B, C], invoicesHydration: { status: "success" } },
      async () => 4,
      async () => {
        useStore.setState({ invoices: [A, B, C, D] } as any);
        n++;
        return true;
      },
    ).then((r) => [r.ok, r.verified, n]),
    [true, true, 1],
  );
  const refused = (await q
    .runQuery("getFinancialSummary", {}, ctx)
    .then(async () => {
      useStore.setState({
        invoices: [],
        invoicesHydration: { status: "error", error: "net" },
      } as any);
      return q.runQuery("getFinancialSummary", {}, ctx);
    })) as any;
  eq(
    "a failed load through the real tool is ok:false with no data",
    [refused.ok, refused.data],
    [false, undefined],
  );
  useStore.setState({
    invoices: [A, B, C, D],
    invoicesHydration: { status: "success" },
  } as any);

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
