import { z } from "zod";

/**
 * The items chosen in the date tree of a filter (docs/PLANO_FILTRO_DATA_HIERARQUICO.md): year, month or day prefixes
 * (`2026`, `2026-03`, `2026-03-10`). The Follow Up keeps them in its column filters; the dashboards read them from the
 * query string and from the body of an export.
 */

/** A real calendar date as YYYY-MM-DD ("2026-02-31" is not one). */
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

/** A year, a month or a day of the tree of a date field. */
export const datePrefix = z.string().regex(/^\d{4}(-(0[1-9]|1[0-2])(-\d{2})?)?$/u)
  .refine(value => value.length < 10 || isoDay.safeParse(value).success);

/** Most items one date filter keeps, the same limit as the column filters of the Follow Up. */
export const DATE_ITEMS_LIMIT = 200;

/**
 * The items of a date field: a key repeated in the query string (a string when it has one) or an array of the body. The
 * field present without a value (`?dateItems=`) is the filter with no item chosen, which keeps no row; absent is no filter.
 */
export const dateItemsParam = z.preprocess(input => {
  const list = typeof input === "string" ? [input] : input;
  return Array.isArray(list) ? list.filter(item => item !== "") : list;
}, z.array(datePrefix).max(DATE_ITEMS_LIMIT).transform(list => [...new Set(list)])).optional();

/** Whether a date is under one of the chosen prefixes. */
export function startsWithAny(value: string, prefixes: readonly string[]): boolean {
  return prefixes.some(prefix => value.startsWith(prefix));
}
