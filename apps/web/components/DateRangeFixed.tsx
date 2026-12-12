"use client";

import { useState } from "react";
import { calendarWeeks, formatDateRangeDay, isIsoDate, pickCalendarDay } from "../lib/date-range";
import { Icon } from "./E2eFlowParts";
import { useI18n } from "./I18nProvider";

const monthOf = (value: string) => ({ year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) - 1 });

/**
 * The fixed period of the date filters: De and Até as dates and a calendar where the first click starts the period and the
 * second closes it. It starts on the month of De (or today); the parent keeps the dates.
 */
export default function DateRangeFixed({ value, today, onChange, calendarOpen = true, onToggleCalendar }: {
  value: { from: string; to: string }; today: string; onChange: (next: { from: string; to: string }) => void;
  /** With onToggleCalendar a button hides the calendar (De/Até stay) so the list below gets the room. */
  calendarOpen?: boolean; onToggleCalendar?: () => void;
}) {
  const { m, locale } = useI18n();
  const t = m.dateRange;
  const [view, setView] = useState(monthOf(isIsoDate(value.from) ? value.from : today));
  const dayFormat = new Intl.DateTimeFormat(locale, { timeZone: "UTC", dateStyle: "full" });
  const weekdayFormat = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short" });
  const monthTitle = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" })
    .format(new Date(Date.UTC(view.year, view.month, 1)));
  const weekdays = Array.from({ length: 7 }, (_, index) => weekdayFormat.format(new Date(Date.UTC(2026, 10, 1 + index))));
  const rangeEnd = value.to || value.from;

  function moveMonth(step: number) {
    const next = new Date(Date.UTC(view.year, view.month + step, 1));
    setView({ year: next.getUTCFullYear(), month: next.getUTCMonth() });
  }
  function typed(next: { from: string; to: string }, date: string) {
    onChange(next);
    if (isIsoDate(date)) setView(monthOf(date));
  }

  return <div className="date-range-editor">
    <div className="date-range-bounds">
      <label>{t.from}<input type="date" value={value.from} max={value.to || undefined}
        onChange={event => typed({ ...value, from: event.target.value }, event.target.value)} /></label>
      <label>{t.to}<input type="date" value={value.to} min={value.from || undefined}
        onChange={event => typed({ ...value, to: event.target.value }, event.target.value)} /></label>
    </div>
    {onToggleCalendar && <button type="button" className="date-range-collapse" aria-expanded={calendarOpen} onClick={onToggleCalendar}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" strokeLinejoin="round" className={calendarOpen ? "is-open" : undefined}><path d="m6 9 6 6 6-6" /></svg>
      {calendarOpen ? m.dateTree.hideCalendar : m.dateTree.showCalendar}
    </button>}
    {calendarOpen && <div className="date-range-calendar">
      <div className="date-range-calendar-head">
        <button type="button" className="date-range-nav" aria-label={t.previousMonth} onClick={() => moveMonth(-1)}>
          <Icon name="prev" size={16} /></button>
        <strong>{monthTitle}</strong>
        <button type="button" className="date-range-nav" aria-label={t.nextMonth} onClick={() => moveMonth(1)}>
          <Icon name="next" size={16} /></button>
      </div>
      <div className="date-range-month">
        {weekdays.map(weekday => <span key={weekday} className="date-range-weekday" aria-hidden="true">{weekday}</span>)}
        {calendarWeeks(view.year, view.month).flat().map(day => {
          const edge = day.date === value.from || day.date === value.to;
          const inside = Boolean(value.from && rangeEnd) && day.date >= value.from && day.date <= rangeEnd;
          return <button type="button" key={day.date} aria-pressed={edge}
            aria-label={dayFormat.format(new Date(`${day.date}T00:00:00Z`))}
            className={`date-range-day${day.inMonth ? "" : " is-outside"}${inside ? " is-in-range" : ""}${edge ? " is-edge" : ""}${day.date === today ? " is-today" : ""}`}
            onClick={() => onChange(pickCalendarDay(value, day.date))}>{Number(day.date.slice(8))}</button>;
        })}
      </div>
      {value.from && !value.to && <p className="date-range-hint">{t.since(formatDateRangeDay(value.from, locale))}</p>}
    </div>}
  </div>;
}
