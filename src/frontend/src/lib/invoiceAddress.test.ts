// Run: npx tsx src/lib/invoiceAddress.test.ts
import { isShipSameAsBill, resolveShipTo } from "./invoiceAddress";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (got !== want) {
    fail++;
    console.error(`FAIL ${name}: got ${String(got)} want ${String(want)}`);
  } else console.log(`ok   ${name}`);
};

eq("no ship saved -> same", isShipSameAsBill("A", ""), true);
eq("undefined ship -> same", isShipSameAsBill("A", undefined), true);
eq("equal (trim) -> same", isShipSameAsBill("A ", " A"), true);
eq("different -> not same", isShipSameAsBill("A", "B"), false);
eq("ON mirrors bill", resolveShipTo(true, "BILL", "OLD"), "BILL");
eq("OFF keeps ship", resolveShipTo(false, "BILL", "SHIP"), "SHIP");
eq(
  "OFF never touches bill",
  resolveShipTo(false, "BILL", "SHIP") !== "BILL",
  true,
);

if (fail) process.exit(1);
console.log("all passed");
