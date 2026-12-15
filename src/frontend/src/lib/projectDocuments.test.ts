// Run: npx tsx src/lib/projectDocuments.test.ts
import type {
  CompanyPO,
  DeliveryChallan,
  Invoice,
  MasterPO,
  Payment,
  Quotation,
} from "../types";
import { projectFinancials } from "./invoiceFinancials";
import {
  type DocAccess,
  type ProjectDocData,
  buildProjectDocuments,
} from "./projectDocuments";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`,
  );
};

const A = "proj-A";
const B = "proj-B";
const ALL: DocAccess = {
  quotation: true,
  customerPO: true,
  companyPO: true,
  invoice: true,
  deliveryChallan: true,
  ewayBill: true,
  payment: true,
  other: true,
};

// One tax invoice split 60/40 between A and B (ex-GST 1000 + 180 GST = 1180).
const inv = {
  id: "i1",
  invNo: "INV-1",
  invoiceDate: "2026-12-01",
  status: "PartiallyPaid",
  totalAmount: 1180,
  subtotal: 1000,
  paidAmount: 590,
  projectId: undefined,
  lineItems: [
    { desc: "a", hsn: "", qty: 6, rate: 100, amount: 600, projectId: A },
    { desc: "b", hsn: "", qty: 4, rate: 100, amount: 400, projectId: B },
  ],
  ewayBillDocument: {
    ref: "data:x",
    type: "pdf",
    name: "eway.pdf",
    ewayBillNo: "123456789012",
    validUpto: "2020-01-01",
  },
} as unknown as Invoice;
const proforma = {
  ...inv,
  id: "i2",
  invNo: "PRO-1",
  invoiceType: "proforma",
  ewayBillDocument: undefined,
} as unknown as Invoice;
const payment = {
  id: "p1",
  invoiceId: "i1",
  amount: 590,
  paymentDate: "2026-12-05",
  mode: "NEFT",
  referenceNo: "UTR1",
} as unknown as Payment;
const stray = {
  ...payment,
  id: "p2",
  invoiceId: "other-invoice",
} as unknown as Payment;

const quote = {
  id: "q1",
  qtNo: "QT-1",
  customerId: "c",
  projectId: A,
  lineItems: [{ desc: "x", hsn: "", qty: 1, unitPrice: 100, amount: 100 }],
  subtotal: 100,
  totalAmount: 118,
  status: "Sent",
  createdAt: 0,
  quotationDate: "2026-11-20",
} as unknown as Quotation;
const po = {
  id: "po1",
  poNumber: "CPO-9",
  poDate: "2026-11-25",
  customerId: "c",
  status: "Open",
  sharedPoId: "sp1",
  quotationId: "q1",
  files: [],
  createdAt: 0,
  items: [
    {
      id: "l1",
      masterPoId: "po1",
      description: "a",
      quantity: 10,
      unitPrice: 50,
      projectId: A,
    },
    {
      id: "l2",
      masterPoId: "po1",
      description: "b",
      quantity: 4,
      unitPrice: 25,
      projectId: B,
    },
  ],
} as unknown as MasterPO;
const cpo = {
  id: "cpo1",
  cpoNumber: "CPO-V-1",
  vendorName: "V",
  status: "Draft",
  grandTotal: 5000,
  createdAt: 0,
  items: [],
} as unknown as CompanyPO;
const dc = {
  id: "dc1",
  dcNo: "DC-1",
  customerId: "c",
  dispatchDate: "2026-12-02",
  status: "Dispatched",
  projectEntries: [
    { projectId: A, dispatchQty: 6 },
    { projectId: B, dispatchQty: 4 },
  ],
} as unknown as DeliveryChallan;
const dcOther = {
  ...dc,
  id: "dc2",
  dcNo: "DC-X",
  projectEntries: [{ projectId: B, dispatchQty: 1 }],
} as unknown as DeliveryChallan;

const data: ProjectDocData = {
  quotations: [quote],
  invoices: [inv, proforma],
  masterPOs: [po],
  companyPOs: [cpo],
  deliveryChallans: [dc, dcOther],
  payments: [payment, stray],
  jobCards: [
    {
      id: "j1",
      jobNo: "JC-1",
      projectId: A,
      status: "Open",
      createdAt: 0,
    } as never,
    {
      id: "j2",
      jobNo: "JC-2",
      projectId: B,
      status: "Open",
      createdAt: 0,
    } as never,
  ],
  designFiles: [
    {
      id: "f1",
      projectId: A,
      fileName: "a.dxf",
      fileType: "",
      fileData: "",
      uploadedAt: 0,
    },
  ],
  companyPoLinks: { cpo1: [A, B] },
};

const rowsA = buildProjectDocuments(A, data, ALL);
const keys = (r: { key: string }[]) => r.map((x) => x.key).sort();
const find = (rows: typeof rowsA, key: string) =>
  rows.find((r) => r.key === key);

eq(
  "each document appears exactly once (no duplicate keys)",
  new Set(rowsA.map((r) => r.key)).size,
  rowsA.length,
);
eq("project A's documents", keys(rowsA), [
  "companyPO:cpo1",
  "deliveryChallan:dc1",
  "designFile:f1",
  "ewayBill:i1",
  "invoice:i1",
  "invoice:i2",
  "jobCard:j1",
  "masterPO:po1",
  "payment:p1",
  "quotation:q1",
]);
eq(
  "a DC dispatched only to B is not in A",
  find(rowsA, "deliveryChallan:dc2"),
  undefined,
);
eq(
  "a payment of an unrelated invoice is not in A",
  find(rowsA, "payment:p2"),
  undefined,
);
eq("project B's job card is not in A", find(rowsA, "jobCard:j2"), undefined);

// Full vs allocated, and no double counting across the two projects.
const invA = find(rowsA, "invoice:i1")!;
const rowsB = buildProjectDocuments(B, data, ALL);
const invB = find(rowsB, "invoice:i1")!;
eq(
  "invoice full value is the whole document in both projects",
  [invA.fullValue, invB.fullValue],
  [1180, 1180],
);
eq(
  "invoice project values are the 60/40 split",
  [invA.projectValue, invB.projectValue],
  [708, 472],
);
eq(
  "project values add up to the document, never more",
  (invA.projectValue ?? 0) + (invB.projectValue ?? 0),
  1180,
);
eq(
  "shared invoice says how many other projects share it",
  [invA.sharedWith, invB.sharedWith],
  [1, 1],
);
eq(
  "A's invoice total equals projectFinancials' gross for A",
  projectFinancials([inv, proforma], A).totals.gross,
  invA.projectValue,
);
eq(
  "a proforma is labelled and carries no project money in the totals",
  [
    find(rowsA, "invoice:i2")!.status,
    projectFinancials([inv, proforma], A).invoices.length,
  ],
  ["Proforma", 1],
);

const payA = find(rowsA, "payment:p1")!;
const payB = find(rowsB, "payment:p1")!;
eq(
  "payment allocation follows the invoice split and adds up to the payment",
  [
    payA.projectValue,
    payB.projectValue,
    (payA.projectValue ?? 0) + (payB.projectValue ?? 0),
  ],
  [354, 236, 590],
);
eq("payment full value is the whole receipt", payA.fullValue, 590);

eq(
  "E-Way Bill row comes from the invoice (one row, no extra record) and is flagged expired",
  [find(rowsA, "ewayBill:i1")!.number, find(rowsA, "ewayBill:i1")!.status],
  ["123456789012", "Expired"],
);

const poA = find(rowsA, "masterPO:po1")!;
const poB = find(rowsB, "masterPO:po1")!;
eq(
  "customer PO: whole value vs each project's lines",
  [poA.fullValue, poA.projectValue, poB.projectValue],
  [600, 500, 100],
);
eq(
  "quotation reaches B only through the PO's quotation link",
  [find(rowsA, "quotation:q1")!.via, find(rowsB, "quotation:q1")!.via],
  ["Project", "Customer PO"],
);
const qB = {
  ...quote,
  id: "q2",
  qtNo: "QT-2",
  projectId: undefined,
  lineItems: [
    { desc: "y", hsn: "", qty: 1, unitPrice: 100, amount: 100, projectId: B },
  ],
} as unknown as Quotation;
const withQB = { ...data, quotations: [quote, qB] };
eq(
  "quotation whose only link is a line item appears for that project, not the other",
  [
    !!find(buildProjectDocuments(B, withQB, ALL), "quotation:q2"),
    !!find(buildProjectDocuments(A, withQB, ALL), "quotation:q2"),
  ],
  [true, false],
);
eq(
  "...and its project value is that line's share of the quotation",
  find(buildProjectDocuments(B, withQB, ALL), "quotation:q2")?.projectValue,
  118,
);

const cA = find(rowsA, "companyPO:cpo1")!;
eq(
  "company PO shared by two projects: no invented split",
  [cA.fullValue, cA.projectValue, cA.sharedWith],
  [5000, undefined, 1],
);
eq(
  "company PO linked to one project: that project's value is the whole PO",
  find(
    buildProjectDocuments(A, { ...data, companyPoLinks: { cpo1: [A] } }, ALL),
    "companyPO:cpo1",
  )!.projectValue,
  5000,
);
eq(
  "a company PO with no link row is not in the project",
  find(
    buildProjectDocuments(A, { ...data, companyPoLinks: {} }, ALL),
    "companyPO:cpo1",
  ),
  undefined,
);

eq(
  "delivery challan shows this project's dispatch of the total",
  find(rowsA, "deliveryChallan:dc1")!.detail,
  "Dispatched 6 of 10",
);

// Permissions: a kind the user cannot see is never returned.
const limited = buildProjectDocuments(A, data, { invoice: true });
eq(
  "access gating: only invoices when only invoices are viewable",
  [...new Set(limited.map((r) => r.kind))],
  ["invoice"],
);
eq(
  "access gating: no access -> nothing",
  buildProjectDocuments(A, data, {}).length,
  0,
);

// Newest first.
eq(
  "sorted newest first",
  rowsA.map((r) => r.date).every((d, i, a) => i === 0 || a[i - 1] >= d),
  true,
);

console.log(fail ? `${fail} FAILED` : "all passed");
process.exit(fail ? 1 : 0);
