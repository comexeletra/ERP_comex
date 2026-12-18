import assert from "node:assert/strict";
import test from "node:test";
import { applyMrpSuggestion, loadMrpPlanLookup, mergeMrpPlanLookups, mrpNumberKey, mrpPlanDateFor, mrpPlanQueries, mrpSuggestionsForImport }
  from "../lib/mrp-plan.ts";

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

test("a suggestion never replaces a date that is already there", () => {
  const suggestion = { receivedDate: "2025-07-05", fileName: "FUP.xlsx", source: "SC" };
  assert.deepEqual(applyMrpSuggestion("", suggestion), { value: "2025-07-05", suggestedFrom: "FUP.xlsx" });
  assert.deepEqual(applyMrpSuggestion("2026-01-01", suggestion), { value: "2026-01-01", suggestedFrom: null });
  assert.deepEqual(applyMrpSuggestion("", null), { value: "", suggestedFrom: null });
});

test("the lookup is read through the given fetcher, merged, and never fails the screen", async () => {
  const paths = [];
  const answer = body => ({ ok: true, json: async () => body });
  const lookupFor = path => ({ load, dates: [{ source: path.includes("sc=1&") ? "SC" : "PO", number: "n", receivedDate: "2025-07-05" }] });
  const fetcher = async path => { paths.push(path); return answer(lookupFor(path)); };
  const result = await loadMrpPlanLookup(fetcher, ["1"], ["2"]);
  assert.deepEqual(paths, ["/api/v1/reference-loads/mrp-plan?sc=1&po=2"]);
  assert.equal(result.load, load);
  assert.equal(await loadMrpPlanLookup(fetcher, [" "], []), null);
  assert.equal(paths.length, 1, "no numbers, no request");
  assert.equal(await loadMrpPlanLookup(async () => ({ ok: false, json: async () => ({}) }), ["1"], []), null);
  assert.equal(await loadMrpPlanLookup(async () => { throw new Error("offline"); }, ["1"], []), null);
  assert.equal(await loadMrpPlanLookup(async () => ({ ok: true, json: async () => { throw new Error("bad json"); } }), ["1"], []), null);
  const many = Array.from({ length: 450 }, (_, index) => String(index + 1));
  paths.length = 0;
  await loadMrpPlanLookup(fetcher, many, []);
  assert.equal(paths.length, 3);
});

test("the SC import gets one suggestion per SC, by the SC and then by its POs", () => {
  const requests = [{ scNumber: "011413", poNumbers: [] }, { scNumber: "99999", poNumbers: ["16116"] }, { scNumber: "5", poNumbers: ["7"] }];
  const suggestions = mrpSuggestionsForImport(requests, lookup);
  assert.deepEqual([...suggestions.keys()], ["011413", "99999"]);
  assert.equal(suggestions.get("011413").source, "SC");
  assert.equal(suggestions.get("99999").receivedDate, "2025-08-05");
  assert.deepEqual([...mrpSuggestionsForImport(requests, null)], []);
});

test("an SC with two dates yields to the date of its own PO, and stays the answer when no PO is found", () => {
  const split = { load, dates: [{ source: "SC", number: "19725", receivedDate: "2026-07-05", ambiguous: true },
    { source: "PO", number: "29165", receivedDate: "2026-07-17" }] };
  assert.deepEqual(mrpPlanDateFor(split, "19725", ["29165"]), { receivedDate: "2026-07-17", fileName: load.fileName, source: "PO" });
  assert.deepEqual(mrpPlanDateFor(split, "19725", ["00001"]), { receivedDate: "2026-07-05", fileName: load.fileName, source: "SC" });
  assert.deepEqual(mrpPlanDateFor(split, "19725", []), { receivedDate: "2026-07-05", fileName: load.fileName, source: "SC" });
});
