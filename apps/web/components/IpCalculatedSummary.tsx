"use client";

import { formatNumber } from "../lib/format-number";
import { statusLabel } from "../lib/i18n/labels";
import { calculatedStatusParts, IpCalculatedSummary as Summary, projectedDateParts, type SummaryCardParts } from "../lib/ip-post-shipment-fields";
import { useI18n } from "./I18nProvider";
import { formatDate } from "../lib/date-format";

/** One card of the summary: the label, the value in large type and, when there is one, where the value came from. */
function Card({ label, parts, tone }: { label: string; parts: SummaryCardParts; tone?: "status" }) {
  return <div className={tone === "status" ? "ip-summary-card is-status" : "ip-summary-card"}>
    <dt>{label}</dt>
    <dd><strong className="ip-summary-value">{parts.value}</strong>{parts.origin && <span className="ip-summary-origin">{parts.origin}</span>}</dd>
  </div>;
}

/** Status and projected dates of one IP; every product line in the IP shows the same values. */
export default function IpCalculatedSummary({ summary }: { summary?: Summary }) {
  const { m } = useI18n();
  const t = m.ipSummary;
  if (!summary) return null;
  return <dl className="followup-grid ip-summary-cards" aria-label={t.ariaLabel}>
    <Card label={t.status} parts={calculatedStatusParts(summary, m)} tone="status" />
    <Card label={t.informedStatus} parts={{ value: summary.informedStatus ? statusLabel(m, summary.informedStatus) : "—", origin: null }} />
    <Card label={t.eta} parts={projectedDateParts(summary.eta, summary.etaSource, m)} />
    <Card label={t.ete} parts={projectedDateParts(summary.ete, summary.eteSource, m)} />
    <Card label={t.transitDays} parts={{ value: summary.transitDays == null ? "—" : formatNumber(summary.transitDays), origin: null }} />
    <Card label={t.storageDue} parts={{ value: formatDate(summary.storageDueDate) || "—", origin: null }} />
  </dl>;
}
