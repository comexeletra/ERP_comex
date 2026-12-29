/**
 * The informed status of an IP follows its dates (docs/superpowers/specs/2026-12-29-status-informado-sincronizado-design.md).
 * This mirrors `imports.derive_logistics_status` of migration M085, which is what the API stores; the form uses it to show,
 * while the dates are typed, the value the API will keep.
 */
export type ShipmentDates = { blDate?: string | null; arrivalDate?: string | null; deliveryDate?: string | null };

const derivedStatuses = ["DELIVERED", "CUSTOMS CLEARANCE", "WAITING ARRIVAL"] as const;
type DerivedStatus = (typeof derivedStatuses)[number];
const manualStatuses = ["WAITING PRODUCTION", "WAITING SHIPMENT"] as const;

const present = (value: string | null | undefined) => typeof value === "string" && value.trim() !== "";

/** The status the dates decide: delivery wins; the arrival only counts together with the BL; no date, no derived status. */
export function deriveLogisticsStatus(dates: ShipmentDates): DerivedStatus | null {
  if (present(dates.deliveryDate)) return "DELIVERED";
  if (present(dates.blDate) && present(dates.arrivalDate)) return "CUSTOMS CLEARANCE";
  if (present(dates.blDate)) return "WAITING ARRIVAL";
  return null;
}

export type LogisticsStatusField = { readOnly: boolean; value: string; options: string[] };

/**
 * What the status field shows. With known dates a derived status is read-only; otherwise the person picks a manual status
 * (an old value that contradicts the dates reads as WAITING SHIPMENT, an empty one stays empty). `dates` is null on screens
 * that do not carry the dates: there a stored derived status is the sign that dates decide it.
 */
export function logisticsStatusField(value: string | null, dates: ShipmentDates | null,
  options: { allowCancel: boolean }): LogisticsStatusField {
  const stored = (value ?? "").trim().toUpperCase();
  const derived = dates ? deriveLogisticsStatus(dates)
    : (derivedStatuses as readonly string[]).includes(stored) ? stored as DerivedStatus : null;
  if (derived) return { readOnly: true, value: derived, options: [] };
  const arrivalWithoutBl = dates !== null && present(dates.arrivalDate);
  const manual = stored === "" ? ""
    : stored === "WAITING PRODUCTION" && !arrivalWithoutBl ? "WAITING PRODUCTION" : "WAITING SHIPMENT";
  return { readOnly: false, value: manual,
    options: [...manualStatuses, ...(options.allowCancel ? ["CANCELLED"] : [])] };
}

/** The value a form sends for the status: what the API will keep for these dates, or null when it is empty. */
export function logisticsStatusPayload(value: string | null, dates: ShipmentDates): string | null {
  return logisticsStatusField(value, dates, { allowCancel: false }).value || null;
}
