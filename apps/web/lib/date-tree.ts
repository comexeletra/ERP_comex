import type { Messages } from "./i18n/pt-BR";

/**
 * The date filter of a column (docs/PLANO_FILTRO_DATA_HIERARQUICO.md): the dates the rows have, grouped in Year > Month > Day,
 * and the items chosen in that tree. The filter keeps the choice as prefixes (`2026`, `2026-03`, `2026-03-10`) plus the blank
 * item, so a year ticked stays a year in the address and in the API query.
 */
export type DateOption = { value: string; rowCount: number };
export type DateNode = {
  /** `2026`, `2026-03` or `2026-03-10`: the prefix the filter keeps when the node is ticked. */
  key: string; level: "year" | "month" | "day"; label: string; count: number;
  /** The dates (days) under the node, in order. */
  dates: string[]; children: DateNode[];
};
export type DateTree = { years: DateNode[]; blankCount: number; leaves: string[] };
/** The chosen items; null is no filter (every date and the blank). */
export type DateItems = { dates: string[]; blank: boolean } | null;
/** The part of a column filter that holds the items. */
export type DateItemsFilter = { dates?: string[]; blank?: boolean; from?: string; to?: string };

const isoDay = /^\d{4}-\d{2}-\d{2}$/u;
/** MM/DD/YYYY, the date of the tables of the platform. */
const usDay = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLocaleLowerCase();

const monthFormats = new Map<string, Intl.DateTimeFormat>();
function monthName(locale: string, year: number, month: number): string {
  let format = monthFormats.get(locale);
  // Chinese months are written 3月, not 三月.
  if (!format) { format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: locale.startsWith("zh") ? "numeric" : "long" }); monthFormats.set(locale, format); }
  return format.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** The dates of the options grouped by year, month and day; the options that are no date, but the blank, are left out. */
export function buildDateTree(options: readonly DateOption[], locale: string): DateTree {
  const years: DateNode[] = [];
  let blankCount = 0;
  const leaves: string[] = [];
  for (const { value, rowCount } of [...options].sort((a, b) => a.value.localeCompare(b.value))) {
    if (value === "") { blankCount += rowCount; continue; }
    if (!isoDay.test(value)) continue;
    const yearKey = value.slice(0, 4); const monthKey = value.slice(0, 7);
    let year = years.at(-1);
    if (year?.key !== yearKey) { year = { key: yearKey, level: "year", label: yearKey, count: 0, dates: [], children: [] }; years.push(year); }
    let month = year.children.at(-1);
    if (month?.key !== monthKey) {
      month = { key: monthKey, level: "month", label: monthName(locale, Number(yearKey), Number(value.slice(5, 7))), count: 0, dates: [], children: [] };
      year.children.push(month);
    }
    month.children.push({ key: value, level: "day", label: usDay(value), count: rowCount, dates: [value], children: [] });
    for (const node of [year, month]) { node.count += rowCount; node.dates.push(value); }
    leaves.push(value);
  }
  return { years, blankCount, leaves };
}

/** What the search text of a date is matched against: the ISO date, the date as the tables show it, the month and year, the month name. */
function searchText(value: string, locale: string): string {
  const us = usDay(value);
  return fold(`${value} ${us} ${us.slice(0, 2)}/${us.slice(6)} ${monthName(locale, Number(value.slice(0, 4)), Number(value.slice(5, 7)))}`);
}

/** The options that match the search (day, month, year, month and year); no text keeps them all and a text drops the blank. */
export function filterDateOptions(options: readonly DateOption[], query: string, locale: string): DateOption[] {
  const needle = fold(query.trim());
  if (!needle) return [...options];
  return options.filter(option => isoDay.test(option.value) && searchText(option.value, locale).includes(needle));
}

/** The options inside De/Até, as the list will be once the period is applied; a row without date is never inside a period. */
export function withinPeriod(options: readonly DateOption[], from: string, to: string): DateOption[] {
  if (!from && !to) return [...options];
  return options.filter(option => isoDay.test(option.value) && (!from || option.value >= from) && (!to || option.value <= to));
}

/** The items of a column filter: no items filter is every date and the blank. */
export function dateItemsOf(filter: DateItemsFilter): DateItems {
  if (filter.dates === undefined && !filter.blank) return null;
  return { dates: filter.dates ? [...filter.dates] : [], blank: Boolean(filter.blank) };
}

/** The items as the part of the column filter the API reads. */
export function dateItemsFilter(items: DateItems): Pick<DateItemsFilter, "dates" | "blank"> {
  if (!items) return {};
  return { dates: items.dates, ...items.blank ? { blank: true as const } : {} };
}

/** The days of the tree that the items choose. */
export function selectedLeaves(items: DateItems, tree: DateTree): Set<string> {
  if (!items) return new Set(tree.leaves);
  return new Set(tree.leaves.filter(date => items.dates.some(prefix => date.startsWith(prefix))));
}

export function nodeState(selected: ReadonlySet<string>, node: DateNode): "all" | "some" | "none" {
  const chosen = node.dates.filter(date => selected.has(date)).length;
  return chosen === 0 ? "none" : chosen === node.dates.length ? "all" : "some";
}

/**
 * The items after ticking or unticking the days (and the blank) of `change`. The choice is written again from the days
 * that are ticked: a whole month becomes the month, and a whole year the year. Items that cover no day of the list (rows
 * the other filters leave out for now) stay as they are.
 */
export function toggleDateItems(items: DateItems, tree: DateTree, change: { dates: readonly string[]; blank: boolean }, checked: boolean): DateItems {
  const selected = selectedLeaves(items, tree);
  for (const date of change.dates) { if (checked) selected.add(date); else selected.delete(date); }
  const blank = change.blank ? checked : items ? items.blank : true;
  const dates = (items?.dates ?? []).filter(prefix => !tree.leaves.some(date => date.startsWith(prefix)));
  for (const year of tree.years) {
    if (nodeState(selected, year) === "all") { dates.push(year.key); continue; }
    for (const month of year.children) {
      if (nodeState(selected, month) === "all") { dates.push(month.key); continue; }
      for (const day of month.children) if (selected.has(day.key)) dates.push(day.key);
    }
  }
  return selected.size === tree.leaves.length && blank && dates.every(prefix => tree.leaves.some(date => date.startsWith(prefix)))
    ? null : { dates, blank };
}

function formatDay(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(new Date(`${value}T00:00:00Z`));
}

/** Text of one chosen prefix: the year, the month and its year, or the day as the tables show it. */
function prefixLabel(prefix: string, locale: string): string {
  if (prefix.length === 10) return usDay(prefix);
  if (prefix.length === 7) return `${monthName(locale, Number(prefix.slice(0, 4)), Number(prefix.slice(5)))} ${prefix.slice(0, 4)}`;
  return prefix;
}

/** Text of the button of the filter: the period, the chosen items or "all dates". */
export function dateTreeLabel(m: Messages, filter: DateItemsFilter, locale: string): string {
  const t = m.dateTree;
  const from = filter.from ? formatDay(filter.from, locale) : ""; const to = filter.to ? formatDay(filter.to, locale) : "";
  const period = from && to ? `${from} – ${to}` : from ? m.dateRange.since(from) : to ? m.dateRange.until(to) : "";
  const items = dateItemsOf(filter);
  const count = items ? items.dates.length + (items.blank ? 1 : 0) : 0;
  const chosen = !items ? "" : count === 0 ? t.noneChosen
    : count === 1 ? (items.blank ? t.blank : prefixLabel(items.dates[0], locale)) : t.items(count);
  return period && chosen ? `${period} · ${chosen}` : period || chosen || t.allDates;
}
