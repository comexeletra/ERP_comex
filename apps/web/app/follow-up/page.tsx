"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import ColumnFilterPopover, { columnFilterPosition, type FilterPosition } from "../../components/ColumnFilterPopover";
import { getMessages, useI18n } from "../../components/I18nProvider";
import PageHeader from "../../components/PageHeader";
import { SearchableSelect } from "../../components/SearchableSelect";
import { Tooltip } from "../../components/Tooltip";
import { useDebouncedValue } from "../../components/useDebouncedValue";
import { apiFetch } from "../../lib/api";
import { activeColumnFilters, hasColumnFilter, readColumnFilters, withColumnFilter, type ColumnFilter,
  type ColumnFilters, type ColumnSort } from "../../lib/column-filters";
import { formatUsDate } from "../../lib/date-format";
import { FOLLOW_UP_SHEETS, followUpRowsQuery, followUpValuesQuery, readFollowUpView, type FollowUpCellType,
  type FollowUpResult, type FollowUpRow, type FollowUpSheet, type FollowUpView } from "../../lib/follow-up";
import { formatCount } from "../../lib/format-count";

type Importer = { code: string };

const fetchDelayMs = 250;
const initialView: FollowUpView = { sheet: "pre", importer: "", search: "", filters: {}, sort: null, page: 1 };

const displayValue = (value: string | null, type: FollowUpCellType | undefined) =>
  value === null ? "" : type === "date" ? formatUsDate(value) : value;
const withActiveFilters = (view: FollowUpView): FollowUpView => ({ ...view, filters: activeColumnFilters(view.filters) });

/**
 * Live Follow Up: the current platform data in the layout of the Follow Up spreadsheet, with the column filters of the
 * source audit grid. The API calculates every row and filters, sorts and pages them (docs/PLANO_FOLLOW_UP_VIVO.md).
 */
export default function FollowUpPage() {
  const { m } = useI18n();
  const t = m.followUp;
  const s = m.sourceAudit;
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<FollowUpView>(initialView);
  const [draft, setDraft] = useState({ importer: "", search: "" });
  const [draftFilters, setDraftFilters] = useState<ColumnFilters>({});
  const [draftSort, setDraftSort] = useState<ColumnSort>(null);
  const [importers, setImporters] = useState<Importer[]>([]);
  const [result, setResult] = useState<FollowUpResult>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [activeColumn, setActiveColumn] = useState<string>();
  const [filterPosition, setFilterPosition] = useState<FilterPosition>();
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sheetTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = readFollowUpView(params, readColumnFilters(params.get("filters")));
    setView(state);
    setDraft({ importer: state.importer, search: state.search });
    setDraftFilters(state.filters); setDraftSort(state.sort);
    setReady(true);
    apiFetch("/api/v1/importers", { cache: "no-store" }).then(async response => {
      if (!response.ok) return;
      setImporters((await response.json() as { items: Importer[] }).items);
    }).catch(() => undefined);
  }, []);

  // Every request calculates all the rows: a burst of clicks settles into one.
  const query = useDebouncedValue(ready ? followUpRowsQuery(withActiveFilters(view)).toString() : "", fetchDelayMs);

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

  function show(next: FollowUpView) {
    setView(next);
    window.history.replaceState(null, "", `/follow-up?${followUpRowsQuery(withActiveFilters(next))}`);
  }
  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    show({ ...view, importer: draft.importer, search: draft.search.trim(), filters: draftFilters, sort: draftSort, page: 1 });
  }
  function clearFilters() {
    setDraft({ importer: "", search: "" }); setDraftFilters({}); setDraftSort(null);
    show({ ...initialView, sheet: view.sheet });
  }
  function changeSheet(sheet: FollowUpSheet) {
    if (sheet === view.sheet) return;
    // The columns differ between the sheets, so their filters and sort do not carry over.
    setDraftFilters({}); setDraftSort(null); setResult(undefined);
    show({ ...view, sheet, filters: {}, sort: null, page: 1 });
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
  function openColumnFilter(column: string, event: MouseEvent<HTMLButtonElement>) {
    filterTriggerRef.current = event.currentTarget;
    setFilterPosition(columnFilterPosition(event.currentTarget)); setActiveColumn(column);
  }
  const closeColumnFilter = useCallback((restoreFocus = true) => {
    setActiveColumn(undefined);
    if (restoreFocus) filterTriggerRef.current?.focus();
  }, []);
  function applyColumnFilter() {
    show({ ...view, filters: draftFilters, sort: draftSort, page: 1 });
    setActiveColumn(undefined);
  }

  const columns = result?.sheet === view.sheet ? result.columns : [];
  const types = useMemo(() => new Map(columns.map(column => [column.key, column.type])), [columns]);
  const headers = useMemo(() => new Map(columns.map(column => [column.key, column.header])), [columns]);
  const activeFilterCount = Object.values(view.filters).filter(hasColumnFilter).length;
  const pages = result ? Math.ceil(result.totalCount / result.pageSize) : 0;

  function record(row: FollowUpRow) {
    if (view.sheet === "post") {
      const ip = row.cells.B ?? "";
      return row.processId ? <Link href={`/processes/${row.processId}`} aria-label={t.openIp(ip)}>{ip}</Link> : ip;
    }
    const po = row.cells.N ?? "";
    const ip = row.cells.AB ?? "";
    return <span className="follow-up-record">
      {row.purchaseOrderId ? <Link href={`/purchase-orders/${row.purchaseOrderId}`} aria-label={t.openPo(po)}>{po}</Link> : po}
      {" · "}{row.cells.T ?? ""}
      <small>{row.processId ? <Link href={`/processes/${row.processId}`} aria-label={t.openIp(ip)}>{ip}</Link> : t.withoutIp}</small>
    </span>;
  }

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
      <section className="card source-audit-controls">
        <form className="source-audit-filter follow-up-filter" onSubmit={applyFilters}>
          <label>{m.processDirectory.importer}<SearchableSelect ariaLabel={m.processDirectory.importer} placeholder={s.allInScope}
            value={draft.importer} onChange={importer => setDraft(value => ({ ...value, importer }))}
            options={importers.map(importer => ({ value: importer.code, label: importer.code }))} /></label>
          <label>{s.search}<input value={draft.search} placeholder={s.searchPlaceholder}
            onChange={event => setDraft(value => ({ ...value, search: event.target.value }))} /></label>
          <button className="button" type="submit">{m.productLines.apply}</button>
          <button className="button secondary" type="button" onClick={clearFilters}>{m.processDirectory.clear}</button>
        </form>
        <p className="muted source-filter-hint">{s.filterHint(activeFilterCount)}</p>
      </section>

      <section className="card source-audit-grid-card" aria-live="polite">
        {loading && <p role="status">{t.loading}</p>}
        {error && <div className="notice error" role="alert"><p>{error}</p>
          <button className="button" onClick={() => setRetry(value => value + 1)}>{m.common.retry}</button></div>}
        {!loading && !error && result && <>
          <div className="source-grid-toolbar">
            <p>{s.showingBefore}<strong>{formatCount(result.items.length ? (result.page - 1) * result.pageSize + 1 : 0)}-{formatCount((result.page - 1) * result.pageSize + result.items.length)}</strong>{s.showingOf}<strong>{formatCount(result.totalCount)}</strong>{s.showingAfter}</p>
          </div>
          {result.items.length === 0 ? <p>{s.none}</p> :
            <div className="source-grid-scroll" role="region" aria-label={t.gridAria} tabIndex={0}>
              <table className="source-grid">
                <thead>
                  <tr className="source-grid-head">
                    <th className="source-pin follow-up-pin" scope="col">{t.record}</th>
                    {columns.map(column => <Tooltip key={column.key}
                      content={column.calculated ? `${s.excelColumn(column.key, column.header)} · ${t.calculated}` : s.excelColumn(column.key, column.header)}>
                      <th scope="col">
                        <span className="source-excel-col">{column.key}{column.calculated ? " · ƒ" : ""}</span>{column.header}
                        {view.sort?.column === column.key && <span className="source-sort-indicator"
                          aria-label={view.sort.direction === "asc" ? s.ascending : s.descending}>{view.sort.direction === "asc" ? " ▲" : " ▼"}</span>}
                      </th>
                    </Tooltip>)}
                  </tr>
                  <tr className="source-grid-filters">
                    <th className="source-pin follow-up-pin"><span className="sr-only">{t.noRecordFilter}</span></th>
                    {columns.map(column => <th key={column.key}>
                      <button type="button" className={hasColumnFilter(view.filters[column.key]) ? "source-filter-trigger active" : "source-filter-trigger"}
                        aria-label={s.openFilter(column.key, column.header)} aria-expanded={activeColumn === column.key}
                        onClick={event => openColumnFilter(column.key, event)}>
                        <span aria-hidden="true">▼</span> {s.filter}{hasColumnFilter(view.filters[column.key]) ? " ·" : ""}
                      </button>
                    </th>)}
                  </tr>
                </thead>
                <tbody>{result.items.map(row => <tr key={row.id}>
                  <td className="source-pin follow-up-pin">{record(row)}</td>
                  {columns.map(column => {
                    const value = displayValue(row.cells[column.key] ?? null, column.type);
                    return <Tooltip key={column.key} content={value}><td>{value}</td></Tooltip>;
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

    {activeColumn && filterPosition && <ColumnFilterPopover key={activeColumn} column={activeColumn}
      header={headers.get(activeColumn) ?? ""} position={filterPosition} filter={draftFilters[activeColumn]} sort={draftSort}
      valuesUrl={valueSearch => `/api/v1/follow-up/column-values?${followUpValuesQuery(withActiveFilters(view), activeColumn, valueSearch)}`}
      formatValue={value => displayValue(value, types.get(activeColumn))}
      onFilterChange={(filter: ColumnFilter) => setDraftFilters(current => withColumnFilter(current, activeColumn, filter))}
      onSortChange={setDraftSort}
      onClear={() => setDraftFilters(current => { const next = { ...current }; delete next[activeColumn]; return next; })}
      onApply={applyColumnFilter} onClose={closeColumnFilter} />}
  </main>;
}
