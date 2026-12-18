import assert from "node:assert/strict";
import test from "node:test";
import { mergeMrpPlanLookups, mrpNumberKey, mrpPlanDateFor, mrpPlanQueries } from "../lib/mrp-plan.ts";

const load = { id: "l1", fileName: "FUP POS - MRP.xlsx", loadedAt: "2026-12-18T15:00:00.000Z" };
const lookup = { load, dates: [
  { source: "SC", number: "011413", receivedDate: "2025-07-05" },
  { source: "PO", number: "16116", receivedDate: "2025-08-05" },
] };

test("numbers compare without zeros on the left, spaces or case, as the API does", () => {
  assert.equal(mrpNumberKey("011413"), mrpNumberKey(" 11413 "));
  assert.equal(mrpNumberKey("0"), "");
  assert.equal(mrpNumberKey("ab-01"), "AB-01");
});

test("the query keeps one of each number, drops empty ones and encodes the rest", () => {
  assert.deepEqual(mrpPlanQueries(["011413", "11413", " ", "A B"], ["16116", "016116", ""]),
    ["?sc=011413&sc=A%20B&po=16116"]);
  assert.deepEqual(mrpPlanQueries([], []), []);
});

test("a long list is split in queries of at most 200 numbers", () => {
  const scs = Array.from({ length: 450 }, (_, index) => String(index + 1));
  const queries = mrpPlanQueries(scs, ["9001"]);
  assert.equal(queries.length, 3);
  const counts = queries.map(query => (query.match(/(sc|po)=/gu) ?? []).length);
  assert.deepEqual(counts, [200, 200, 51]);
});

test("the SC date wins, then the date of its POs, in the order given; nothing otherwise", () => {
  assert.deepEqual(mrpPlanDateFor(lookup, "11413", ["16116"]), { receivedDate: "2025-07-05", fileName: load.fileName, source: "SC" });
  assert.deepEqual(mrpPlanDateFor(lookup, "99999", ["16116"]), { receivedDate: "2025-08-05", fileName: load.fileName, source: "PO" });
  assert.deepEqual(mrpPlanDateFor(lookup, "", ["0016116"]), { receivedDate: "2025-08-05", fileName: load.fileName, source: "PO" });
  assert.equal(mrpPlanDateFor(lookup, "99999", ["88888"]), null);
  assert.equal(mrpPlanDateFor(lookup, "", []), null);
  assert.equal(mrpPlanDateFor(null, "11413", ["16116"]), null);
  assert.equal(mrpPlanDateFor({ load: null, dates: [] }, "11413"), null);
});

test("answers of split queries are merged into one lookup", () => {
  const merged = mergeMrpPlanLookups([lookup, { load, dates: [{ source: "SC", number: "5", receivedDate: "2026-01-02" }] }]);
  assert.equal(merged.dates.length, 3);
  assert.equal(merged.load, load);
  assert.deepEqual(mergeMrpPlanLookups([]), { load: null, dates: [] });
});
