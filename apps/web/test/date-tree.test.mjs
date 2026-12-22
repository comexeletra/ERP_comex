import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildDateTree, dateItemsFilter, dateItemsOf, dateTreeLabel, filterDateOptions, nodeState, selectedLeaves, toggleDateItems,
  withinPeriod } from "../lib/date-tree.ts";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

const options = [
  { value: "2026-03-03", rowCount: 4 }, { value: "2026-03-10", rowCount: 12 }, { value: "2026-03-17", rowCount: 15 },
  { value: "2026-04-07", rowCount: 40 }, { value: "2027-01-05", rowCount: 23 }, { value: "", rowCount: 6 },
];

test("the tree groups the dates by year, month and day with the rows of each level and the blank apart", () => {
  const tree = buildDateTree(options, "pt-BR");
  assert.deepEqual(tree.years.map(year => [year.key, year.count, year.children.map(month => [month.key, month.count])]),
    [["2026", 71, [["2026-03", 31], ["2026-04", 40]]], ["2027", 23, [["2027-01", 23]]]]);
  assert.deepEqual(tree.years[0].children[0].children.map(day => [day.key, day.label, day.count]),
    [["2026-03-03", "03/03/2026", 4], ["2026-03-10", "10/03/2026", 12], ["2026-03-17", "17/03/2026", 15]]);
  assert.equal(tree.blankCount, 6);
  assert.deepEqual(tree.leaves, ["2026-03-03", "2026-03-10", "2026-03-17", "2026-04-07", "2027-01-05"]);
  // The month name follows the language; the calendar is the same.
  assert.match(tree.years[0].children[0].label.toLowerCase(), /^mar/u);
  assert.equal(buildDateTree(options, "en").years[0].children[1].label, "April");
  assert.equal(buildDateTree(options, "zh-CN").years[0].children[0].label, "3月");
  // Without dates there is nothing but the blank; values that are not dates are left out.
  assert.deepEqual(buildDateTree([{ value: "", rowCount: 2 }, { value: "x", rowCount: 1 }], "en"), { years: [], blankCount: 2, leaves: [] });
});

test("the search keeps the dates that match the day, the month, the year or the month and year", () => {
  const found = (query, locale = "pt-BR") => filterDateOptions(options, query, locale).map(option => option.value);
  assert.deepEqual(found(""), options.map(option => option.value));
  assert.deepEqual(found("  "), options.map(option => option.value));
  assert.deepEqual(found("mar"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("MARÇO"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("marco"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("march", "en"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("2027"), ["2027-01-05"]);
  assert.deepEqual(found("03/2026"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("2026-04"), ["2026-04-07"]);
  assert.deepEqual(found("10/03"), ["2026-03-10"]);
  assert.deepEqual(found("07/04/2026"), ["2026-04-07"]);
  assert.deepEqual(found("3月", "zh-CN"), ["2026-03-03", "2026-03-10", "2026-03-17"]);
  assert.deepEqual(found("nada"), []);
  // A search never lists the blank: it has no date to match.
  assert.equal(found("a").includes(""), false);
});

test("the filter reads as items: no filter is every date and the blank, and no dates with the blank is the blank alone", () => {
  assert.equal(dateItemsOf({}), null);
  assert.equal(dateItemsOf({ blank: false }), null);
  assert.equal(dateItemsOf({ from: "2026-01-01" }), null);
  assert.deepEqual(dateItemsOf({ dates: ["2026"] }), { dates: ["2026"], blank: false });
  assert.deepEqual(dateItemsOf({ dates: ["2026"], blank: true }), { dates: ["2026"], blank: true });
  assert.deepEqual(dateItemsOf({ blank: true }), { dates: [], blank: true });
  assert.deepEqual(dateItemsOf({ dates: [] }), { dates: [], blank: false });
  assert.deepEqual(dateItemsFilter(null), {});
  assert.deepEqual(dateItemsFilter({ dates: ["2026"], blank: false }), { dates: ["2026"] });
  assert.deepEqual(dateItemsFilter({ dates: [], blank: true }), { dates: [], blank: true });
  assert.deepEqual(dateItemsFilter({ dates: [], blank: false }), { dates: [] });
});

test("ticking a year or a month ticks what is inside; ticking everything is no filter", () => {
  const tree = buildDateTree(options, "pt-BR");
  const [y2026, y2027] = tree.years;
  // From no filter, unticking a year leaves the other year and the blank.
  const noYear = toggleDateItems(null, tree, { dates: y2026.dates, blank: false }, false);
  assert.deepEqual(noYear, { dates: ["2027"], blank: true });
  assert.equal(nodeState(selectedLeaves(noYear, tree), y2026), "none");
  assert.equal(nodeState(selectedLeaves(noYear, tree), y2027), "all");
  // Ticking the year again brings no filter back.
  assert.equal(toggleDateItems(noYear, tree, { dates: y2026.dates, blank: false }, true), null);
  // Ticking a month alone from nothing chosen.
  const none = { dates: [], blank: false };
  const march = toggleDateItems(none, tree, { dates: y2026.children[0].dates, blank: false }, true);
  assert.deepEqual(march, { dates: ["2026-03"], blank: false });
  assert.equal(nodeState(selectedLeaves(march, tree), y2026), "some");
  assert.equal(nodeState(selectedLeaves(march, tree), y2026.children[0]), "all");
  assert.equal(nodeState(selectedLeaves(march, tree), y2026.children[1]), "none");
  // Both months of the year become the year.
  const both = toggleDateItems(march, tree, { dates: y2026.children[1].dates, blank: false }, true);
  assert.deepEqual(both, { dates: ["2026"], blank: false });
});

test("unticking a day of a ticked month leaves the other days; ticking it back gives the month again", () => {
  const tree = buildDateTree(options, "pt-BR");
  const march = { dates: ["2026-03"], blank: false };
  const noTenth = toggleDateItems(march, tree, { dates: ["2026-03-10"], blank: false }, false);
  assert.deepEqual(noTenth, { dates: ["2026-03-03", "2026-03-17"], blank: false });
  const month = tree.years[0].children[0];
  assert.equal(nodeState(selectedLeaves(noTenth, tree), month), "some");
  assert.deepEqual(toggleDateItems(noTenth, tree, { dates: ["2026-03-10"], blank: false }, true), { dates: ["2026-03"], blank: false });
  // A whole year ticked loses one day: the months that stay whole stay as months.
  const noDay = toggleDateItems({ dates: ["2026"], blank: false }, tree, { dates: ["2026-04-07"], blank: false }, false);
  assert.deepEqual(noDay, { dates: ["2026-03"], blank: false });
  // Unticking the only day of a month and a day under no filter at all.
  assert.deepEqual(toggleDateItems(null, tree, { dates: ["2027-01-05"], blank: false }, false), { dates: ["2026"], blank: true });
});

test("the blank is an item of its own", () => {
  const tree = buildDateTree(options, "pt-BR");
  assert.deepEqual(toggleDateItems(null, tree, { dates: [], blank: true }, false), { dates: ["2026", "2027"], blank: false });
  assert.deepEqual(toggleDateItems({ dates: [], blank: false }, tree, { dates: [], blank: true }, true), { dates: [], blank: true });
  assert.equal(toggleDateItems({ dates: ["2026", "2027"], blank: false }, tree, { dates: [], blank: true }, true), null);
  // The blank alone chooses no date.
  assert.equal(selectedLeaves({ dates: [], blank: true }, tree).size, 0);
  assert.equal(selectedLeaves(null, tree).size, 5);
});

test("an item the list does not show stays in the filter, as the rows left out by the other filters may come back", () => {
  const tree = buildDateTree(options, "pt-BR");
  const kept = toggleDateItems({ dates: ["2025", "2026-03-10"], blank: false }, tree, { dates: ["2027-01-05"], blank: false }, true);
  assert.deepEqual(kept, { dates: ["2025", "2026-03-10", "2027"], blank: false });
  // Ticking everything the list shows is still no filter only when nothing else is chosen outside it.
  assert.equal(toggleDateItems({ dates: ["2026"], blank: true }, tree, { dates: ["2027-01-05"], blank: false }, true), null);
});

test("the selection of a search is the dates it lists", () => {
  const tree = buildDateTree(options, "pt-BR");
  const shown = buildDateTree(filterDateOptions(options, "mar", "pt-BR"), "pt-BR");
  assert.deepEqual(shown.leaves, ["2026-03-03", "2026-03-10", "2026-03-17"]);
  const chosen = toggleDateItems({ dates: [], blank: false }, tree, { dates: shown.leaves, blank: false }, true);
  assert.deepEqual(chosen, { dates: ["2026-03"], blank: false });
  // Part of the month: the search by the day (dd/mm) keeps the day, not the month prefix.
  const some = buildDateTree(filterDateOptions(options, "10/03", "pt-BR"), "pt-BR");
  assert.deepEqual(toggleDateItems({ dates: [], blank: false }, tree, { dates: some.leaves, blank: false }, true),
    { dates: ["2026-03-10"], blank: false });
});

test("the options of a column follow the period before it is applied", () => {
  assert.deepEqual(withinPeriod(options, "2026-03-10", "2026-04-07").map(option => option.value), ["2026-03-10", "2026-03-17", "2026-04-07"]);
  assert.deepEqual(withinPeriod(options, "", "2026-03-03").map(option => option.value), ["2026-03-03"]);
  assert.deepEqual(withinPeriod(options, "2027-01-01", "").map(option => option.value), ["2027-01-05"]);
  assert.equal(withinPeriod(options, "", "").length, options.length);
});

test("the button says what is chosen, in the three languages", () => {
  assert.equal(dateTreeLabel(ptBR, {}, "pt-BR"), ptBR.dateTree.allDates);
  assert.equal(dateTreeLabel(en, {}, "en"), "All dates");
  assert.equal(dateTreeLabel(ptBR, { from: "2026-03-01", to: "2026-06-30" }, "pt-BR"), "01/03/2026 – 30/06/2026");
  assert.equal(dateTreeLabel(ptBR, { from: "2026-03-01" }, "pt-BR"), ptBR.dateRange.since("01/03/2026"));
  assert.equal(dateTreeLabel(ptBR, { dates: ["2026-03"] }, "pt-BR").toLowerCase().startsWith("mar"), true);
  assert.equal(dateTreeLabel(en, { dates: ["2026"] }, "en"), "2026");
  assert.equal(dateTreeLabel(en, { dates: ["2026-03-10"] }, "en"), "10/03/2026");
  assert.equal(dateTreeLabel(en, { dates: ["2026", "2027"] }, "en"), "2 items");
  assert.equal(dateTreeLabel(ptBR, { dates: ["2026", "2027"], blank: true }, "pt-BR"), "3 itens");
  assert.equal(dateTreeLabel(en, { blank: true }, "en"), en.dateTree.blank);
  assert.equal(dateTreeLabel(en, { dates: [] }, "en"), en.dateTree.noneChosen);
  assert.equal(dateTreeLabel(en, { from: "2026-03-01", to: "2026-03-31", dates: ["2026-03-10", "2026-03-17"] }, "en"),
    "01/03/2026 – 31/03/2026 · 2 items");
  assert.equal(dateTreeLabel(zhCN, { dates: ["2026", "2027"] }, "zh-CN"), zhCN.dateTree.items(2));
});

test("o calendário do filtro de data pode ser minimizado para dar mais espaço à lista", async () => {
  for (const messages of [ptBR, en, zhCN]) {
    assert.ok(messages.dateTree.hideCalendar.length > 0);
    assert.ok(messages.dateTree.showCalendar.length > 0);
    assert.notEqual(messages.dateTree.hideCalendar, messages.dateTree.showCalendar);
  }
  const fixed = await readFile(new URL("../components/DateRangeFixed.tsx", import.meta.url), "utf8");
  const tree = await readFile(new URL("../components/DateTreeFilter.tsx", import.meta.url), "utf8");
  // O De/Até continua visível; só o calendário some, e o botão diz o estado com aria-expanded.
  assert.match(fixed, /calendarOpen = true, onToggleCalendar/u);
  assert.match(fixed, /\{calendarOpen && <div className="date-range-calendar">/u);
  assert.match(fixed, /aria-expanded=\{calendarOpen\}/u);
  assert.match(fixed, /calendarOpen \? m\.dateTree\.hideCalendar : m\.dateTree\.showCalendar/u);
  // O painel passa o estado e dá o espaço liberado à lista (classe is-compact no corpo).
  assert.match(tree, /calendarOpen=\{calendarOpen\} onToggleCalendar=\{\(\) => setCalendarOpen\(!calendarOpen\)\}/u);
  assert.match(tree, /date-range-body\$\{calendarOpen \? "" : " is-compact"\}/u);
});
