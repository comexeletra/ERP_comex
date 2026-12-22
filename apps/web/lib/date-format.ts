/**
 * Every date of the platform is written dd/mm/yyyy, in every language (docs/superpowers/specs/2026-12-22-datas-dd-mm-aaaa-design.md).
 * Values exchanged with the API and kept in drafts stay ISO (`yyyy-mm-dd`); only what is shown and typed changes.
 */
const dayPattern = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const isoDatePattern = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/u;
const shortDayPattern = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/u;
const isoDay = /^\d{4}-\d{2}-\d{2}$/u;

function isValidCalendarDate(iso: string): boolean {
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === iso;
}

/** `10/02/2026` (also `1/2/2026`) as the ISO date, null when it is not a day that exists. */
export function parseDate(value: string): string | null {
  const match = dayPattern.exec(value.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isValidCalendarDate(iso) ? iso : null;
}

/** An ISO date (or a date-time that starts with one) as dd/mm/yyyy; anything that is no date comes back as it came. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  const iso = isoDatePattern.exec(trimmed);
  if (iso) {
    const date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isValidCalendarDate(date) ? `${iso[3]}/${iso[2]}/${iso[1]}` : value;
  }
  const written = parseDate(trimmed);
  return written ? `${written.slice(8)}/${written.slice(5, 7)}/${written.slice(0, 4)}` : value;
}

/** dd/mm/yyyy hh:mm, in the time zone of the browser or in the one given. */
export function formatDateTime(value: string, timeZone?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}`;
}

/** The text of a date field while it is typed or pasted: digits only, with the bars after the day and the month. */
export function maskDateInput(raw: string): string {
  const text = raw.trim();
  const iso = isoDatePattern.exec(text);
  const short = shortDayPattern.exec(text);
  const digits = iso ? `${iso[3]}${iso[2]}${iso[1]}`
    : short ? `${short[1].padStart(2, "0")}${short[2].padStart(2, "0")}${short[3]}` : text.replace(/\D/gu, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** The stored ISO date as the field shows it; empty for anything that is not a date that exists. */
export function isoToDateInput(iso: string): string {
  return isoDay.test(iso) && isValidCalendarDate(iso) ? `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
}

export type DateInputError = "incomplete" | "invalid" | "before-min" | "after-max";

/**
 * What a date field holds: the ISO value only for a whole date that exists and sits inside min and max; empty text is a valid,
 * empty value (the field's `required` is the form's business), and anything else says why it is not a date yet.
 */
export function parseDateInput(text: string, bounds: { min?: string; max?: string } = {}): { iso: string | null; error: DateInputError | null } {
  if (!text.trim()) return { iso: "", error: null };
  if (!dayPattern.test(text.trim())) return { iso: null, error: "incomplete" };
  const iso = parseDate(text);
  if (!iso) return { iso: null, error: "invalid" };
  if (bounds.min && iso < bounds.min) return { iso: null, error: "before-min" };
  if (bounds.max && iso > bounds.max) return { iso: null, error: "after-max" };
  return { iso, error: null };
}
