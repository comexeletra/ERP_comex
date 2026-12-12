/**
 * Spreadsheet-like column filters of the wide grids (source audit and live Follow Up): per column, a text part and
 * the chosen (or excluded) values, and for a date column the period `from`/`to` (ISO dates, both ends included). The
 * API applies them with AND; a filter without text, values nor period is no filter.
 */
export type ColumnFilter = { text?: string; values?: string[]; exclude?: boolean; from?: string; to?: string;
  /** Year, month or day prefixes chosen in the date tree (lib/date-tree.ts) and, with `blank`, the rows without date. */
  dates?: string[]; blank?: boolean };
export type ColumnFilters = Record<string, ColumnFilter>;
export type ColumnSort = { column: string; direction: "asc" | "desc" } | null;

/** At most this many values can be chosen in one column, the API limit. */
export const COLUMN_FILTER_VALUE_LIMIT = 100;

const isoDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value);
const datePrefix = (value: unknown): value is string => typeof value === "string" && /^\d{4}(-(0[1-9]|1[0-2])(-\d{2})?)?$/u.test(value);

/** The filters kept in the address; a plain string is the text filter of an older link. Anything else is dropped. */
export function readColumnFilters(raw: string | null): ColumnFilters {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([column, value]) => {
      if (typeof value === "string") return [[column, { text: value }]];
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const filter = value as Partial<ColumnFilter>;
      return [[column, {
        ...(typeof filter.text === "string" ? { text: filter.text } : {}),
        ...(Array.isArray(filter.values) && filter.values.every(item => typeof item === "string") ? { values: filter.values } : {}),
        ...(typeof filter.exclude === "boolean" ? { exclude: filter.exclude } : {}),
        ...(isoDate(filter.from) ? { from: filter.from } : {}),
        ...(isoDate(filter.to) ? { to: filter.to } : {}),
        ...(Array.isArray(filter.dates) && filter.dates.every(datePrefix) ? { dates: filter.dates } : {}),
        ...(filter.blank === true ? { blank: true } : {}),
      }]];
    }));
  } catch { return {}; }
}

export function hasColumnFilter(filter: ColumnFilter | undefined): boolean {
  return Boolean(filter?.text?.trim()) || filter?.values !== undefined || Boolean(filter?.from) || Boolean(filter?.to)
    || filter?.dates !== undefined || filter?.blank === true;
}

/** Only the columns with a filter, as the API receives them. */
export function activeColumnFilters(filters: ColumnFilters): ColumnFilters {
  return Object.fromEntries(Object.entries(filters).filter(([, filter]) => hasColumnFilter(filter)));
}

/** Whether a value is ticked in the list: every value without a values filter. */
export function selectedOption(filter: ColumnFilter | undefined, value: string): boolean {
  if (filter?.values === undefined) return true;
  const found = filter.values.includes(value);
  return filter.exclude ? !found : found;
}

/**
 * The filter after ticking or unticking a value. Unticking with every value ticked excludes that value, so the
 * values the list does not show stay in; ticking the last excluded value brings every value back.
 */
export function toggleColumnValue(current: ColumnFilter, value: string, checked: boolean): ColumnFilter {
  if (current.values === undefined) return checked ? current : { ...current, values: [value], exclude: true };
  const values = new Set(current.values);
  if (current.exclude) { if (checked) values.delete(value); else values.add(value); }
  else if (checked) values.add(value);
  else values.delete(value);
  return { ...current, values: [...values], exclude: current.exclude ?? false };
}

/** The filters with `column` replaced; a filter left without text, values nor period is removed. */
export function withColumnFilter(filters: ColumnFilters, column: string, filter: ColumnFilter): ColumnFilters {
  const next = { ...filters };
  if (!hasColumnFilter(filter)) delete next[column];
  else next[column] = filter;
  return next;
}
