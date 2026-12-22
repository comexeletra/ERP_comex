import type { FieldLabelKey } from "./i18n/labels";
import type { Messages } from "./i18n/pt-BR";

export type IpPostShipmentField = {
  key: string;
  /** Dictionary key of the label when it differs from `key`. */
  labelKey?: FieldLabelKey;
  type?: "date" | "number" | "money" | "boolean" | "select";
  max?: number;
  entity?: string;
  /** Costs belong to the whole shipment; repeating them on each product would duplicate them. */
  ipOnly?: boolean;
};

// The API accepts exactly these keys in PATCH /processes/:id/followup.
export const ipPostShipmentFields: IpPostShipmentField[] = [
  { key: "logisticsStatus", type: "select", entity: "logistics_status" },
  { key: "priority", labelKey: "ipPriority", type: "select", entity: "priority" },
  { key: "ipTotvsDate", type: "date" },
  { key: "transportMode", type: "select", entity: "transport_mode" },
  { key: "incoterm", type: "select", entity: "incoterm" },
  { key: "broker", type: "select", entity: "broker" },
  { key: "portLoading", type: "select", entity: "port_loading" },
  { key: "portDischarge", type: "select", entity: "port_discharge" },
  { key: "etd", type: "date" },
  { key: "actualPortDepartureDate", type: "date" },
  { key: "blNumber", max: 120 },
  { key: "blDate", type: "date" },
  { key: "etaConfirmed", type: "date" },
  { key: "arrivalDate", type: "date" },
  { key: "duimpNumber", max: 100 },
  { key: "duimpDate", type: "date" },
  { key: "customsChannel", type: "select", entity: "customs_channel" },
  { key: "clearanceDate", type: "date" },
  { key: "eteConfirmed", type: "date" },
  { key: "nfRequestDate", type: "date" },
  { key: "deliveryDate", type: "date" },
  { key: "freightCurrency", type: "select", entity: "currency", ipOnly: true },
  { key: "freightCost", type: "money", ipOnly: true },
  { key: "containerNumber", max: 120 },
  { key: "containerType", type: "select", entity: "container_type" },
  { key: "containerQuantity", type: "money", ipOnly: true },
  { key: "forwarder", type: "select", entity: "forwarder" },
  { key: "documentsOkDate", type: "date" },
  { key: "storageDueOverride", type: "date" },
  { key: "taxesPaidBrl", type: "money", ipOnly: true },
  // Typed before the registration, apart from the taxes paid (docs/PLANO_ESTIMATIVA_DESEMBARACO.md).
  { key: "clearanceEstimateBrl", type: "money", ipOnly: true },
  { key: "fineBrl", type: "money", ipOnly: true },
  { key: "storageBrl", type: "money", ipOnly: true },
  { key: "demurrageBrl", type: "money", ipOnly: true },
  { key: "demurrageContainerQuantity", type: "number", ipOnly: true },
];

/** IP fields repeated on each product line of the IP. */
export const productLineIpFields = ipPostShipmentFields.filter(field => !field.ipOnly);

/** BL is typed on the IP; legacy BL documents remain only as history. */
export const newProcessDocumentKinds = ["INVOICE", "NF"];

/** Status and projected dates the API calculates for the IP itself. */
export type IpCalculatedSummary = {
  status: string;
  statusSource: "calculated" | "informed";
  informedStatus: string | null;
  eta: string | null;
  etaSource: "confirmed" | "calculated" | null;
  ete: string | null;
  eteSource: "confirmed" | "calculated" | null;
  transitDays: number | null;
  storageDueDate: string | null;
  /** Plan of the IP (API, spec 2026-12-22): ETD, and the planned dates and days late of a confirmed ETD, ETA and ETE. */
  etd?: string | null;
  etdSource?: "confirmed" | "calculated" | null;
  etdPlanned?: string | null;
  etaPlanned?: string | null;
  etePlanned?: string | null;
  etdDelayDays?: number | null;
  etaDelayDays?: number | null;
  eteDelayDays?: number | null;
};

/** The value of a summary card and where it came from, which the card shows apart. */
export type SummaryCardParts = { value: string; origin: string | null };

export function calculatedStatusParts(summary: Pick<IpCalculatedSummary, "status" | "statusSource">, m: Messages): SummaryCardParts {
  const origin = summary.statusSource === "informed" ? m.ipSummary.informedInIp : m.ipSummary.calculatedFromDates;
  return { value: (m.statuses as Record<string, string>)[summary.status] ?? summary.status, origin };
}

export function calculatedStatusLabel(summary: Pick<IpCalculatedSummary, "status" | "statusSource">, m: Messages): string {
  const { value, origin } = calculatedStatusParts(summary, m);
  return `${value} · ${origin}`;
}

/** A projected date as dd/mm/yyyy with whether it is confirmed or calculated; no date is "—". */
export function projectedDateParts(value: string | null, source: IpCalculatedSummary["etaSource"], m: Messages): SummaryCardParts {
  if (!value) return { value: "—", origin: null };
  const date = /^(\d{4})-(\d{2})-(\d{2})/u.exec(value);
  return { value: date ? `${date[3]}/${date[2]}/${date[1]}` : value, origin: source === "confirmed" ? m.ipSummary.confirmed : m.ipSummary.calculated };
}

/** "Confirmed N days after the planned date (dd/mm/yyyy)" for a confirmed date later than the plan; null when it is not late. */
export function plannedDelayNote(planned: string | null | undefined, delayDays: number | null | undefined, m: Messages): string | null {
  if (!planned || !delayDays || delayDays <= 0) return null;
  const date = /^(\d{4})-(\d{2})-(\d{2})/u.exec(planned);
  return m.ipSummary.confirmedLate(delayDays, date ? `${date[3]}/${date[2]}/${date[1]}` : planned);
}

export function projectedDateLabel(value: string | null, source: IpCalculatedSummary["etaSource"], m: Messages): string {
  const { value: date, origin } = projectedDateParts(value, source, m);
  return origin ? `${date} · ${origin}` : date;
}

/** Appends the date warnings returned by PATCH /processes/:id/followup to the success message. */
export function withDateWarnings(message: string, result: unknown, m: Messages): string {
  const warnings = result && typeof result === "object" && Array.isArray((result as { warnings?: unknown }).warnings)
    ? (result as { warnings: unknown[] }).warnings.filter((warning): warning is string => typeof warning === "string") : [];
  return warnings.length ? m.ipSummary.checkDates(message, warnings.join("; ")) : message;
}
