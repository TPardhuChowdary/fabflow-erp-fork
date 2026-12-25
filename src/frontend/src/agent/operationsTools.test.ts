// Run: npx tsx src/agent/operationsTools.test.ts
import assert from "node:assert/strict";
import { useStore } from "@/store";
import { AGENT_ACTIONS, runAction } from "./actions";
import { EDIT_SETS } from "./dataSets";
import { RECORD_KINDS, duplicateGuard } from "./operationsTools";
import type { AgentActionContext } from "./types";

const ctx = (permissions: Record<string, boolean> = {}, role = "admin") =>
  ({
    currentUser: { id: "u1", username: "t", role, permissions },
  }) as unknown as AgentActionContext;

assert.equal(duplicateGuard({}, []), null);
assert.match(duplicateGuard({}, ["₹100"])!.message, /already recorded/);
assert.equal(duplicateGuard({ confirmDuplicate: true }, ["₹100"]), null);
assert.equal(duplicateGuard({ confirmDuplicate: "true" }, ["₹100"]), null);
assert.ok(duplicateGuard({ confirmDuplicate: "no" }, ["₹100"]));

assert.deepEqual(
  Object.keys(RECORD_KINDS).sort(),
  Object.keys(EDIT_SETS).sort(),
  "every editable record kind says what it reads",
);

const bad = (tool: string, p: Record<string, unknown>, why: RegExp) =>
  assert.throws(() => AGENT_ACTIONS[tool].validate(p), why);
const change = (recordType: string, changes: object) => ({
  recordType,
  record: "x",
  changesJson: JSON.stringify(changes),
});
bad(
  "createInventoryItem",
  { name: "Screw", unit: "nos", category: "x" },
  /category/,
);
bad(
  "createInventoryItem",
  { name: "Screw", unit: "nos", openingQuantity: -1 },
  /openingQuantity/,
);
bad(
  "adjustInventoryStock",
  { inventoryItemId: "i", reason: "count" },
  /countedQuantity or quantityChange/,
);
// what the real model sends: the unused field as 0, or both numbers
const adjust = (extra: object) =>
  AGENT_ACTIONS.adjustInventoryStock.validate({
    inventoryItemId: "i",
    reason: "count",
    ...extra,
  });
assert.deepEqual(
  [adjust({ countedQuantity: 165, quantityChange: 0 })].map((v) => [
    v.counted,
    v.change,
  ]),
  [[165, undefined]],
);
assert.equal(adjust({ countedQuantity: 0, quantityChange: 5 }).change, 5);
assert.equal(adjust({ countedQuantity: 0, quantityChange: 0 }).counted, 0);
assert.equal(adjust({ countedQuantity: 165, quantityChange: -5 }).change, -5);
bad("editRecord", change("project", { totalQty: 5 }), /cannot be changed/);
bad("editRecord", change("vendor", { constructor: "x" }), /cannot be changed/);
bad("editRecord", change("invoice", { dueDate: "2026-02-30" }), /real date/);
bad("editRecord", change("quotation", { status: "Paid" }), /one of/);
bad("editRecord", change("secret", { a: 1 }), /recordType/);
assert.deepEqual(
  AGENT_ACTIONS.editRecord.validate(change("quotation", { status: "rejected" }))
    .changes,
  { status: "Rejected" },
);

async function main() {
  const vendor = (id: string, name: string) => ({
    id,
    name,
    phone: "1",
    address: "",
  });
  useStore.setState({
    vendors: [vendor("v1", "Acme"), vendor("v2", "Beta")] as never,
  });
  const saved: unknown[] = [];
  RECORD_KINDS.vendor.save = (async (v: unknown) => {
    saved.push(v);
    return { status: "success", data: v };
  }) as never;
  const edit = (c: AgentActionContext, record: string, changes: object) =>
    runAction(
      "editRecord",
      { recordType: "vendor", record, changesJson: JSON.stringify(changes) },
      c,
    );

  const denied = await edit(ctx({}, "staff"), "Acme", { phone: "2" });
  assert.match(denied.message, /permission/);
  const unknown = await edit(ctx(), "Nobody", { phone: "2" });
  assert.match(unknown.message, /No record matches/);
  const taken = await edit(ctx(), "Acme", { name: "beta" });
  assert.match(taken.message, /already called/);
  assert.equal(saved.length, 0, "nothing was saved by a refused edit");

  const done = await edit(ctx(), "acme", { phone: "2" });
  assert.equal(done.ok, true, done.message);
  assert.match(done.message, /phone: 1 → 2/);
  assert.equal(
    useStore.getState().vendors.find((v) => v.id === "v1")?.phone,
    "2",
  );

  // the same supplier bill twice is refused, whatever the model says
  useStore.setState({
    payables: [
      {
        id: "p1",
        vendorName: "Acme",
        totalAmount: 118,
        paidAmount: 0,
        dueDate: "",
        paymentType: "Material",
        createdAt: 0,
        billNumber: "B-7",
        billDate: "2026-05-01",
      },
    ] as never,
  });
  const bill = (extra: Record<string, unknown>) =>
    runAction(
      "createPayable",
      { vendorName: "acme", totalAmount: 118, ...extra },
      ctx(),
    );
  assert.match(
    (
      await bill({
        billNumber: "b-7",
        billDate: "2026-12-01",
        confirmDuplicate: true,
      })
    ).message,
    /already entered/,
  );
  // the same number in the next financial year is a different bill
  assert.match(
    (await bill({ billNumber: "B-7", billDate: "2027-05-01" })).message,
    /Could not create payable/,
  );
  assert.match(
    (await bill({ billDate: "2026-05-01" })).message,
    /already recorded/,
  );
  assert.match(
    (await bill({ billDate: "2026-05-01", confirmDuplicate: true })).message,
    /Could not create payable/,
  );
  assert.match(
    (
      await bill({
        billAttachmentId: "https://elsewhere.example/x.pdf",
        totalAmount: 1,
      })
    ).message,
    /could not be read/,
  );

  console.log("operations tool tests passed");
}
void main();
