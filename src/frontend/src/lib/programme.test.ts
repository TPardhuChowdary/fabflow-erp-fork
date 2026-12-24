// Run: npx tsx src/lib/programme.test.ts   (any TZ)
// Subprojects, work specs, PO coverage, timeline and attendance.
import type { Invoice, MasterPO, Project } from "../types";
import {
  DEFAULT_SHIFT,
  type Punch,
  type Shift,
  attendanceRange,
  dayRecord,
  monthlySummary,
  parsePunchCsv,
} from "./attendance";
import { effectivePoStatus, poOverdue, projectPoCoverage } from "./poTracking";
import {
  canBeSubprojectOf,
  descendantIds,
  hierarchyMoney,
} from "./projectHierarchy";
import { buildTimeline, delays, durations, istDate } from "./timeline";
import {
  categoryLabel,
  cleanWorkSpecs,
  sharedLabel,
  withDetail,
} from "./workSpecs";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};

// ── hierarchy ─────────────────────────────────────────────────────────────
const projects = [
  { id: "M" },
  { id: "A", mainProjectId: "M" },
  { id: "B", mainProjectId: "M" },
  { id: "A1", mainProjectId: "A" },
  { id: "X" },
];
eq("descendants", descendantIds("M", projects), ["A", "B", "A1"]);
eq(
  "cannot loop",
  [
    canBeSubprojectOf("M", "A1", projects),
    canBeSubprojectOf("X", "A1", projects),
    canBeSubprojectOf("A", "A", projects),
  ],
  [false, true, false],
);
eq(
  "a loop in data terminates",
  descendantIds("P", [
    { id: "P", mainProjectId: "Q" },
    { id: "Q", mainProjectId: "P" },
  ]),
  ["Q"],
);

// one invoice, header on the main project, lines on two subprojects
const invoice = {
  id: "i1",
  customerId: "c",
  projectId: "M",
  lineItems: [
    { desc: "a", hsn: "", qty: 1, rate: 100, amount: 100, projectId: "A" },
    { desc: "b", hsn: "", qty: 1, rate: 300, amount: 300, projectId: "A1" },
  ],
  subtotal: 400,
  cgstRate: 9,
  sgstRate: 9,
  cgstAmt: 36,
  sgstAmt: 36,
  igstAmt: 0,
  totalAmount: 472,
  paidAmount: 0,
  status: "Unpaid",
  invoiceDate: "2026-12-10",
  dueDate: "2026-12-15",
} as unknown as Invoice;
const money = hierarchyMoney("M", projects, [invoice]);
eq(
  "consolidated equals the invoice once",
  [money.total.gross, money.total.taxable, money.invoiceCount],
  [472, 400, 1],
);
eq(
  "direct vs subprojects",
  [money.direct.gross, money.subprojects.gross],
  [0, 472],
);

// ── work specs ────────────────────────────────────────────────────────────
eq(
  "old single category still shows",
  categoryLabel({ workCategory: "Job Work" }),
  "Job Work",
);
const jobAndCoat = (detail: string) => ({
  workSpecs: [
    { category: "Job Work", specs: [] },
    withDetail({ category: "Powder Coating", specs: [] }, detail),
  ],
});
eq(
  "categories join with a plus, details in braces",
  categoryLabel(jobAndCoat("RAL 7022")),
  "Job Work + Powder Coating {RAL 7022}",
);
eq(
  "typed braces are not doubled, line breaks are kept",
  categoryLabel(jobAndCoat("{RAL 7022\nUMBRA GREY}")),
  "Job Work + Powder Coating {RAL 7022\nUMBRA GREY}",
);
eq(
  "clean drops blanks, keeps order",
  cleanWorkSpecs([
    {
      category: " Powder Coating ",
      specs: [
        { label: "Shade", value: "RAL 7035" },
        { label: "", value: " " },
      ],
    },
    { category: "  ", specs: [] },
  ]),
  [
    {
      category: "Powder Coating",
      specs: [{ label: "Shade", value: "RAL 7035" }],
    },
  ],
);

// ── PO coverage ───────────────────────────────────────────────────────────
const po = (id: string, qty: number, sharedPoId?: string) =>
  ({
    id,
    poNumber: id,
    sharedPoId,
    projectId: "P",
    items: [
      {
        id,
        masterPoId: id,
        description: "",
        quantity: qty,
        unitPrice: 10,
        projectId: "P",
      },
    ],
  }) as unknown as MasterPO;
const cov = projectPoCoverage(
  {
    id: "P",
    orderedQuantity: 100,
    pos: [
      {
        id: "1",
        poNumber: "PO1",
        poDate: "",
        quantity: 40,
        status: "Open",
        sharedPoId: "s1",
      },
      { id: "2", poNumber: "PO3", poDate: "", quantity: 5, status: "Open" },
    ],
  },
  [po("PO1", 40, "s1"), po("PO2", 20)],
);
eq(
  "two POs, the linked one not counted twice",
  [cov.receivedQty, cov.pendingQty, cov.receivedValue],
  [65, 35, 600],
);
eq(
  "partial",
  effectivePoStatus(cov, { status: "awaiting_customer" }),
  "partially_received",
);
eq(
  "nothing recorded stays unknown",
  effectivePoStatus({ ...cov, receivedQty: 0, poNumbers: [] }),
  undefined,
);
eq(
  "overdue only while open",
  [
    poOverdue(
      "partially_received",
      { expectedPoDate: "2026-12-01", followUpDate: "2026-12-30" },
      "2026-12-24",
    ),
    poOverdue("received", { expectedPoDate: "2026-12-01" }, "2026-12-24")
      .poOverdue,
  ],
  [{ poOverdue: true, followUpDue: false }, false],
);

// ── timeline ──────────────────────────────────────────────────────────────
eq(
  "a late-evening UTC stamp is the next India day",
  istDate("2026-12-01T20:00:00Z"),
  "2026-12-02",
);
const project = {
  id: "A",
  createdAt: "2026-11-01",
  targetCompletionDate: "2026-12-01",
  actualCompletionDate: undefined,
} as unknown as Project;
const data = {
  project,
  quotations: [{ quotationDate: "2026-11-02" }] as never,
  customerPOs: [{ poDate: "2026-11-12" }] as never,
  invoices: [invoice],
  challans: [
    { projectId: "A", dispatchDate: "2026-12-05" },
    { projectId: "A", dispatchDate: "2026-12-08" },
  ] as never,
  payments: [],
  jobCards: [],
  manual: [
    { projectId: "A", milestone: "enquiry_received", occurredOn: "2026-10-30" },
  ],
};
const t = buildTimeline(data);
const at = (k: string) => t.find((e) => e.key === k);
eq(
  "manual fills only a gap",
  [at("enquiry_received")?.source, at("payment_received")?.date],
  ["manual", undefined],
);
eq(
  "part deliveries keep first and last",
  [at("dispatch")?.date, at("dispatch")?.last, at("dispatch")?.count],
  ["2026-12-05", "2026-12-08", 2],
);
eq(
  "quotation to order",
  durations(t, "2026-12-24").find((d) => d.label === "Quotation to order")
    ?.days,
  10,
);
eq("unfinished project is marked running", durations(t, "2026-12-24").at(-1), {
  label: "Total project duration",
  days: 55,
  running: true,
});
eq(
  "delay kinds",
  delays(t, data, "2026-12-24").map((d) => `${d.kind}:${d.days}`),
  ["production:23", "billing:5", "customer:9"],
);

// ── attendance ────────────────────────────────────────────────────────────
const night: Shift = {
  ...DEFAULT_SHIFT,
  id: "n",
  startTime: "20:00",
  endTime: "06:00",
  breakMinutes: 30,
  weeklyOff: [],
};
const p = (at: string, direction: "in" | "out", unknown = false): Punch => ({
  employeeId: "e",
  at,
  direction,
  directionUnknown: unknown,
});
const later = Date.parse("2026-12-31T00:00:00+05:30");
const n = dayRecord(
  "e",
  "2026-12-01",
  night,
  [p("2026-12-01T20:25:00+05:30", "in"), p("2026-12-02T07:00:00+05:30", "out")],
  undefined,
  later,
);
eq(
  "night shift belongs to its start date",
  [n?.status, n?.lateMinutes, n?.overtimeMinutes, n?.workedMinutes],
  ["Present", 25, 60, 605],
);
eq(
  "those punches do not leak into the next night",
  dayRecord(
    "e",
    "2026-12-02",
    night,
    [p("2026-12-02T07:00:00+05:30", "out")],
    undefined,
    later,
  )?.status,
  "Absent",
);
const u = dayRecord(
  "e",
  "2026-12-01",
  DEFAULT_SHIFT,
  [
    p("2026-12-01T09:05:00+05:30", "in", true),
    p("2026-12-01T17:00:00+05:30", "in", true),
  ],
  undefined,
  later,
);
eq(
  "no in/out from device: first and last punch",
  [u?.lateMinutes, u?.earlyMinutes, u?.missingOut],
  [0, 60, undefined],
);
eq(
  "one punch = missing out",
  dayRecord(
    "e",
    "2026-12-01",
    DEFAULT_SHIFT,
    [p("2026-12-01T09:00:00+05:30", "in")],
    undefined,
    later,
  )?.missingOut,
  true,
);
eq(
  "correction overrides the punches",
  dayRecord(
    "e",
    "2026-12-01",
    DEFAULT_SHIFT,
    [p("2026-12-01T11:00:00+05:30", "in")],
    {
      employeeId: "e",
      date: "2026-12-01",
      requestedIn: "2026-12-01T09:00:00+05:30",
      requestedOut: "2026-12-01T18:00:00+05:30",
    },
    later,
  )?.lateMinutes,
  0,
);
eq(
  "Sunday is off; a future day is not absent",
  [
    dayRecord("e", "2026-12-06", DEFAULT_SHIFT, [], undefined, later)?.status,
    dayRecord("e", "2027-01-04", DEFAULT_SHIFT, [], undefined, later),
  ],
  ["Weekly Off", undefined],
);
eq("monthly payable days", monthlySummary([n!, u!])[0].payableDays, 2);
const csv = parsePunchCsv(
  "User ID,Date,Time,In/Out\n17,01-12-2026,09:02,IN\n17,2026-12-01,18:00,out\n,01-12-2026,10:00,in",
);
eq("csv import", csv, {
  events: [
    { deviceUserId: "17", at: "2026-12-01T09:02:00+05:30", direction: "in" },
    { deviceUserId: "17", at: "2026-12-01T18:00:00+05:30", direction: "out" },
  ],
  bad: 1,
});

eq(
  "12-hour exports",
  parsePunchCsv(
    "User ID,DateTime\n1,01/12/2026 12:05 AM\n1,01/12/2026 12:05 PM\n1,2026-12-01 08:05:30 p.m.\n1,2026-12-01 20:05 PM\n1,2026-12-01 09:00 junk",
  ),
  {
    events: [
      { deviceUserId: "1", at: "2026-12-01T00:05:00+05:30" },
      { deviceUserId: "1", at: "2026-12-01T12:05:00+05:30" },
      { deviceUserId: "1", at: "2026-12-01T20:05:30+05:30" },
    ],
    bad: 2,
  },
);
eq(
  "a day nobody punched is not an absence",
  attendanceRange({
    employees: [{ id: "e" }],
    from: "2026-12-01",
    to: "2026-12-02",
    punches: [p("2026-12-01T09:00:00+05:30", "in")],
    corrections: [],
    shiftFor: () => DEFAULT_SHIFT,
    now: later,
  }).map((r) => r.date),
  ["2026-12-01"],
);
eq(
  "no delay is claimed from data the user cannot see",
  delays(
    t,
    data,
    "2026-12-24",
    new Set(["invoice_issued", "payment_received"] as const),
  ).map((d) => d.kind),
  ["production"],
);

const internal = {
  category: "Powder Coating",
  specs: [{ label: "Cost", value: "internal only" }],
  customerVisible: false,
};
eq(
  "a detail saved as internal never reaches a label or a document",
  categoryLabel({ workSpecs: cleanWorkSpecs([internal]) }),
  "Powder Coating",
);
eq(
  "typing a new detail replaces the internal one",
  categoryLabel({ workSpecs: [withDetail(internal, "RAL 7022")] }),
  "Powder Coating {RAL 7022}",
);

eq(
  "a picked name fills the text its projects share, else nothing",
  [
    sharedLabel([{ workCategory: "Job Work" }, { workCategory: "Job Work" }]),
    sharedLabel([{ workCategory: "Job Work" }, { workCategory: "Assembly" }]),
    sharedLabel([]),
  ],
  ["Job Work", "", ""],
);

if (fail) {
  console.error(`${fail} failed`);
  process.exit(1);
}
