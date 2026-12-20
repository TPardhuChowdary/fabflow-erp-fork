// Run: npx tsx src/lib/paymentStatus.test.ts   (any TZ)
import type { Invoice } from "../types";
import {
  isOpenInvoice,
  isOverdueInvoice,
  overdueDays,
  paymentStatus,
} from "./invoiceFinancials";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};
const inv = (o: Partial<Invoice>) =>
  ({
    id: "i",
    totalAmount: 1000,
    subtotal: 1000,
    paidAmount: 0,
    invoiceType: "tax",
    dueDate: "2026-12-10",
    lineItems: [],
    ...o,
  }) as Invoice;

// ---- status is a function of the money only
eq("nothing received -> Unpaid", paymentStatus(1000, 0), "Unpaid");
eq("part received -> PartiallyPaid", paymentStatus(1000, 400), "PartiallyPaid");
eq("all received -> Paid", paymentStatus(1000, 1000), "Paid");
eq("over-received -> Paid", paymentStatus(1000, 1500), "Paid");
eq(
  "1000.004 on 1000 -> Paid (2-decimal compare)",
  paymentStatus(1000, 1000.004),
  "Paid",
);
eq(
  "999.994 on 1000 -> PartiallyPaid",
  paymentStatus(1000, 999.994),
  "PartiallyPaid",
);
eq(
  "0.004 received -> Unpaid (below one paisa)",
  paymentStatus(1000, 0.004),
  "Unpaid",
);
eq("zero-value, nothing paid -> Unpaid", paymentStatus(0, 0), "Unpaid");
eq("negative paid never reads as paid", paymentStatus(1000, -5), "Unpaid");
eq(
  "float noise on a GST total",
  paymentStatus(11800.000000000002, 11800),
  "Paid",
);

// ---- open = a tax invoice with money still to collect
eq("open: unpaid tax invoice", isOpenInvoice(inv({})), true);
eq("open: part paid", isOpenInvoice(inv({ paidAmount: 400 })), true);
eq("not open: fully paid", isOpenInvoice(inv({ paidAmount: 1000 })), false);
eq(
  "not open: proforma",
  isOpenInvoice(inv({ invoiceType: "proforma" })),
  false,
);
eq(
  "not open: zero-value",
  isOpenInvoice(inv({ totalAmount: 0, subtotal: 0 })),
  false,
);
eq(
  "money decides: stale PartiallyPaid with nothing received is open for the full amount",
  isOpenInvoice(inv({ status: "PartiallyPaid", paidAmount: 0 })),
  true,
);
eq(
  "money decides: stale Unpaid but fully received is not open",
  isOpenInvoice(inv({ status: "Unpaid", paidAmount: 1000 })),
  false,
);

// ---- overdue = open AND past due (IST calendar; due today is not overdue)
const today = "2026-12-16";
eq(
  "overdue: due before today",
  isOverdueInvoice(inv({ dueDate: "2026-12-15" }), today),
  true,
);
eq(
  "not overdue: due today",
  isOverdueInvoice(inv({ dueDate: "2026-12-16" }), today),
  false,
);
eq(
  "not overdue: due later",
  isOverdueInvoice(inv({ dueDate: "2026-12-17" }), today),
  false,
);
eq(
  "not overdue: no due date",
  isOverdueInvoice(inv({ dueDate: "" }), today),
  false,
);
eq(
  "not overdue: paid",
  isOverdueInvoice(inv({ dueDate: "2026-11-01", paidAmount: 1000 }), today),
  false,
);
eq(
  "not overdue: proforma",
  isOverdueInvoice(
    inv({ dueDate: "2026-11-01", invoiceType: "proforma" }),
    today,
  ),
  false,
);
eq(
  "overdue: part paid still counts",
  isOverdueInvoice(inv({ dueDate: "2026-11-01", paidAmount: 10 }), today),
  true,
);
eq(
  "due date with a time part",
  isOverdueInvoice(inv({ dueDate: "2026-12-15T18:30:00Z" }), today),
  true,
);

// ---- whole days overdue: pure calendar arithmetic
eq("1 day", overdueDays(inv({ dueDate: "2026-12-15" }), today), 1);
eq("16 days", overdueDays(inv({ dueDate: "2026-11-30" }), today), 16);
eq(
  "across a year end",
  overdueDays(inv({ dueDate: "2026-12-30" }), "2027-01-02"),
  3,
);
eq(
  "across a leap day",
  overdueDays(inv({ dueDate: "2028-02-28" }), "2028-03-01"),
  2,
);
eq("0 when not overdue", overdueDays(inv({ dueDate: "2026-12-16" }), today), 0);
eq(
  "0 when paid",
  overdueDays(inv({ dueDate: "2026-11-01", paidAmount: 1000 }), today),
  0,
);

if (fail) process.exit(1);
console.log("all passed");
