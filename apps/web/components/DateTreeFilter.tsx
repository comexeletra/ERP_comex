"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { isIsoDate } from "../lib/date-range";
import { buildDateTree, dateItemsFilter, dateItemsOf, dateTreeLabel, filterDateOptions, nodeState, selectedLeaves, toggleDateItems,
  withinPeriod, type DateItemsFilter, type DateNode, type DateOption } from "../lib/date-tree";
import DateRangeFixed from "./DateRangeFixed";
import { useI18n } from "./I18nProvider";

type Fixed = { from: string; to: string };
/** One literal per level, so the stylesheet test finds each class. */
const levelClass = { year: "date-tree-item is-year", month: "date-tree-item is-month", day: "date-tree-item is-day" } as const;
const fixedOf = (value: DateItemsFilter): Fixed => ({ from: value.from ?? "", to: value.to ?? "" });

/**
 * Date filter of a column (docs/PLANO_FILTRO_DATA_HIERARQUICO.md): the fixed period De/Até and the dates the rows have, in a
 * Year > Month > Day tree with a search. Ticking a year or a month ticks what is inside it; the blank is an item of its own.
 * The period and the items add up. The tree already follows the period typed in the panel; nothing is applied until Apply.
 */
export default function DateTreeFilter({ value, options, today, ariaLabel, onApply }: {
  value: DateItemsFilter; options: readonly DateOption[] | undefined; today: string; ariaLabel: string;
  onApply: (next: DateItemsFilter) => void;
}) {
  const { m, locale } = useI18n();
  const t = m.dateTree;
  const [open, setOpen] = useState(false);
  const [fixed, setFixed] = useState<Fixed>(fixedOf(value));
  const [items, setItems] = useState(dateItemsOf(value));
  const [calendarOpen, setCalendarOpen] = useState(true);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [position, setPosition] = useState({ top: 0, left: 0, width: 380, maxHeight: 620 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const allRef = useRef<HTMLInputElement>(null);

  // The tree of the dates inside De/Até (the list of the API already follows the applied period), and the part of it the search shows.
  const inPeriod = useMemo(() => withinPeriod(options ?? [], isIsoDate(fixed.from) ? fixed.from : "", isIsoDate(fixed.to) ? fixed.to : ""),
    [options, fixed]);
  const tree = useMemo(() => buildDateTree(inPeriod, locale), [inPeriod, locale]);
  const shown = useMemo(() => query.trim() ? buildDateTree(filterDateOptions(inPeriod, query, locale), locale) : tree, [inPeriod, query, locale, tree]);
  const selected = useMemo(() => selectedLeaves(items, tree), [items, tree]);
  const blankShown = !query.trim() && tree.blankCount > 0;
  const blankChosen = items ? items.blank : true;
  const shownChosen = shown.leaves.filter(date => selected.has(date)).length + (blankShown && blankChosen ? 1 : 0);
  const shownTotal = shown.leaves.length + (blankShown ? 1 : 0);
  const allState = shownChosen === 0 ? "none" : shownChosen === shownTotal ? "all" : "some";
  const valid = (!fixed.from || isIsoDate(fixed.from)) && (!fixed.to || isIsoDate(fixed.to)) && (!fixed.from || !fixed.to || fixed.from <= fixed.to);

  useEffect(() => { if (allRef.current) allRef.current.indeterminate = allState === "some"; });

  function show() {
    setFixed(fixedOf(value)); setItems(dateItemsOf(value)); setQuery(""); setExpanded(new Set());
    const bounds = triggerRef.current?.getBoundingClientRect();
    if (bounds) {
      const width = Math.min(380, window.innerWidth - 16);
      const below = window.innerHeight - bounds.bottom - 12;
      const above = bounds.top - 12;
      const placeBelow = below >= 420 || below >= above;
      const maxHeight = Math.max(240, Math.min(680, placeBelow ? below : above));
      setPosition({ width, maxHeight, left: Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8)),
        top: placeBelow ? bounds.bottom + 4 : Math.max(8, bounds.top - maxHeight - 4) });
    }
    setOpen(true);
  }
  function close() {
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!triggerRef.current?.contains(event.target as Node) && !panelRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnResize = () => setOpen(false);
    const closeOnPageScroll = (event: Event) => { if (!panelRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", closeOnResize);
    window.addEventListener("scroll", closeOnPageScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", closeOnResize);
      window.removeEventListener("scroll", closeOnPageScroll, true);
    };
  }, [open]);

  function apply() {
    if (!valid) return;
    onApply({ ...fixed.from ? { from: fixed.from } : {}, ...fixed.to ? { to: fixed.to } : {}, ...dateItemsFilter(items) });
    close();
  }
  const tick = (dates: readonly string[], blank: boolean, checked: boolean) =>
    setItems(toggleDateItems(items, tree, { dates, blank }, checked));
  const isOpen = (node: DateNode) => Boolean(query.trim()) || expanded.has(node.key);
  function toggleOpen(node: DateNode) {
    const next = new Set(expanded);
    if (next.has(node.key)) next.delete(node.key); else next.add(node.key);
    setExpanded(next);
  }

  // Esc closes. In the search and in the tree the arrows move between the boxes, Right opens a level and Left closes it.
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    const active = document.activeElement as HTMLInputElement | null;
    if (!active || (active !== searchRef.current && !treeRef.current?.contains(active))) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const boxes = [searchRef.current, ...(treeRef.current?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])];
      const index = boxes.indexOf(active);
      const next = boxes[Math.max(0, Math.min(boxes.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) { event.preventDefault(); next.focus(); }
      return;
    }
    const key = active.dataset.node;
    const node = key ? [...shown.years, ...shown.years.flatMap(year => year.children)].find(item => item.key === key) : undefined;
    if (!node || query.trim() || node.level === "day") return;
    if ((event.key === "ArrowRight" && !expanded.has(key as string)) || (event.key === "ArrowLeft" && expanded.has(key as string))) {
      event.preventDefault(); toggleOpen(node);
    }
  }

  const checkbox = (state: "all" | "some" | "none", label: string, onChange: (checked: boolean) => void, node?: string) =>
    <input type="checkbox" aria-label={label} data-node={node} checked={state === "all"} onChange={event => onChange(event.target.checked)}
      ref={element => { if (element) element.indeterminate = state === "some"; }} />;

  function renderNode(node: DateNode) {
    const state = nodeState(selected, node);
    const leaf = node.level === "day";
    const opened = !leaf && isOpen(node);
    const label = leaf ? node.label : node.level === "month" ? `${node.label} ${node.key.slice(0, 4)}` : node.label;
    return <li key={node.key} role="treeitem" aria-selected={state === "all"} aria-expanded={leaf ? undefined : opened} className={levelClass[node.level]}>
      <div className="date-tree-row">
        {leaf ? <span className="date-tree-toggle" aria-hidden="true" />
          : <button type="button" className="date-tree-toggle" tabIndex={-1} aria-label={opened ? t.collapse(label) : t.expand(label)}
            aria-expanded={opened} disabled={Boolean(query.trim())} onClick={() => toggleOpen(node)}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
              strokeLinecap="round" strokeLinejoin="round" className={opened ? "is-open" : undefined}><path d="m9 6 6 6-6 6" /></svg>
          </button>}
        <label className="multi-select-option date-tree-label">
          {checkbox(state, label, checked => tick(node.dates, false, checked), node.key)}
          <span className="date-tree-name">{node.label}</span>
          <span className="date-tree-count">{node.count}</span>
        </label>
      </div>
      {opened && node.children.length > 0 && <ul role="group" className="date-tree-group">{node.children.map(renderNode)}</ul>}
    </li>;
  }

  return <div className="date-range-filter">
    <button type="button" className="date-range-trigger" ref={triggerRef} aria-haspopup="dialog" aria-expanded={open}
      aria-label={m.dateRange.dialog(ariaLabel)} onClick={() => (open ? setOpen(false) : show())}>
      <span>{dateTreeLabel(m, value, locale)}</span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && typeof document !== "undefined" && createPortal(<div className="date-range-panel" role="dialog" aria-label={ariaLabel}
      tabIndex={-1} ref={panelRef} onKeyDown={handleKeyDown}
      style={{ top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}>
      <div className={`date-range-body${calendarOpen ? "" : " is-compact"}`}>
        <DateRangeFixed value={fixed} today={today} onChange={setFixed}
          calendarOpen={calendarOpen} onToggleCalendar={() => setCalendarOpen(!calendarOpen)} />
        <input type="search" className="date-tree-search" ref={searchRef} aria-label={t.search} placeholder={t.searchPlaceholder}
          autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
        <div className="date-tree" ref={treeRef} role="tree" aria-label={t.treeLabel(ariaLabel)}>
          {shownTotal > 0 && <label className="multi-select-option multi-select-all">
            <input type="checkbox" ref={allRef} checked={allState === "all"}
              onChange={event => tick(shown.leaves, blankShown, event.target.checked)} />
            <span>{query.trim() ? t.selectResults : t.selectAll}</span>
          </label>}
          <ul role="group" className="date-tree-group">
            {shown.years.map(renderNode)}
            {blankShown && <li role="treeitem" aria-selected={blankChosen} className="date-tree-item is-blank">
              <div className="date-tree-row">
                <span className="date-tree-toggle" aria-hidden="true" />
                <label className="multi-select-option date-tree-label">
                  <input type="checkbox" aria-label={t.blank} checked={blankChosen} onChange={event => tick([], true, event.target.checked)} />
                  <span className="date-tree-name">{t.blank}</span>
                  <span className="date-tree-count">{tree.blankCount}</span>
                </label>
              </div>
            </li>}
          </ul>
          {shownTotal === 0 && <p className="searchable-select-empty">{t.noDates}</p>}
        </div>
      </div>
      <div className="date-range-footer">
        <span />
        <div className="button-row">
          <button type="button" className="button secondary" onClick={close}>{m.dateRange.cancel}</button>
          <button type="button" className="button" disabled={!valid} onClick={apply}>{m.dateRange.apply}</button>
        </div>
      </div>
    </div>, document.body)}
  </div>;
}
