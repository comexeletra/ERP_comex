import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { donutSegments } from "../lib/donut-chart";
import { delayRangeInsight, delayRangeRows, formatCardQuantity, formatCardShare, formatCompact, formatPercent, formatTotal, largestIndex, overviewShares, overviewTip,
  overviewTotal, type OverviewShare } from "../lib/e2e-overview-format";
import { statusLabel } from "../lib/i18n/labels";
import { e2eDeadlineStatuses, e2eDelayRanges, e2eStatusColors, productLineStatuses, type E2eDeadlineStatus,
  type E2eDelayRange } from "../lib/purchase-order-lines";
import type { Messages } from "../lib/i18n/pt-BR";
import { useI18n } from "./I18nProvider";
import { Tooltip } from "./Tooltip";
import { useTweenedNumber } from "./useTweenedNumber";

type OverviewPart = { quantity: string; lines: number };
type RupturePart = { pos: number; quantity: string };
/** One block of the Status Rupture card: the lines of a total deadline status, or all of them. */
type RuptureBlock = RupturePart & { shipped: RupturePart; notShipped: RupturePart; notMts: RupturePart };
export type E2eOverviewStatus = Exclude<(typeof productLineStatuses)[number], "CANCELADO">;
export type E2eOverview = {
  byStatus: Record<E2eOverviewStatus, OverviewPart>;
  byDeadline: Record<E2eDeadlineStatus, OverviewPart>;
  /** Absent in an API older than the delay range chart. */
  byDelayRange?: Record<E2eDelayRange, OverviewPart>;
  /** Absent in an API older than the Status Rupture card. */
  rupture?: Record<E2eDeadlineStatus | "total", RuptureBlock>;
};

export type ChartEntry<Key extends string> = { key: Key; label: string; color: string; part: OverviewPart; share: OverviewShare };
const statusKeys = productLineStatuses.slice(0, -1) as readonly E2eOverviewStatus[];
const deadlineColors: Record<E2eDeadlineStatus, string> = {
  onTime: "--color-chart-on-time", onLimit: "--color-chart-on-limit",
  late: "--color-chart-late", noData: "--color-chart-no-data",
};
// The early items share the green of "No prazo"; the late ranges darken with the delay.
const rangeColors: Record<E2eDelayRange, string> = {
  inAdvance: "--color-chart-on-time-strong", onTime: "--color-chart-on-time", upTo30: "--color-chart-range-1",
  days30To45: "--color-chart-range-2", days45To60: "--color-chart-range-3", days60To90: "--color-chart-range-4",
  days90To120: "--color-chart-range-5", days120Plus: "--color-chart-range-6", noData: "--color-chart-no-data",
};
// The colour of a category, read by the stylesheet as --chart-color.
export const tint = (color: string) => ({ "--chart-color": `var(${color})` }) as CSSProperties;
export const width = (fraction: number) => ({ width: `${(fraction * 100).toFixed(2)}%` });
// The selected categories of a chart: none (all), one or several.
export const dimmed = (key: string, selected: readonly string[]) => selected.length && !selected.includes(key) ? " is-dimmed" : "";
// Ctrl+click (Cmd+click on a Mac) adds to the selection, as in Power BI.
export const additive = (event: MouseEvent<Element>) => event.ctrlKey || event.metaKey;

/** A number that counts to its new value when the filters or the selection change, instead of jumping. */
export function Counted({ value, format }: { value: number; format: (value: number) => string }) {
  return <>{format(useTweenedNumber(value))}</>;
}

/** Card in the style of the model indicators: label, total in items, an insight chip and the selection reset. */
function OverviewCard({ title, total, selected, onClear, wide, insight, children }: {
  title: string; total: number; selected: boolean; onClear: () => void; wide?: boolean; insight?: ReactNode; children: ReactNode;
}) {
  const { m, locale } = useI18n();
  return <section className={wide ? "e2e-overview-card e2e-overview-card-wide" : "e2e-overview-card"}>
    <div className="e2e-overview-head">
      <div className="e2e-overview-title"><span className="e2e-label">{title}</span>
        <strong><Counted value={total} format={value => m.e2eLines.overview.totalItems(formatTotal(value, locale))} /></strong></div>
      {(insight || selected) && <div className="e2e-overview-head-side">
        {insight}
        {selected && <button type="button" className="e2e-overview-clear" onClick={onClear}>
          {m.e2eLines.overview.clearSelection}</button>}
      </div>}
    </div>
    {children}
  </section>;
}

/** Chip of the card head with the fact worth reading first, such as the largest status. */
export function InsightChip({ color, label, value, danger }: { color: string; label: string; value: ReactNode; danger?: boolean }) {
  return <span className={danger ? "e2e-overview-chip e2e-overview-chip-danger" : "e2e-overview-chip"} style={tint(color)}>
    <span className="e2e-overview-dot" aria-hidden="true" />
    <span>{label}: <strong>{value}</strong></span>
  </span>;
}

/** Thin bar of a share, under a status step and a legend item. */
export function Meter({ fraction }: { fraction: number }) {
  return <span className="e2e-overview-meter" aria-hidden="true"><span className="e2e-overview-meter-fill" style={width(fraction)} /></span>;
}

/** Legend with quantity, share and meter; each item filters by its category, the keyboard path of the chart. */
export function Legend<Key extends string>({ entries, selected, onSelect, filterLabel, locale }: {
  entries: ChartEntry<Key>[]; selected: readonly string[]; onSelect: (key: Key, additive: boolean) => void;
  filterLabel: (label: string) => string; locale: string;
}) {
  return <ul className="e2e-chart-legend">
    {entries.map(entry => <li key={entry.key}>
      <button type="button" className={`e2e-chart-legend-item${entry.share.value > 0 ? "" : " is-empty"}${dimmed(entry.key, selected)}`}
        style={tint(entry.color)} aria-pressed={selected.includes(entry.key)} onClick={event => onSelect(entry.key, additive(event))}
        aria-label={`${filterLabel(entry.label)} (${entry.share.compact}, ${entry.share.percent})`}>
        <span className="e2e-chart-swatch" />
        <span className="e2e-chart-legend-name">{entry.label}</span>
        <strong><Counted value={entry.share.value} format={value => formatCompact(value, locale)} /></strong>
        <span className="e2e-chart-legend-share"><Counted value={entry.share.fraction} format={value => formatPercent(value, locale)} /></span>
        <span className="e2e-chart-legend-meter"><Meter fraction={entry.share.fraction} /></span>
      </button>
    </li>)}
  </ul>;
}

/** Tooltip card of a chart mark: the category, its quantity, share and lines, and what a click (and Ctrl+click) does. */
function ChartTip({ entry, selected, locale, m }: {
  entry: ChartEntry<string>; selected: readonly string[]; locale: string; m: Messages;
}) {
  const tip = overviewTip(entry.share, entry.part.lines, selected.includes(entry.key), locale, m);
  return <div className="e2e-chart-tip">
    <div className="e2e-chart-tip-name"><span className="e2e-chart-swatch" style={{ background: `var(${entry.color})` }} />{entry.label}</div>
    <dl>{tip.rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="e2e-chart-tip-hint">{tip.hint}</div>
    <div className="e2e-chart-tip-hint">{m.e2eLines.overview.tipAdd}</div>
  </div>;
}

function entriesOf<Key extends string>(keys: readonly Key[], parts: Record<Key, OverviewPart>, locale: string,
  label: (key: Key) => string, color: (key: Key, index: number) => string): ChartEntry<Key>[] {
  const shares = overviewShares(keys.map(key => parts[key].quantity), locale);
  return keys.map((key, index) => ({ key, label: label(key), color: color(key, index), part: parts[key], share: shares[index] }));
}

/**
 * The statuses as the steps of the physical flow, never sorted by quantity: step number, quantity and share.
 * The largest one is highlighted, an empty one says so, and each step filters by its status.
 */
function StatusSteps({ entries, top, selected, onSelect, filterLabel }: {
  entries: ChartEntry<E2eOverviewStatus>[]; top: number; selected: readonly string[];
  onSelect: (key: E2eOverviewStatus, additive: boolean) => void; filterLabel: (label: string) => string;
}) {
  const { m, locale } = useI18n();
  const o = m.e2eLines.overview;
  return <ol className="e2e-status-steps">
    {entries.map((entry, index) => <li key={entry.key} className="e2e-status-step"
      style={{ ...tint(entry.color), "--step-index": index } as CSSProperties}>
      <span className="e2e-status-step-rail" aria-hidden="true">
        <span className="e2e-status-step-dot" />
        <span className="e2e-status-step-index">{o.step(index + 1)}</span>
        <span className="e2e-status-step-line" />
      </span>
      <button type="button" className={`e2e-status-step-tile${index === top ? " is-top" : ""}${dimmed(entry.key, selected)}`}
        aria-pressed={selected.includes(entry.key)} onClick={event => onSelect(entry.key, additive(event))}
        aria-label={`${filterLabel(entry.label)} (${entry.share.compact}, ${entry.share.percent})`}>
        <span className="e2e-status-step-label">{entry.label}</span>
        <strong className={entry.share.value > 0 ? "e2e-status-step-value" : "e2e-status-step-value is-empty"}>
          <Counted value={entry.share.value} format={value => formatCompact(value, locale)} /></strong>
        {entry.share.value > 0
          ? <span className="e2e-status-step-share"><Meter fraction={entry.share.fraction} />
            <span className="e2e-chart-legend-share"><Counted value={entry.share.fraction} format={value => formatPercent(value, locale)} /></span></span>
          : <span className="e2e-status-step-note">{o.noItems}</span>}
      </button>
    </li>)}
  </ol>;
}

/**
 * Item quantity by total delay range as rows in chronological order, grouped into no delay, late and no
 * information, each with a bar scaled to the largest range. Empty ranges are left out unless selected, and
 * each row filters by its range.
 */
function DelayRangeBars({ entries, selected, onSelect, filterLabel, locale, m }: {
  entries: ChartEntry<E2eDelayRange>[]; selected: readonly string[]; onSelect: (key: E2eDelayRange, additive: boolean) => void;
  filterLabel: (label: string) => string; locale: string; m: Messages;
}) {
  const o = m.e2eLines.overview;
  const values = Object.fromEntries(entries.map(entry => [entry.key, entry.share.value])) as Record<E2eDelayRange, number>;
  const max = Math.max(0, ...entries.map(entry => entry.share.value));
  return <div className="e2e-range-groups">
    {delayRangeRows(values, selected).map(group => <div key={group.key} className="e2e-range-group">
      <span className="e2e-label">{group.key === "late" && group.total > 0
        ? <>{o.delayGroups.late} · <Counted value={group.total} format={value => formatCompact(value, locale)} /></>
        : o.delayGroups[group.key]}</span>
      <ul className="e2e-range-bars">
        {group.ranges.map(key => {
          const entry = entries[e2eDelayRanges.indexOf(key)];
          return <li key={entry.key}>
            <Tooltip content={<ChartTip entry={entry} selected={selected} locale={locale} m={m} />} followCursor>
              <button type="button" className={`e2e-range-row${dimmed(entry.key, selected)}`} aria-pressed={selected.includes(entry.key)}
                style={tint(entry.color)} onClick={event => onSelect(entry.key, additive(event))}
                aria-label={`${filterLabel(entry.label)} (${entry.share.compact}, ${entry.share.percent})`}>
                <span className="e2e-range-label">{entry.label}</span>
                <span className="e2e-range-track">
                  {entry.share.value > 0 && <span className="e2e-range-fill" style={width(max > 0 ? entry.share.value / max : 0)} />}
                </span>
                <strong><Counted value={entry.share.value} format={value => formatCompact(value, locale)} /></strong>
                <span className="e2e-chart-legend-share"><Counted value={entry.share.fraction} format={value => formatPercent(value, locale)} /></span>
              </button>
            </Tooltip>
          </li>;
        })}
      </ul>
    </div>)}
  </div>;
}

/** Callout of the deadline chart: the share of the late quantity that is up to 30 days late, counted. */
function LateCallout({ upTo30, late }: { upTo30: number; late: number }) {
  const { m, locale } = useI18n();
  const o = m.e2eLines.overview;
  const shownUpTo30 = useTweenedNumber(upTo30);
  const shownLate = useTweenedNumber(late);
  return <p className="e2e-overview-callout">
    <svg className="e2e-overview-callout-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    <span><strong>{o.lateUpTo30Lead(formatPercent(shownLate > 0 ? shownUpTo30 / shownLate : 0, locale))}</strong>{" "}
      {o.lateUpTo30Rest(formatCompact(shownUpTo30, locale), formatCompact(shownLate, locale))}</span>
  </p>;
}

// The order of the Power BI card: the late ones first.
const ruptureStatuses = ["late", "onLimit", "onTime", "noData"] as const;

/** The text of a block, line by line as in the Power BI card. */
function RuptureLines({ block }: { block: RuptureBlock }) {
  const { m, locale } = useI18n();
  const r = m.e2eLines.overview.rupture;
  const count = (value: number | string) => formatCardQuantity(Number(value), locale);
  const share = (part: number | string, whole: number | string) => formatCardShare(Number(part), Number(whole), locale);
  return <>
    <span>{r.summary(count(block.pos), count(block.quantity))}</span>
    <span>{r.shipped(count(block.shipped.pos), share(block.shipped.pos, block.pos), count(block.shipped.quantity),
      share(block.shipped.quantity, block.quantity))}</span>
    {block.notShipped.pos > 0 && <span>{r.notShipped(count(block.notShipped.pos), count(block.notShipped.quantity))}</span>}
    <span>{r.notMts(count(block.notMts.pos), count(block.notMts.quantity))}</span>
  </>;
}

/**
 * The "Card Rupture" of the Power BI: POs and items by total deadline status, shipped, not shipped and not MTS.
 * A block filters like its slice of the donut; "no data" only shows when it has lines.
 */
function RuptureCard({ rupture, selected, onSelect, onClear }: {
  rupture: Record<E2eDeadlineStatus | "total", RuptureBlock>; selected: readonly string[];
  onSelect: (key: E2eDeadlineStatus, additive: boolean) => void; onClear: () => void;
}) {
  const { m } = useI18n();
  const o = m.e2eLines.overview;
  const r = o.rupture;
  return <OverviewCard title={r.title} total={Number(rupture.total.quantity)} selected={selected.length > 0} wide onClear={onClear}>
    <ul className="e2e-rupture">
      {ruptureStatuses.filter(key => key !== "noData" || rupture[key].pos > 0).map(key => <li key={key}
        style={tint(deadlineColors[key])}>
        <button type="button" className={`e2e-status-step-tile${dimmed(key, selected)}`} aria-pressed={selected.includes(key)}
          onClick={event => onSelect(key, additive(event))}>
          <span className="e2e-status-step-label"><span className="e2e-chart-swatch" aria-hidden="true" />
            {o[key]}{key !== "noData" && ` (${r.rules[key]})`}</span>
          <RuptureLines block={rupture[key]} />
        </button>
      </li>)}
      <li><div className="e2e-status-step-tile is-static">
        <span className="e2e-status-step-label">{r.total}</span>
        <RuptureLines block={rupture.total} />
      </div></li>
    </ul>
  </OverviewCard>;
}

/** Picture of the status chart kept while the charts are collapsed: a mini bar and the total in items. */
export function E2eOverviewMini({ overview, locale }: { overview: E2eOverview; locale: string }) {
  const { m } = useI18n();
  const o = m.e2eLines.overview;
  const entries = entriesOf(statusKeys, overview.byStatus, locale, key => key, (_, index) => e2eStatusColors[index]);
  const total = overviewTotal(statusKeys.map(key => overview.byStatus[key].quantity), locale);
  return <span className="e2e-overview-mini">
    <span className="e2e-distribution e2e-distribution-mini" aria-hidden="true">
      {entries.filter(entry => entry.share.value > 0).map(entry => <span key={entry.key} className="e2e-distribution-segment"
        style={{ background: `var(${entry.color})`, flexGrow: entry.share.value }} />)}
    </span>
    <span>{o.chartsHidden(2 + (overview.byDelayRange ? 1 : 0) + (overview.rupture ? 1 : 0), total)}</span>
  </span>;
}

/**
 * Item quantities of the filtered lines by line status (distribution bar and flow steps), by total deadline
 * status (donut) and by total delay range (grouped bars). The charts cross-filter: clicking a category filters
 * the other charts, the stage cards and the table, while its own chart keeps every category; clicking it again
 * clears it. The Status Rupture card splits the same lines as the donut and shares its selection.
 */
export default function E2eOverviewCharts({ overview, locale, selectedStatuses, selectedDeadlines, selectedDelayRanges,
  onStatusSelect, onStatusClear, onDeadlineSelect, onDeadlineClear, onDelayRangeSelect, onDelayRangeClear }: {
  overview: E2eOverview; locale: string;
  selectedStatuses: readonly string[]; selectedDeadlines: readonly string[]; selectedDelayRanges: readonly string[];
  onStatusSelect: (status: E2eOverviewStatus, additive: boolean) => void; onStatusClear: () => void;
  onDeadlineSelect: (deadline: E2eDeadlineStatus, additive: boolean) => void; onDeadlineClear: () => void;
  onDelayRangeSelect: (range: E2eDelayRange, additive: boolean) => void; onDelayRangeClear: () => void;
}) {
  const { m } = useI18n();
  const o = m.e2eLines.overview;
  const statusEntries = entriesOf(statusKeys, overview.byStatus, locale, key => statusLabel(m, key),
    (_, index) => e2eStatusColors[index]);
  const deadlineEntries = entriesOf(e2eDeadlineStatuses, overview.byDeadline, locale, key => o[key],
    key => deadlineColors[key]);
  const sum = (entries: ChartEntry<string>[]) => entries.reduce((total, entry) => total + entry.share.value, 0);
  const statusTotal = sum(statusEntries);
  const deadlineTotal = sum(deadlineEntries);
  const hasStatus = statusEntries.some(entry => entry.share.value > 0);
  const top = largestIndex(statusEntries.map(entry => entry.share.value));
  const largest = statusEntries[top];
  const segments = donutSegments(deadlineEntries.map(entry => entry.share.value), { radius: 70, gap: 3 });
  const onTime = deadlineEntries[e2eDeadlineStatuses.indexOf("onTime")];
  const byDelayRange = overview.byDelayRange;
  const rangeEntries = byDelayRange ? entriesOf(e2eDelayRanges, byDelayRange, locale, key => o.delayRanges[key],
    key => rangeColors[key]) : [];
  const rangeTotal = sum(rangeEntries);
  const insight = delayRangeInsight(Object.fromEntries(rangeEntries.map(entry => [entry.key, entry.share.value])) as
    Record<E2eDelayRange, number>);

  return <section className="e2e-overview" aria-label={o.label}>
    <OverviewCard title={o.statusTitle} total={statusTotal} selected={selectedStatuses.length > 0} wide onClear={onStatusClear}
      insight={largest && <InsightChip key={largest.key} color={largest.color} label={o.largestShare}
        value={<>{largest.label} · <Counted value={largest.share.fraction} format={value => formatPercent(value, locale)} /></>} />}>
      {hasStatus
        ? <div className="e2e-distribution" role="img" aria-label={o.chartLabel(o.statusTitle, formatTotal(statusTotal, locale))}>
          {statusEntries.map(entry =>
            <Tooltip key={entry.key} content={<ChartTip entry={entry} selected={selectedStatuses} locale={locale} m={m} />}
              followCursor>
              <div aria-hidden="true"
                className={`e2e-distribution-segment${entry.share.value > 0 ? "" : " is-zero"}${dimmed(entry.key, selectedStatuses)}`}
                style={{ background: `var(${entry.color})`, flexGrow: entry.share.value }}
                onClick={event => onStatusSelect(entry.key, additive(event))} />
            </Tooltip>)}
        </div>
        : <p className="muted">{o.empty}</p>}
      <StatusSteps entries={statusEntries} top={top} selected={selectedStatuses} onSelect={onStatusSelect}
        filterLabel={o.filterByStatus} />
    </OverviewCard>
    <OverviewCard title={o.deadlineTitle} total={deadlineTotal} selected={selectedDeadlines.length > 0} onClear={onDeadlineClear}>
      <div className="e2e-donut-layout">
        {segments.length
          ? <div className="e2e-donut">
            <svg viewBox="0 0 184 184" role="img" aria-label={o.chartLabel(o.deadlineTitle, formatTotal(deadlineTotal, locale))}>
              <g transform="rotate(-90 92 92)">
                <circle className="e2e-donut-track" cx="92" cy="92" r="70" />
                {segments.map(segment => {
                  const entry = deadlineEntries[segment.index];
                  return <Tooltip key={entry.key} content={<ChartTip entry={entry} selected={selectedDeadlines} locale={locale} m={m} />} followCursor>
                    <circle cx="92" cy="92" r="70" aria-hidden="true"
                      style={{ ...tint(entry.color), strokeDasharray: segment.dashArray, strokeDashoffset: segment.dashOffset }}
                      className={`e2e-donut-segment${dimmed(entry.key, selectedDeadlines)}`}
                      onClick={event => onDeadlineSelect(entry.key, additive(event))} />
                  </Tooltip>;
                })}
              </g>
            </svg>
            <span className="e2e-donut-center" aria-hidden="true"><strong><Counted value={onTime.share.fraction} format={value => formatPercent(value, locale)} /></strong><span>{o.onTimeCenter}</span></span>
          </div>
          : <p className="muted">{o.empty}</p>}
        <Legend entries={deadlineEntries} selected={selectedDeadlines} onSelect={onDeadlineSelect} filterLabel={o.filterByDeadline}
          locale={locale} />
      </div>
      {insight.late > 0 && <LateCallout upTo30={insight.upTo30} late={insight.late} />}
    </OverviewCard>
    {byDelayRange && <OverviewCard title={o.delayRangeTitle} total={rangeTotal} selected={selectedDelayRanges.length > 0}
      onClear={onDelayRangeClear}
      insight={insight.over30 > 0 && <InsightChip danger color="--color-chart-late" label={o.over30}
        value={<><Counted value={insight.over30} format={value => formatCompact(value, locale)} /> · <Counted
          value={insight.total > 0 ? insight.over30 / insight.total : 0} format={value => formatPercent(value, locale)} /></>} />}>
      {rangeEntries.some(entry => entry.share.value > 0) || selectedDelayRanges.length > 0
        ? <DelayRangeBars entries={rangeEntries} selected={selectedDelayRanges} onSelect={onDelayRangeSelect}
          filterLabel={o.filterByDelayRange} locale={locale} m={m} />
        : <p className="muted">{o.empty}</p>}
    </OverviewCard>}
    {overview.rupture && <RuptureCard rupture={overview.rupture} selected={selectedDeadlines} onSelect={onDeadlineSelect}
      onClear={onDeadlineClear} />}
  </section>;
}
