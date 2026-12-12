"use client";

import type { FormEvent } from "react";
import type { ColumnFilters } from "../lib/column-filters";
import { dateRangeValue, type DateRangeValue } from "../lib/date-range";
import { FOLLOW_UP_FIELDS, followUpFilterCount, withFieldText, withFieldValues, type FollowUpField, type FollowUpOptions,
  type FollowUpSheet } from "../lib/follow-up";
import DateRangeFilter from "./DateRangeFilter";
import E2eCollapsible from "./E2eCollapsible";
import { useI18n } from "./I18nProvider";
import { MultiSelectFilter } from "./MultiSelectFilter";
import { SearchableSelect } from "./SearchableSelect";

type Draft = { importer: string; search: string };

/**
 * The filter block of the Follow Up (docs/PLANO_FOLLOW_UP_FILTROS.md): the importer, the general search and one field
 * per main column of the sheet. Texts and lists wait for Apply; a period applies at once, as in the Pre-shipment panel.
 * Every field writes the column filter of its column, so the API reads the block as it reads the column filters.
 */
export default function FollowUpFilters({ sheet, importers, draft, onDraft, filters, onFilters, periods, options, optionsFailed,
  applied, today, onSubmit, onClear, onPeriod }: {
  sheet: FollowUpSheet; importers: string[]; draft: Draft; onDraft: (draft: Draft) => void;
  filters: ColumnFilters; onFilters: (filters: ColumnFilters) => void; periods: Record<string, string>;
  options: FollowUpOptions["columns"] | undefined; optionsFailed: boolean;
  /** The applied view: the counter shows what the table is using, not what is being typed. */
  applied: { importer: string; search: string; filters: ColumnFilters };
  today: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClear: () => void;
  onPeriod: (column: string, value: DateRangeValue) => void;
}) {
  const { m } = useI18n();
  const t = m.followUp;
  const d = m.reports.dashboard;
  const s = m.sourceAudit;

  function renderField(field: FollowUpField) {
    const label = t.fields[field.id];
    if (field.kind === "text") {
      return <label key={field.id}>{label}<input value={filters[field.column]?.text ?? ""} placeholder={d.searchPlaceholder}
        maxLength={200} onChange={event => onFilters(withFieldText(filters, field.column, event.target.value))} /></label>;
    }
    if (field.kind === "list") {
      const choices = (options?.[field.column]?.items ?? []).filter(option => option.value !== "")
        .map(option => ({ value: option.value, label: option.value }));
      return <label key={field.id}>{label}<MultiSelectFilter ariaLabel={label} allLabel={d.allOption}
        values={filters[field.column]?.values ?? []} options={choices}
        onChange={values => onFilters(withFieldValues(filters, field.column, values))} /></label>;
    }
    const period = filters[field.column];
    return <label key={field.id}>{label}<DateRangeFilter ariaLabel={label} today={today}
      value={dateRangeValue(periods[field.column] ?? "", period?.from ?? "", period?.to ?? "")}
      onApply={value => onPeriod(field.column, value)} /></label>;
  }

  return <E2eCollapsible title={t.filtersTitle} storageKey="erp-comex-follow-up-filters-collapsed" icon="filter"
    activeCount={followUpFilterCount(applied)}>
    <form className="portfolio-filter product-lines-filter e2e-overview-filters" aria-label={t.filtersTitle} onSubmit={onSubmit}>
      <label>{m.processDirectory.importer}<SearchableSelect ariaLabel={m.processDirectory.importer} placeholder={s.allInScope}
        value={draft.importer} onChange={importer => onDraft({ ...draft, importer })}
        options={importers.map(code => ({ value: code, label: code }))} /></label>
      <label>{s.search}<input value={draft.search} placeholder={s.searchPlaceholder} maxLength={160}
        onChange={event => onDraft({ ...draft, search: event.target.value })} /></label>
      {FOLLOW_UP_FIELDS[sheet].map(renderField)}
      {optionsFailed && <p className="notice warning follow-up-filter-notice" role="status">{t.optionsFailed}</p>}
      <div className="button-row product-lines-filter-actions"><button className="button" type="submit">{d.apply}</button>
        <button className="button secondary" type="button" onClick={onClear}>{d.clear}</button></div>
    </form>
  </E2eCollapsible>;
}
