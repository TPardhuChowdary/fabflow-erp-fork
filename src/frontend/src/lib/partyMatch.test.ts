// Run: npx tsx src/lib/partyMatch.test.ts
import assert from "node:assert/strict";
import type { Customer, Vendor } from "../types";
import { suggestParties } from "./partyMatch";

const customers = [
  {
    id: "c1",
    name: "Acme Pumps Private Limited",
    email: "",
    emails: [{ email: "Buy@acme.in", type: "Purchase" }],
  },
  {
    id: "c2",
    name: "Zenith Engineering Works",
    email: "zenith.stores@gmail.com",
  },
] as unknown as Customer[];
const vendors = [
  { id: "v1", name: "Bharat Coatings", email: "sales@bharatcoat.com" },
] as unknown as Vendor[];
const match = (address: string, name?: string, also?: string[]) =>
  suggestParties({ address, name }, customers, vendors, also).map((m) => [
    m.id,
    m.confidence,
  ]);

// only an address that is on the record is confirmed
assert.deepEqual(match("buy@acme.in"), [["c1", "confirmed"]]);
// domain, name and conversation are only suggestions
assert.deepEqual(match("accounts@acme.in"), [["c1", "suggested"]]);
assert.deepEqual(match("x@gmail.com", "Bharat Coatings dispatch"), [
  ["v1", "suggested"],
]);
assert.deepEqual(match("x@yahoo.com", undefined, ["sales@bharatcoat.com"]), [
  ["v1", "suggested"],
]);
// no guessing from a public domain or a common word
assert.deepEqual(match("someone@gmail.com", "Engineering Works"), []);
console.log("partyMatch ok");
