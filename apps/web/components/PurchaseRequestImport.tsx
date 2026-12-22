"use client";

import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { apiFetch, readApiJson } from "../lib/api";
import { automaticAuditReason } from "../lib/audit";
import { matchRequester, parseProtheusScXlsx, purchaseRequestCreateBody, scImportStatus, ProtheusScRequest, ScImportStatus } from "../lib/protheus-sc-xlsx";
import { importerAcceptsNewPos, importerOptionLabel, type ImporterChoice } from "../lib/importer-options";
import { loadMrpPlanLookup, mrpSuggestionsForImport, type MrpPlanSuggestion } from "../lib/mrp-plan";
import { rememberChoice, rememberedChoice, ChoiceStorage } from "../lib/sc-import-memory";
import { CatalogChoice, loadCatalogChoices, OperationalOption } from "./OperationalOptionSelect";
import FilePickerField from "./FilePickerField";
import { getMessages, useI18n } from "./I18nProvider";
import { SearchableSelect } from "./SearchableSelect";
import { formatDate } from "../lib/date-format";

function browserStorage(): ChoiceStorage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

type Outcome = { state: "created" } | { state: "failed"; message: string };

const statusBadge: Record<ScImportStatus, string> = {
  new: "badge-success", exists: "badge-info", "needs-requester": "badge-warning", "needs-supplier": "badge-warning",
};

export default function PurchaseRequestImport({ importers, options, onImported }:
  { importers: ImporterChoice[]; options: OperationalOption[]; onImported: () => void }) {
  const { m } = useI18n();
  const t = m.pcm.import;
  const [importer, setImporter] = useState("");
  const [requests, setRequests] = useState<ProtheusScRequest[]>([]);
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [suppliers, setSuppliers] = useState<CatalogChoice[]>([]);
  const [requesterByFile, setRequesterByFile] = useState<Record<string, string>>({});
  const [supplierBySc, setSupplierBySc] = useState<Record<string, string>>({});
  const [bulkSupplier, setBulkSupplier] = useState("");
  const [planBySc, setPlanBySc] = useState<Record<string, MrpPlanSuggestion>>({});
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [filial, setFilial] = useState("");
  const [importerRemembered, setImporterRemembered] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ text: string; tone: "success" | "warning" } | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const registeredRequesters = useMemo(
    () => options.filter(option => option.entity === "requester").map(option => option.value), [options]);

  useEffect(() => {
    if (!importer) { setSuppliers([]); setExisting(new Set()); return; }
    const controller = new AbortController();
    setError("");
    void (async () => {
      try {
        const [choices, list] = await Promise.all([
          loadCatalogChoices("suppliers", importer),
          readApiJson<{ items: { scNumber: string }[] }>(await apiFetch(
            `/api/v1/purchase-requests?importer=${encodeURIComponent(importer)}`, { cache: "no-store", signal: controller.signal })),
        ]);
        if (controller.signal.aborted) return;
        setSuppliers(choices);
        setExisting(new Set(list.items.map(item => item.scNumber.trim())));
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : getMessages().pcm.import.existingFailed);
      }
    })();
    return () => controller.abort();
  }, [importer]);

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFileName(file.name);
    setReading(true); setError(""); setNotice(null); setOutcomes({}); setRequests([]); setPlanBySc({});
    try {
      const parsed = await parseProtheusScXlsx(file, getMessages());
      const registered = options.filter(option => option.entity === "requester").map(option => option.value);
      const storage = browserStorage();
      const fileFilial = parsed[0]?.filial ?? "";
      const remembered = rememberedChoice(storage, "importer", fileFilial, importers.map(item => item.code));
      setFilial(fileFilial); setImporterRemembered(Boolean(remembered));
      if (remembered) setImporter(remembered);
      setRequesterByFile(Object.fromEntries([...new Set(parsed.map(item => item.requester))]
        .filter(Boolean).map(name => [name, matchRequester(name, registered) || rememberedChoice(storage, "requester", name, registered)])));
      setSupplierBySc({}); setBulkSupplier("");
      // A carga da planilha MRP sugere a data de recebimento do plano de cada SC (pela SC e, depois, pelas POs dela).
      const lookup = await loadMrpPlanLookup(path => apiFetch(path, { cache: "no-store" }), parsed.map(item => item.scNumber),
        parsed.flatMap(item => item.poNumbers));
      setPlanBySc(Object.fromEntries(mrpSuggestionsForImport(parsed, lookup)));
      setRequests(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : getMessages().pcm.import.headerMissing);
    } finally { setReading(false); }
  }

  const statusOf = (request: ProtheusScRequest) =>
    scImportStatus(request, existing, requesterByFile[request.requester] ?? "", supplierBySc[request.scNumber] ?? "");
  const ready = requests.filter(request => statusOf(request) === "new" && outcomes[request.scNumber]?.state !== "created");
  const supplierOptions = suppliers.map(item => ({ value: item.code, label: `${item.code} · ${item.name}` }));
  const requesterOptions = registeredRequesters.map(value => ({ value, label: value }));

  function applyBulkSupplier() {
    if (!bulkSupplier) return;
    setSupplierBySc(current => ({ ...current, ...Object.fromEntries(requests
      .filter(request => !current[request.scNumber]).map(request => [request.scNumber, bulkSupplier])) }));
  }

  async function submit() {
    if (!importer || ready.length === 0) return;
    setBusy(true); setError(""); setNotice(null);
    let created = 0; let failed = 0;
    const next: Record<string, Outcome> = { ...outcomes };
    for (const request of ready) {
      try {
        const response = await apiFetch("/api/v1/purchase-requests", {
          method: "POST",
          headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify(purchaseRequestCreateBody({ importer, request, requester: requesterByFile[request.requester],
            supplier: supplierBySc[request.scNumber], reason: automaticAuditReason,
            commercialPlanReceivedDate: planBySc[request.scNumber]?.receivedDate })),
        });
        if (!response.ok) await readApiJson<never>(response);
        next[request.scNumber] = { state: "created" }; created += 1;
        setExisting(current => new Set(current).add(request.scNumber.trim()));
      } catch (cause) {
        next[request.scNumber] = { state: "failed", message: cause instanceof Error ? cause.message : "" }; failed += 1;
      }
    }
    setOutcomes(next); setNotice({ text: t.done(created, failed), tone: failed > 0 ? "warning" : "success" }); setBusy(false);
    if (created > 0) {
      const storage = browserStorage();
      rememberChoice(storage, "importer", filial, importer);
      for (const request of ready) {
        if (next[request.scNumber]?.state === "created") rememberChoice(storage, "requester", request.requester, requesterByFile[request.requester]);
      }
      onImported();
    }
  }

  return <section className="card">
    <h2>{t.title}</h2>
    <div className="stack-form sc-import">
      <p className="muted">{t.help}</p>
      <div className="operational-fields sc-import-fields">
        <label>{t.importer}<SearchableSelect ariaLabel={t.importer} value={importer} onChange={setImporter}
          options={importers.map(item => ({ value: item.code, label: importerOptionLabel(item, m) }))} /></label>
        <FilePickerField label={t.file} fileName={fileName} chooseLabel={t.chooseFile} emptyLabel={t.noFileChosen} accept=".xlsx"
          disabled={reading || busy} onSelect={event => void chooseFile(event)} />
      </div>
      {filial && requests.length > 0 && <p><strong>{t.filialLabel}:</strong> {t.filialHint(filial, importerRemembered)}</p>}
      {importer && !importerAcceptsNewPos(importers.find(item => item.code === importer)) && <p className="notice warning" role="status">{m.pcm.importerNoCnpjWarning}</p>}
      {reading && <p role="status">{t.reading}</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className={`notice ${notice.tone}`} role="status">{notice.text}</p>}
      {requests.length > 0 && <div className="sc-import-preview">
        <h3>{t.previewTitle(requests.length)}</h3>
        {Object.keys(requesterByFile).length > 0 && <div className="sc-import-group">
          <h4>{t.requesterTitle}</h4>
          <div className="operational-fields sc-import-fields">
            {Object.keys(requesterByFile).map(name => <label key={name}>{name}
              <SearchableSelect ariaLabel={name} value={requesterByFile[name]} placeholder={t.requesterPlaceholder}
                onChange={value => setRequesterByFile(current => ({ ...current, [name]: value }))} options={requesterOptions} />
            </label>)}
          </div>
        </div>}
        <div className="operational-fields sc-import-fields">
          <label>{t.applyAll}<SearchableSelect ariaLabel={t.applyAll} value={bulkSupplier} placeholder={t.supplierPlaceholder}
            onChange={setBulkSupplier} options={supplierOptions} /></label>
          <div className="button-row">
            <button className="button secondary" type="button" disabled={!bulkSupplier || busy} onClick={applyBulkSupplier}>{t.applyAllButton}</button>
          </div>
        </div>
        <div className="table-scroll"><table className="sc-import-table"><thead><tr>
          <th>{t.columns.sc}</th><th>{t.columns.issueDate}</th><th>{t.columns.necessity}</th><th>{t.columns.mrpPlan}</th><th>{t.columns.requester}</th><th>{t.columns.orders}</th>
          <th>{t.columns.items}</th><th>{t.columns.supplier}</th><th>{t.columns.status}</th>
        </tr></thead><tbody>{requests.map(request => {
          const outcome = outcomes[request.scNumber];
          const status = statusOf(request);
          const label = outcome?.state === "created" ? t.status.created
            : outcome?.state === "failed" ? t.status.failed(outcome.message)
            : status === "new" ? t.status.new : status === "exists" ? t.status.exists
            : status === "needs-requester" ? t.status.needsRequester : t.status.needsSupplier;
          return <tr key={request.scNumber}>
            <td>{request.scNumber}</td><td>{formatDate(request.scDate) || "—"}</td><td>{formatDate(request.necessityDate) || "—"}</td><td>{formatDate(planBySc[request.scNumber]?.receivedDate) || "—"}</td><td>{request.requester || "—"}</td>
            <td>{request.poNumbers.join(", ") || "—"}</td><td>{request.itemCount}</td>
            <td>{status === "exists" ? "—" : <SearchableSelect ariaLabel={`${t.columns.supplier} ${request.scNumber}`}
              value={supplierBySc[request.scNumber] ?? ""} placeholder={t.supplierPlaceholder} options={supplierOptions}
              onChange={value => setSupplierBySc(current => ({ ...current, [request.scNumber]: value }))} />}</td>
            <td><span className={`badge ${outcome?.state === "created" ? "badge-success" : outcome?.state === "failed" ? "badge-danger" : statusBadge[status]}`}>{label}</span></td>
          </tr>;
        })}</tbody></table></div>
        <div className="button-row">
          <button className="button" type="button" disabled={busy || ready.length === 0} onClick={() => void submit()}>
            {busy ? t.submitting : ready.length === 0 ? t.nothing : t.submit(ready.length)}</button>
        </div>
      </div>}
    </div>
  </section>;
}
