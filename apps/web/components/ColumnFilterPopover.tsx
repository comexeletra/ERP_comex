"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../lib/api";
import { COLUMN_FILTER_VALUE_LIMIT, selectedOption, toggleColumnValue, type ColumnFilter,
  type ColumnSort } from "../lib/column-filters";
import { formatCount } from "../lib/format-count";
import { getMessages, useI18n } from "./I18nProvider";

type ValueOptions = { items: Array<{ value: string; rowCount: number }>; totalCount: number; hasMore: boolean };
export type FilterPosition = { left: number; top: number };

/** Where the menu opens: under the button, or above it when it does not fit, always inside the window. */
export function columnFilterPosition(button: HTMLElement): FilterPosition {
  const rect = button.getBoundingClientRect();
  const width = Math.min(360, window.innerWidth - 24);
  const height = Math.min(500, window.innerHeight - 24);
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
  const top = rect.bottom + height + 10 < window.innerHeight ? rect.bottom + 6 : Math.max(12, rect.top - height - 6);
  return { left, top };
}

/**
 * Spreadsheet filter menu of one grid column: sort, text part and the list of values with their row counts, which
 * `valuesUrl` returns for the typed search. Changes stay in the draft until Apply; the menu closes on Escape, on the
 * backdrop, when the page scrolls and when the window resizes.
 */
export default function ColumnFilterPopover({ column, header, position, filter, sort, valuesUrl, formatValue,
  onFilterChange, onSortChange, onClear, onApply, onClose }: {
  column: string; header: string; position: FilterPosition; filter: ColumnFilter | undefined; sort: ColumnSort;
  valuesUrl: (valueSearch: string) => string; formatValue: (value: string) => string;
  onFilterChange: (filter: ColumnFilter) => void; onSortChange: (sort: ColumnSort) => void;
  onClear: () => void; onApply: () => void; onClose: (restoreFocus?: boolean) => void;
}) {
  const { m } = useI18n();
  const t = m.sourceAudit;
  const popoverRef = useRef<HTMLElement>(null);
  const [valueSearch, setValueSearch] = useState("");
  const [options, setOptions] = useState<ValueOptions>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const url = valuesUrl(valueSearch);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(undefined);
    const timeout = window.setTimeout(() => {
      apiFetch(url, { signal: controller.signal })
        .then(async response => {
          if (response.status === 401) throw new Error(getMessages().common.sessionExpired);
          if (!response.ok) throw new Error(getMessages().sourceAudit.valuesFailed);
          return await response.json() as ValueOptions;
        })
        .then(data => { if (!controller.signal.aborted) setOptions(data); })
        .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : getMessages().common.unexpectedError); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [url]);

  useEffect(() => {
    const closeOnScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && popoverRef.current?.contains(target)) return;
      onClose(false);
    };
    const closeOnResize = () => onClose();
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnResize);
    return () => {
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [onClose]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key !== "Tab") return;
    const focusable = popoverRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  const items = options?.items ?? [];
  const ascending = sort?.column === column && sort.direction === "asc";
  const descending = sort?.column === column && sort.direction === "desc";
  if (typeof document === "undefined") return null;
  return createPortal(<>
    <button className="source-filter-backdrop" aria-label={t.closeFilter} tabIndex={-1} onClick={() => onClose()} />
    <section ref={popoverRef} className="source-filter-popover" role="dialog" aria-modal="true"
      aria-label={t.columnFilter(column)} onKeyDown={handleKeyDown} style={position}>
      <div className="source-filter-title"><strong>{column} · {header}</strong>
        <button type="button" className="source-filter-close" onClick={() => onClose()} aria-label={t.close}>×</button>
      </div>
      <div className="source-sort-actions" role="group" aria-label={t.sortValues}>
        <button type="button" className={ascending ? "selected" : ""} aria-pressed={ascending}
          onClick={() => onSortChange({ column, direction: "asc" })}>{t.sortAscending}</button>
        <button type="button" className={descending ? "selected" : ""} aria-pressed={descending}
          onClick={() => onSortChange({ column, direction: "desc" })}>{t.sortDescending}</button>
      </div>
      <label className="source-filter-text-label">{t.textFilter}
        <input autoFocus value={filter?.text ?? ""} onChange={event => onFilterChange({ ...filter, text: event.target.value })}
          placeholder={t.textPlaceholder} />
      </label>
      <label className="source-filter-text-label">{t.findValues}
        <input value={valueSearch} onChange={event => setValueSearch(event.target.value)} placeholder={t.findPlaceholder} />
      </label>
      <div className="source-value-actions">
        <button type="button" onClick={() => onFilterChange({ text: filter?.text })}>{t.selectAll}</button>
        <button type="button" onClick={() => onFilterChange({ ...filter, values: [], exclude: false })}>{t.unselectAll}</button>
      </div>
      <div className="source-value-list" aria-live="polite">
        {loading && <p role="status">{t.loadingValues}</p>}
        {error && <p className="source-option-error" role="alert">{error}</p>}
        {!loading && !error && items.length === 0 && <p>{t.noValues}</p>}
        {!loading && !error && items.map(option => {
          const checked = selectedOption(filter, option.value);
          const canAdd = checked || (filter?.values?.length ?? 0) < COLUMN_FILTER_VALUE_LIMIT;
          return <label key={option.value || "__blank__"} className="source-value-option">
            <input type="checkbox" checked={checked} disabled={!canAdd}
              onChange={event => onFilterChange(toggleColumnValue(filter ?? {}, option.value, event.target.checked))} />
            <span>{option.value === "" ? t.blank : formatValue(option.value)}</span>
            <small>{formatCount(option.rowCount)}</small>
          </label>;
        })}
        {options?.hasMore && <p className="source-option-hint">{t.moreValues}</p>}
        {!loading && filter?.values?.length === COLUMN_FILTER_VALUE_LIMIT && <p className="source-option-hint">{t.valueLimit}</p>}
      </div>
      <div className="source-filter-footer">
        <button type="button" className="button secondary" onClick={onClear}>{t.clearColumn}</button>
        <button type="button" className="button" onClick={onApply}>{t.apply}</button>
      </div>
    </section>
  </>, document.body);
}
