"use client";

import { booleanOptions, fieldLabel } from "../lib/i18n/labels";
import type { OperationalField, OperationalFieldDraft } from "../lib/po-item-fields";
import { useI18n } from "./I18nProvider";
import { OperationalOption, OperationalOptionSelect } from "./OperationalOptionSelect";
import { SearchableSelect } from "./SearchableSelect";
import DateField from "./DateField";

export type { OperationalField, OperationalFieldDraft } from "../lib/po-item-fields";
export { blankPurchaseOrderItemFields, purchaseOrderCommonFields, purchaseOrderCommonItemFields, purchaseOrderItemFields,
  purchaseOrderItemFieldsPayload, purchaseOrderSpecificFields, purchaseOrderSpecificItemFields } from "../lib/po-item-fields";

export function OperationalFieldsEditor({ fields, values, setValues, options, readOnlyKeys }:
  { fields: OperationalField[]; values: OperationalFieldDraft; setValues: (value: OperationalFieldDraft) => void;
    options: OperationalOption[]; readOnlyKeys?: ReadonlySet<string> }) {
  const { m } = useI18n();
  return <div className="operational-fields operational-fields-editor">{fields.map(field => <label key={field.key}>{fieldLabel(m, field)}
    {field.type === "boolean" ? <SearchableSelect ariaLabel={fieldLabel(m, field)} placeholder="" value={values[field.key] ?? ""}
      onChange={value => setValues({ ...values, [field.key]: value })}
      options={booleanOptions(m)} /> :
      field.type === "select" ? <OperationalOptionSelect entity={field.entity ?? ""} value={values[field.key] ?? ""} values={options}
        onChange={value => setValues({ ...values, [field.key]: value })} /> :
      field.type === "date" ? <DateField value={values[field.key] ?? ""} readOnly={readOnlyKeys?.has(field.key)}
        onChange={iso => setValues({ ...values, [field.key]: iso })} /> :
      <input type={field.type === "number" ? "number" : "text"}
        min={field.type === "number" ? 0 : undefined} maxLength={field.max}
        inputMode={field.type === "money" ? "decimal" : undefined}
        readOnly={readOnlyKeys?.has(field.key)} aria-readonly={readOnlyKeys?.has(field.key) || undefined}
        value={values[field.key] ?? ""} onChange={event => setValues({ ...values, [field.key]: event.target.value })} />}</label>)}</div>;
}
