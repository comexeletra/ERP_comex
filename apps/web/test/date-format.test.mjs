import assert from "node:assert/strict";
import test from "node:test";
import { formatDate, formatDateTime, isoToDateInput, maskDateInput, parseDate, parseDateInput } from "../lib/date-format.ts";

// Every date of the platform is written dd/mm/yyyy (docs/superpowers/specs/2026-12-22-datas-dd-mm-aaaa-design.md).

test("formatDate writes an ISO date as dd/mm/yyyy and gives back what is no date", () => {
  assert.equal(formatDate("2026-02-10"), "10/02/2026");
  assert.equal(formatDate("2026-02-10T03:00:00.000Z"), "10/02/2026");
  assert.equal(formatDate("10/02/2026"), "10/02/2026");
  assert.equal(formatDate("1/2/2026"), "01/02/2026");
  assert.equal(formatDate(""), "");
  assert.equal(formatDate(null), "");
  assert.equal(formatDate(undefined), "");
  assert.equal(formatDate("2026-02-31"), "2026-02-31");
  assert.equal(formatDate("not a date"), "not a date");
});

test("formatDateTime writes day, month, year and the time", () => {
  const value = new Date(2026, 1, 10, 14, 30).toISOString();
  assert.equal(formatDateTime(value), "10/02/2026 14:30");
  assert.equal(formatDateTime("nope"), "nope");
});

test("parseDate reads dd/mm/yyyy as an ISO date and refuses a day that does not exist", () => {
  assert.equal(parseDate("10/02/2026"), "2026-02-10");
  assert.equal(parseDate(" 1/2/2026 "), "2026-02-01");
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("02/10"), null);
  assert.equal(parseDate("2026-02-10"), null);
  assert.equal(parseDate(""), null);
});

test("maskDateInput keeps the digits and puts the bars while the date is typed", () => {
  assert.equal(maskDateInput(""), "");
  assert.equal(maskDateInput("1"), "1");
  assert.equal(maskDateInput("10"), "10");
  assert.equal(maskDateInput("100"), "10/0");
  assert.equal(maskDateInput("1002"), "10/02");
  assert.equal(maskDateInput("10022"), "10/02/2");
  assert.equal(maskDateInput("10022026"), "10/02/2026");
  assert.equal(maskDateInput("100220261234"), "10/02/2026");
  assert.equal(maskDateInput("10/02/2026"), "10/02/2026");
  assert.equal(maskDateInput("10-02-2026"), "10/02/2026");
  assert.equal(maskDateInput("10/0"), "10/0");
  // Erasing a bar leaves the digits, not a stuck bar.
  assert.equal(maskDateInput("10/"), "10");
  assert.equal(maskDateInput("ab1c0"), "10");
});

test("maskDateInput turns a pasted ISO date into dd/mm/yyyy", () => {
  assert.equal(maskDateInput("2026-02-10"), "10/02/2026");
  assert.equal(maskDateInput(" 2026-02-10T00:00:00Z"), "10/02/2026");
});

test("maskDateInput pads a pasted date written with one-digit day or month", () => {
  assert.equal(maskDateInput("1/2/2026"), "01/02/2026");
  assert.equal(maskDateInput("9-12-2026"), "09/12/2026");
  assert.equal(maskDateInput("10.02.2026"), "10/02/2026");
});

test("isoToDateInput shows the stored ISO date in the field, empty for anything else", () => {
  assert.equal(isoToDateInput("2026-02-10"), "10/02/2026");
  assert.equal(isoToDateInput(""), "");
  assert.equal(isoToDateInput("2026-13-10"), "");
});

test("parseDateInput gives the ISO value only for a whole, existing date inside min and max", () => {
  assert.deepEqual(parseDateInput(""), { iso: "", error: null });
  assert.deepEqual(parseDateInput("10/02/2026"), { iso: "2026-02-10", error: null });
  assert.deepEqual(parseDateInput("10/02"), { iso: null, error: "incomplete" });
  assert.deepEqual(parseDateInput("31/02/2026"), { iso: null, error: "invalid" });
  assert.deepEqual(parseDateInput("10/13/2026"), { iso: null, error: "invalid" });
  assert.deepEqual(parseDateInput("10/02/2026", { min: "2026-02-11" }), { iso: null, error: "before-min" });
  assert.deepEqual(parseDateInput("10/02/2026", { max: "2026-02-09" }), { iso: null, error: "after-max" });
  assert.deepEqual(parseDateInput("10/02/2026", { min: "2026-02-10", max: "2026-02-10" }), { iso: "2026-02-10", error: null });
  // The min and max of an empty bound are ignored, as the native field does.
  assert.deepEqual(parseDateInput("10/02/2026", { min: "", max: undefined }), { iso: "2026-02-10", error: null });
});
