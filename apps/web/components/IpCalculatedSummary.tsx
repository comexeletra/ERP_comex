"use client";

import { formatNumber } from "../lib/format-number";
import { statusLabel } from "../lib/i18n/labels";
import { calculatedStatusParts, IpCalculatedSummary as Summary, projectedDateParts, type SummaryCardParts } from "../lib/ip-post-shipment-fields";
import { useI18n } from "./I18nProvider";
import { formatDate } from "../lib/date-format";

/** One KPI card (the `.metric` of the platform): the label, the value in large type and, when there is one, where the value came from. */
function Card({ label, parts }: { label: string; parts: SummaryCardParts }) {
  return <section className="metric"><span>{label}</span><strong>{parts.value}</strong>{parts.origin && <small>{parts.origin}</small>}</section>;
}

/** Status and projected dates of one IP; every product line in the IP shows the same values. */
export default function IpCalculatedSummary({ summary }: { summary?: Summary }) {
  const { m } = useI18n();
  const t = m.ipSummary;
  if (!summary) return null;
  return <div className="metric-grid ip-summary-cards" role="group" aria-label={t.ariaLabel}>
    <Card label={t.status} parts={calculatedStatusParts(summary, m)} />
    <Card label={t.informedStatus} parts={{ value: summary.informedStatus ? statusLabel(m, summary.informedStatus) : "—", origin: null }} />
    <Card label={t.eta} parts={projectedDateParts(summary.eta, summary.etaSource, m)} />
    <Card label={t.ete} parts={projectedDateParts(summary.ete, summary.eteSource, m)} />
    <Card label={t.transitDays} parts={{ value: summary.transitDays == null ? "—" : formatNumber(summary.transitDays), origin: null }} />
    <Card label={t.storageDue} parts={{ value: formatDate(summary.storageDueDate) || "—", origin: null }} />
  </div>;
}
