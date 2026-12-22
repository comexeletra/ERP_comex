import assert from "node:assert/strict";
import test from "node:test";
import { calendarWeeks, formatDateRangeDay, isIsoDate, pickCalendarDay } from "../lib/date-range.ts";

test("the calendar shows whole weeks from Sunday and picks a period in two clicks", () => {
  const may = calendarWeeks(2022, 4);
  assert.equal(may.length, 5);
  assert.deepEqual(may[0][0], { date: "2022-05-01", inMonth: true });
  assert.deepEqual(may[4][6], { date: "2022-06-04", inMonth: false });
  const february = calendarWeeks(2026, 1);
  assert.deepEqual(february[0][0], { date: "2026-02-01", inMonth: true });
  assert.ok(february.every(week => week.length === 7));
  const august = calendarWeeks(2026, 7);
  assert.deepEqual(august[0][0], { date: "2026-07-26", inMonth: false });
  assert.equal(august.length, 6);
  let range = pickCalendarDay({ from: "", to: "" }, "2026-05-10");
  assert.deepEqual(range, { from: "2026-05-10", to: "" });
  range = pickCalendarDay(range, "2026-05-03");
  assert.deepEqual(range, { from: "2026-05-03", to: "2026-05-10" });
  assert.deepEqual(pickCalendarDay(range, "2026-05-20"), { from: "2026-05-20", to: "" });
});

test("a date is checked and shown in the language of the screen", () => {
  assert.equal(isIsoDate("2026-02-28"), true);
  for (const value of ["", "28/02/2026", "2026-13-01", "2026-2-1"]) assert.equal(isIsoDate(value), false, value);
  // dd/mm/yyyy in every language (spec 2026-12-22-datas-dd-mm-aaaa).
  assert.equal(formatDateRangeDay("2026-04-01"), "01/04/2026");
  assert.equal(formatDateRangeDay("2026-12-31"), "31/12/2026");
  assert.equal(formatDateRangeDay("not a date"), "");
});
