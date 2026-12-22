"use client";

import { useEffect, useRef, useState } from "react";
import { formatDate, isoToDateInput, maskDateInput, parseDateInput, type DateInputError } from "../lib/date-format";
import { useI18n } from "./I18nProvider";

/**
 * The date field of the platform: always dd/mm/yyyy, whatever the language of the browser. The text is typed or pasted with a
 * mask; the value that goes in and out is the ISO date (`yyyy-mm-dd`) or "" for an empty or not yet whole date, so the
 * payloads and drafts do not change. A calendar button opens the browser's picker only to choose the day.
 * Spec: docs/superpowers/specs/2026-12-22-datas-dd-mm-aaaa-design.md.
 */
export type DateFieldProps = {
  value: string; onChange?: (iso: string) => void;
  min?: string; max?: string; required?: boolean; readOnly?: boolean; disabled?: boolean;
  id?: string; name?: string; "aria-label"?: string; className?: string;
};

export default function DateField({ value, onChange, min, max, required, readOnly, disabled, id, name, className, "aria-label": ariaLabel }: DateFieldProps) {
  const { m } = useI18n();
  const t = m.dateField;
  const textRef = useRef<HTMLInputElement>(null);
  const nativeRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(isoToDateInput(value));
  // The value the field last agreed on with its parent: a different value from outside (a reload, a reset) rewrites the text.
  const [synced, setSynced] = useState(value);
  const [touched, setTouched] = useState(false);
  if (value !== synced) { setSynced(value); setText(isoToDateInput(value)); }

  const { error } = parseDateInput(text, { min, max });
  const message = error ? errorMessage(error, t, min, max) : "";
  const shown = Boolean(error) && (error !== "incomplete" || touched);
  useEffect(() => { textRef.current?.setCustomValidity(message); }, [message]);

  function change(next: string) {
    const masked = maskDateInput(next);
    const { iso } = parseDateInput(masked, { min, max });
    const emitted = iso ?? "";
    setText(masked); setSynced(emitted);
    if (emitted !== value) onChange?.(emitted);
  }
  function pick(iso: string) {
    setText(isoToDateInput(iso)); setSynced(iso);
    if (iso !== value) onChange?.(iso);
  }
  function openCalendar() {
    const native = nativeRef.current;
    if (!native) return;
    if (typeof native.showPicker === "function") native.showPicker(); else native.click();
  }

  return <span className={`date-field${className ? ` ${className}` : ""}`}>
    <input ref={textRef} id={id} name={name} type="text" inputMode="numeric" autoComplete="off" maxLength={10}
      placeholder={t.placeholder} aria-label={ariaLabel} required={required} readOnly={readOnly} disabled={disabled}
      aria-invalid={shown ? true : undefined} value={text}
      onChange={event => change(event.target.value)} onBlur={() => setTouched(true)} />
    {!readOnly && !disabled && <button type="button" className="date-field-button" aria-label={t.openCalendar} onClick={openCalendar}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
    </button>}
    <input ref={nativeRef} className="date-field-native" type="date" tabIndex={-1} aria-hidden="true" value={value} min={min} max={max}
      onChange={event => pick(event.target.value)} />
    {shown && <span className="date-field-error" role="alert">{message}</span>}
  </span>;
}

function errorMessage(error: DateInputError, t: ReturnType<typeof useI18n>["m"]["dateField"], min?: string, max?: string): string {
  if (error === "incomplete") return t.incomplete;
  if (error === "invalid") return t.invalid;
  return error === "before-min" ? t.beforeMin(formatDate(min)) : t.afterMax(formatDate(max));
}
