"use client";

import type { CSSProperties } from "react";
import { formatNumber } from "../lib/format-number";
import { statusLabel } from "../lib/i18n/labels";
import { calculatedStatusParts, IpCalculatedSummary as Summary, plannedDelayNote, projectedDateParts, type SummaryCardParts } from "../lib/ip-post-shipment-fields";
import { preShipmentStatusColors } from "../lib/pre-shipment-dashboard";
import { tint } from "./E2eOverviewCharts";
import { useI18n } from "./I18nProvider";
import { formatDate } from "../lib/date-format";

/**
 * One card of the summary, in the status tile of the dashboards (`e2e-status-step-tile`, not clickable): the label, the value and,
 * when there is one, where the value came from. The card given a colour is the highlighted one, tinted like the status charts.
 */
function Card({ label, parts, index, color, late }: { label: string; parts: SummaryCardParts; index: number; color?: string; late?: string | null }) {
  const className = late ? "e2e-status-step-tile is-static is-late" : color ? "e2e-status-step-tile is-static is-top" : "e2e-status-step-tile is-static";
  return <li style={{ ...(color ? tint(color) : {}), "--step-index": index } as CSSProperties}>
    <div className={className}>
      <span className="e2e-status-step-label">{label}</span>
      <strong className={parts.value === "—" ? "e2e-status-step-value is-empty" : "e2e-status-step-value"}>{parts.value}</strong>
      {parts.origin && <span className="e2e-status-step-note">{parts.origin}</span>}
      {late && <span className="ip-summary-late" role="status">{late}</span>}
    </div>
  </li>;
}

/** Status and projected dates of one IP; every product line in the IP shows the same values. */
export default function IpCalculatedSummary({ summary }: { summary?: Summary }) {
  const { m } = useI18n();
  const t = m.ipSummary;
  if (!summary) return null;
  return <ul className="pre-dashboard-tiles ip-summary-cards" aria-label={t.ariaLabel}>
    <Card index={0} label={t.status} parts={calculatedStatusParts(summary, m)}
      color={(preShipmentStatusColors as Record<string, string>)[summary.status] ?? "--color-chart-no-data"} />
    <Card index={1} label={t.informedStatus} parts={{ value: summary.informedStatus ? statusLabel(m, summary.informedStatus) : "—", origin: null }} />
    <Card index={2} label={t.etd} parts={projectedDateParts(summary.etd ?? null, summary.etdSource ?? null, m)}
      late={plannedDelayNote(summary.etdPlanned, summary.etdDelayDays, m)} />
    <Card index={3} label={t.eta} parts={projectedDateParts(summary.eta, summary.etaSource, m)}
      late={plannedDelayNote(summary.etaPlanned, summary.etaDelayDays, m)} />
    <Card index={4} label={t.ete} parts={projectedDateParts(summary.ete, summary.eteSource, m)}
      late={plannedDelayNote(summary.etePlanned, summary.eteDelayDays, m)} />
    <Card index={5} label={t.transitDays} parts={{ value: summary.transitDays == null ? "—" : formatNumber(summary.transitDays), origin: null }} />
    <Card index={6} label={t.storageDue} parts={{ value: formatDate(summary.storageDueDate) || "—", origin: null }} />
  </ul>;
}
