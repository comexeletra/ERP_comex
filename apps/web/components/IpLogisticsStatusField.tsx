"use client";

import { logisticsStatusField, type ShipmentDates } from "../lib/ip-logistics-status";
import { useI18n } from "./I18nProvider";
import { SearchableSelect } from "./SearchableSelect";

/**
 * The informed status of an IP: read-only while the BL, arrival or delivery date decides it, otherwise a choice between the
 * manual statuses. Choosing Cancelled does not save the value: it hands over to the guided cancellation (`onCancel`).
 * `dates` is null on screens that do not carry them (the status stored by the API then says whether the dates decide it).
 */
export default function IpLogisticsStatusField({ label, value, dates, allowCancel, onChange, onCancel }: {
  label: string; value: string; dates: ShipmentDates | null; allowCancel: boolean;
  onChange: (value: string) => void; onCancel?: () => void;
}) {
  const { m } = useI18n();
  const field = logisticsStatusField(value, dates, { allowCancel: allowCancel && Boolean(onCancel) });
  if (field.readOnly) {
    return <>
      <input readOnly aria-label={label} value={field.value} />
      <span className="muted">{m.ipLogisticsStatus.derivedHint}</span>
    </>;
  }
  return <>
    <SearchableSelect ariaLabel={label} value={field.value}
      options={field.options.map(option => ({ value: option, label: option }))}
      onChange={next => { if (next === "CANCELLED") onCancel?.(); else onChange(next); }} />
    {allowCancel && onCancel && <span className="muted">{m.ipLogisticsStatus.cancelHint}</span>}
  </>;
}
