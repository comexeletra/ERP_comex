/**
 * Dates of the fixed period (De/Até) of the date filters (components/DateRangeFixed.tsx): the check of a date, the month view of the
 * calendar and how its selection grows. The relative periods and shortcuts of the older picker are gone: every screen has the date
 * tree (docs/PLANO_FILTRO_DATA_HIERARQUICO.md).
 */

const isoDate = /^\d{4}-\d{2}-\d{2}$/u;
export const isIsoDate = (value: string) => isoDate.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const toDate = (value: string) => new Date(`${value}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const fromParts = (year: number, month: number, day: number) => toIso(new Date(Date.UTC(year, month, day)));

export function formatDateRangeDay(value: string, locale: string): string {
  return isIsoDate(value) ? new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(toDate(value)) : "";
}

/** Days of the month view, Sunday first, in whole weeks; days of the neighbour months are marked. */
export function calendarWeeks(year: number, month: number): { date: string; inMonth: boolean }[][] {
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = Math.ceil((first.getUTCDay() + days) / 7) * 7;
  const weeks: { date: string; inMonth: boolean }[][] = [];
  for (let index = 0; index < cells; index += 1) {
    const date = fromParts(year, month, index - first.getUTCDay() + 1);
    if (index % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1].push({ date, inMonth: toDate(date).getUTCMonth() === ((month % 12) + 12) % 12 });
  }
  return weeks;
}

/** Next selection of the calendar: the first click starts a period, the second closes it (in either order). */
export function pickCalendarDay(range: { from: string; to: string }, day: string): { from: string; to: string } {
  if (!range.from || range.to) return { from: day, to: "" };
  return day < range.from ? { from: day, to: range.from } : { from: range.from, to: day };
}
