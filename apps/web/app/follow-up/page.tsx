"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import FollowUpFilters from "../../components/FollowUpFilters";
import { getMessages, useI18n } from "../../components/I18nProvider";
import PageHeader from "../../components/PageHeader";
import { Tooltip } from "../../components/Tooltip";
import { useDebouncedValue } from "../../components/useDebouncedValue";
import { apiFetch } from "../../lib/api";
import { activeColumnFilters, readColumnFilters, type ColumnFilters } from "../../lib/column-filters";
import { formatUsDate } from "../../lib/date-format";
import { formatRelativeSpec, parseRelativeSpec, resolveDateRange, type DateRangeValue } from "../../lib/date-range";
import { e2eToday } from "../../lib/e2e-analysis";
import { FOLLOW_UP_FIELDS, FOLLOW_UP_SHEETS, followUpCellLink, followUpOptionsQuery, followUpRowsQuery, followUpUrlQuery,
  nextFollowUpSort, readFollowUpPeriods, readFollowUpRequested, readFollowUpView, withFieldPeriod, withFieldValues, withLegacyImporter, type FollowUpCellType, type FollowUpOptions,
  type FollowUpResult, type FollowUpSheet, type FollowUpView } from "../../lib/follow-up";
import { formatCount } from "../../lib/format-count";
import { effectiveSelection } from "../../lib/multi-select";

const fetchDelayMs = 250;
const initialView: FollowUpView = { sheet: "pre", search: "", filters: {}, sort: null, page: 1 };

/** The relative periods of the address that still name a period field of the sheet, with their dates counted from today. */
function resolvePeriods(sheet: FollowUpSheet, filters: ColumnFilters, periods: Record<string, string>, today: string) {
  let next = filters;
  const kept: Record<string, string> = {};
  for (const [column, spec] of Object.entries(periods)) {
    const relative = parseRelativeSpec(spec);
    if (!relative || !FOLLOW_UP_FIELDS[sheet].some(field => field.kind === "period" && field.column === column)) continue;
    const { from, to } = resolveDateRange({ kind: "relative", ...relative }, today);
    next = withFieldPeriod(next, column, from, to);
    kept[column] = spec;
  }
  return { filters: next, periods: kept };
}

/** Every value of a list checked is the same as none, which keeps the address and the API short. */
function effectiveFilters(filters: ColumnFilters, options: FollowUpOptions | undefined): ColumnFilters {
  let next = filters;
  for (const [column, filter] of Object.entries(filters)) {
    if (!filter.values) continue;
    const known = (options?.columns[column]?.items ?? []).map(item => item.value).filter(Boolean);
    next = withFieldValues(next, column, effectiveSelection(filter.values, known));
  }
  return next;
}

const displayValue = (value: string | null, type: FollowUpCellType | undefined) =>
  value === null ? "" : type === "date" ? formatUsDate(value) : value;
const withActiveFilters = (view: FollowUpView): FollowUpView => ({ ...view, filters: activeColumnFilters(view.filters) });

/**
 * Live Follow Up: the current platform data in the layout of the Follow Up spreadsheet, with a filter block above the
 * table and the sort on the column titles. The API calculates every row and filters, sorts and pages them
 * (docs/PLANO_FOLLOW_UP_VIVO.md, docs/PLANO_FOLLOW_UP_FILTROS.md).
 */
export default function FollowUpPage() {
  const { m } = useI18n();
  const t = m.followUp;
  const s = m.sourceAudit;
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<FollowUpView>(initialView);
  const [draft, setDraft] = useState({ search: "" });
  const [draftFilters, setDraftFilters] = useState<ColumnFilters>({});
  const [periods, setPeriods] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<FollowUpOptions>();
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [result, setResult] = useState<FollowUpResult>();
  // The table is only read after the first filter (docs/PLANO_FOLLOW_UP_FILTROS.md, requirement 13).
  const [requested, setRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const sheetTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const read = readFollowUpView(params, withLegacyImporter(params, readColumnFilters(params.get("filters"))));
    // A relative period from a link counts from today, not from the day the link was made.
    const resolved = resolvePeriods(read.sheet, read.filters, readFollowUpPeriods(params), e2eToday());
    const state = { ...read, filters: resolved.filters };
    setView(state); setPeriods(resolved.periods); setRequested(readFollowUpRequested(params));
    setDraft({ search: state.search });
    setDraftFilters(state.filters);
    setReady(true);
  }, []);

  // Every request calculates all the rows: a burst of clicks settles into one.
  const query = useDebouncedValue(ready && requested ? followUpRowsQuery(withActiveFilters(view)).toString() : "", fetchDelayMs);

  useEffect(() => {
    if (!query) return undefined;
    const controller = new AbortController();
    setLoading(true); setError(undefined);
    apiFetch(`/api/v1/follow-up/rows?${query}`, { signal: controller.signal })
      .then(async response => {
        const text = getMessages();
        if (response.status === 401) throw new Error(text.common.sessionExpired);
        if (response.status === 403) throw new Error(text.followUp.forbidden);
        if (!response.ok) throw new Error(text.followUp.loadFailed);
        return await response.json() as FollowUpResult;
      })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : getMessages().common.unexpectedError); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, retry]);

  // The lists of the filter block come in one request and follow what is being edited in the block, as the filters of a
  // spreadsheet: each list only has the values left by the other fields. The old lists stay until the new ones arrive.
  const optionsQuery = useDebouncedValue(ready ? followUpOptionsQuery(view.sheet,
    { search: draft.search.trim(), filters: activeColumnFilters(draftFilters) }).toString() : "", fetchDelayMs);
  useEffect(() => {
    if (!optionsQuery) return undefined;
    const controller = new AbortController();
    apiFetch(`/api/v1/follow-up/filter-options?${optionsQuery}`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("options");
        return await response.json() as FollowUpOptions;
      })
      .then(data => { if (!controller.signal.aborted) { setOptions(data); setOptionsFailed(false); } })
      .catch(() => { if (!controller.signal.aborted) setOptionsFailed(true); });
    return () => controller.abort();
  }, [optionsQuery, retry]);

  /** Shows the view and, unless `read` is false, reads its table; the address keeps only the sheet while there is no table. */
  function show(next: FollowUpView, nextPeriods = periods, read = true) {
    setView(next); setPeriods(nextPeriods); setRequested(read);
    if (read) setLoading(true); else { setResult(undefined); setError(undefined); setLoading(false); }
    window.history.replaceState(null, "", `/follow-up?${read ? followUpUrlQuery(withActiveFilters(next), nextPeriods)
      : new URLSearchParams({ sheet: next.sheet })}`);
  }
  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filters = effectiveFilters(draftFilters, options);
    setDraftFilters(filters);
    show({ ...view, search: draft.search.trim(), filters, page: 1 });
  }
  function clearFilters() {
    setDraft({ search: "" }); setDraftFilters({});
    show({ ...initialView, sheet: view.sheet }, {}, false);
  }
  function changeSheet(sheet: FollowUpSheet) {
    if (sheet === view.sheet) return;
    // The columns differ between the sheets, so their filters, periods and sort do not carry over.
    setDraftFilters({}); setDraft({ search: "" }); setOptions(undefined); setOptionsFailed(false);
    show({ ...view, sheet, search: "", filters: {}, sort: null, page: 1 }, {}, false);
  }
  // The period picker has its own Apply, so its choice applies at once, keeping the texts and lists being edited.
  function applyPeriod(column: string, value: DateRangeValue) {
    const { from, to } = resolveDateRange(value, e2eToday());
    const others = Object.fromEntries(Object.entries(periods).filter(([key]) => key !== column));
    setDraftFilters(current => withFieldPeriod(current, column, from, to));
    show({ ...view, filters: withFieldPeriod(view.filters, column, from, to), page: 1 },
      value.kind === "relative" ? { ...others, [column]: formatRelativeSpec(value.range, value.excludeOpen) } : others);
  }
  function moveSheetTab(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    const last = FOLLOW_UP_SHEETS.length - 1;
    const next = event.key === "ArrowRight" ? (index + 1) % FOLLOW_UP_SHEETS.length
      : event.key === "ArrowLeft" ? (index + last) % FOLLOW_UP_SHEETS.length
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    sheetTabRefs.current[next]?.focus();
    changeSheet(FOLLOW_UP_SHEETS[next]);
  }
  const columns = useMemo(() => result?.sheet === view.sheet ? result.columns : [], [result, view.sheet]);
  const pages = result ? Math.ceil(result.totalCount / result.pageSize) : 0;

  return <main className="shell shell-wide">
    <PageHeader eyebrow={m.sidebar.groups.operation} title={t.title}>
      <p>{t.intro}</p>
      <p>{t.introCalculated}</p>
    </PageHeader>

    <section className="tabs" role="tablist" aria-label={t.sheets}>
      {FOLLOW_UP_SHEETS.map((sheet, index) => <button key={sheet} ref={element => { sheetTabRefs.current[index] = element; }}
        id={`follow-up-tab-${sheet}`} role="tab" aria-controls="follow-up-panel" aria-selected={view.sheet === sheet}
        tabIndex={view.sheet === sheet ? 0 : -1} className={view.sheet === sheet ? "tab active" : "tab"}
        onClick={() => changeSheet(sheet)} onKeyDown={event => moveSheetTab(index, event)}>
        {t[sheet]}
      </button>)}
    </section>

    <div id="follow-up-panel" role="tabpanel" aria-labelledby={`follow-up-tab-${view.sheet}`} tabIndex={0}>
      <FollowUpFilters sheet={view.sheet} draft={draft} onDraft={setDraft}
        filters={draftFilters} onFilters={setDraftFilters} periods={periods} options={options?.columns} optionsFailed={optionsFailed}
        applied={view} today={e2eToday()} onSubmit={applyFilters} onClear={clearFilters} onPeriod={applyPeriod} />

      <section className="card source-audit-grid-card" aria-live="polite">
        {!requested && <div className="notice" role="status"><p>{t.notRequested}</p><p>{t.notRequestedHint}</p></div>}
        {requested && loading && <p role="status">{t.loading}</p>}
        {requested && error && <div className="notice error" role="alert"><p>{error}</p>
          <button className="button" onClick={() => setRetry(value => value + 1)}>{m.common.retry}</button></div>}
        {requested && !loading && !error && result && <>
          <div className="source-grid-toolbar">
            <p>{s.showingBefore}<strong>{formatCount(result.items.length ? (result.page - 1) * result.pageSize + 1 : 0)}-{formatCount((result.page - 1) * result.pageSize + result.items.length)}</strong>{s.showingOf}<strong>{formatCount(result.totalCount)}</strong>{s.showingAfter}</p>
          </div>
          {result.items.length === 0 ? <p>{s.none}</p> :
            <div className="source-grid-scroll" role="region" aria-label={t.gridAria} tabIndex={0}>
              <table className="source-grid">
                <thead>
                  <tr className="source-grid-head">
                    {columns.map(column => {
                      const sorted = view.sort?.column === column.key ? view.sort.direction : null;
                      return <Tooltip key={column.key}
                        content={column.calculated ? `${s.excelColumn(column.key, column.header)} · ${t.calculated}` : s.excelColumn(column.key, column.header)}>
                        <th scope="col" aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}>
                          <button type="button" className="follow-up-sort" aria-label={t.sortBy(column.key, column.header)}
                            onClick={() => show({ ...view, sort: nextFollowUpSort(view.sort, column.key), page: 1 })}>
                            <span className="source-excel-col">{column.key}{column.calculated ? " · ƒ" : ""}</span>{column.header}
                            {sorted && <span className="source-sort-indicator" aria-hidden="true">{sorted === "asc" ? " ▲" : " ▼"}</span>}
                          </button>
                        </th>
                      </Tooltip>;
                    })}
                  </tr>
                </thead>
                <tbody>{result.items.map(row => <tr key={row.id}>
                  {columns.map(column => {
                    const value = displayValue(row.cells[column.key] ?? null, column.type);
                    const href = followUpCellLink(view.sheet, column.key, row);
                    return <Tooltip key={column.key} content={value}><td>{href
                      ? <Link href={href} aria-label={view.sheet === "pre" && column.key === "N" ? t.openPo(value) : t.openIp(value)}>{value}</Link>
                      : value}</td></Tooltip>;
                  })}
                </tr>)}</tbody>
              </table>
            </div>}
          {pages > 1 && <nav className="pagination" aria-label={t.pages}>
            <button className="button secondary" type="button" disabled={result.page <= 1}
              onClick={() => show({ ...view, page: result.page - 1 })}>{m.common.previous}</button>
            <span>{m.common.pageOf(result.page, pages)}</span>
            <button className="button" type="button" disabled={result.page >= pages}
              onClick={() => show({ ...view, page: result.page + 1 })}>{m.common.next}</button>
          </nav>}
        </>}
      </section>
    </div>

  </main>;
}
