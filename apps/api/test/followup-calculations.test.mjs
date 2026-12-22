import assert from "node:assert/strict";
import test from "node:test";
import { calculateE2e, calculateFollowup, calculateIpPlan, calculateProcess, checkShipmentDates, DEFAULT_E2E_TARGET_SET, e2eTargetSetFor,
  e2eDeadlineStatus, e2eDelayRange, E2E_DELAY_RANGES, invoiceTotals } from "../dist/followup-calculations.js";

test("classifies the total delay in the Power BI delay ranges", () => {
  assert.deepEqual([...E2E_DELAY_RANGES], ["inAdvance", "onTime", "upTo30", "days30To45", "days45To60", "days60To90",
    "days90To120", "days120Plus", "noData"]);
  const range = days => e2eDelayRange({ totalDelayDays: days });
  assert.equal(e2eDelayRange(null), "noData");
  assert.equal(range(null), "noData");
  assert.deepEqual([-1, 0, 1, 30].map(range), ["inAdvance", "onTime", "upTo30", "upTo30"]);
  assert.deepEqual([31, 45, 46, 60, 61, 90].map(range), ["days30To45", "days30To45", "days45To60", "days45To60",
    "days60To90", "days60To90"]);
  assert.deepEqual([91, 120, 121, 400].map(range), ["days90To120", "days90To120", "days120Plus", "days120Plus"]);
});

test("classifies the End to End total deadline status", () => {
  assert.equal(e2eDeadlineStatus(null), "noData");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: null }), "noData");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: 1 }), "late");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: 0 }), "onLimit");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: -1 }), "onLimit");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: -10 }), "onLimit");
  assert.equal(e2eDeadlineStatus({ totalDelayDays: -11 }), "onTime");
});

test("the status of an IP comes from its dates and its informed status, never from the invoice", () => {
  const status = process => calculateProcess(process).status;
  assert.equal(status({}), "AGUARDANDO EMBARQUE");
  assert.equal(status({ blDate: "2026-09-01" }), "AGUARDANDO CHEGADA");
  assert.equal(status({ blDate: "2026-09-01", arrivalDate: "2026-09-20" }), "DESEMBARAÇO");
  assert.equal(status({ deliveryDate: "2026-09-30" }), "ENTREGUE");
  assert.equal(status({ deliveryDate: "2026-09-30", logisticsStatus: "Cancelled" }), "CANCELADO");
  // Without BL, arrival or delivery, the Status of the Follow Up says whether it still waits for production.
  const waiting = calculateProcess({ logisticsStatus: " waiting production " });
  assert.deepEqual([waiting.status, waiting.statusSource], ["AGUARDANDO PRODUÇÃO", "informed"]);
  assert.equal(status({ logisticsStatus: "WAITING SHIPMENT" }), "AGUARDANDO EMBARQUE");
  // A date always wins over the informed status.
  assert.equal(status({ logisticsStatus: "WAITING PRODUCTION", blDate: "2026-09-01" }), "AGUARDANDO CHEGADA");
  assert.equal(status({ logisticsStatus: "WAITING PRODUCTION", arrivalDate: "2026-09-20" }), "AGUARDANDO EMBARQUE");
  assert.equal(status({ logisticsStatus: "WAITING PRODUCTION", deliveryDate: "2026-09-30" }), "ENTREGUE");
  // An invoice does not change it.
  const invoiced = calculateFollowup({ id: "item", orderedQuantity: "1", allocationQuantity: "1" },
    { logisticsStatus: "WAITING PRODUCTION" }, [{ kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item", number: "INV" }],
    "2026-10-04");
  assert.equal(invoiced.status, "AGUARDANDO PRODUÇÃO");
});

test("calculates price exactly and keeps unknown dates empty", () => {
  const result = calculateFollowup({ id: "item", orderedQuantity: "3.00000000", unitPrice: "0.10000000",
    currencyCode: "USD", allocationQuantity: "1.00000000" }, { transportMode: "SEA" }, [], "2026-10-04");
  assert.equal(result.totalPrice, "0.30000000");
  assert.equal(result.eta, null);
  assert.equal(result.ete, null);
  assert.equal(result.storageDueDate, null);
  assert.equal(result.ruptureRisk, null);
  assert.equal(result.status, "AGUARDANDO EMBARQUE");
  assert.equal(result.totalDelayDays, null);
});

test("derives shipment dates, customs alert and invoice comparison per allocated item", () => {
  const item = { id: "item-a", orderedQuantity: "100", unitPrice: "12.50", currencyCode: "USD",
    allocationQuantity: "40", necessityDate: "2026-11-01", scApprovalDate: "2026-08-01",
    poApprovalDate: "2026-08-05", poSentDate: "2026-08-06", targetOrderDays: 3 };
  const process = { transportMode: "SEA", etd: "2026-09-01", blDate: "2026-09-02", arrivalDate: "2026-10-01",
    duimpDate: "2026-10-02" };
  const docs = [
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-a", quantity: "40", unitPrice: "12.50", issueDate: "2026-09-01" },
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-b", quantity: "60", unitPrice: "13.00", issueDate: "2026-09-01" },
  ];
  const result = calculateFollowup(item, process, docs, "2026-10-04");
  assert.equal(result.eta, "2026-10-26");
  assert.equal(result.ete, "2026-11-05");
  assert.equal(result.storageDueDate, "2026-10-10");
  assert.equal(result.alert, "Conferir desembaraço");
  assert.equal(result.ruptureRisk, "RUPTURA");
  assert.equal(result.invoiceQuantity, "40.00000000");
  assert.equal(result.quantityMatchesInvoice, true);
  assert.equal(result.priceMatchesInvoice, true);
});

test("one PO item split across IPs keeps each allocation quantity and delivery dates independent", () => {
  const item = { id: "split-item", orderedQuantity: "100", unitPrice: "12.50", currencyCode: "USD" };
  const firstIp = calculateFollowup({ ...item, allocationQuantity: "40" },
    { transportMode: "SEA", etd: "2026-09-01", arrivalDate: "2026-10-20", deliveryDate: "2026-10-27" },
    [{ kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "split-item", quantity: "40", unitPrice: "12.50" }], "2026-11-01");
  const secondIp = calculateFollowup({ ...item, allocationQuantity: "60" },
    { transportMode: "SEA", etd: "2026-09-15", arrivalDate: "2026-11-10", deliveryDate: "2026-11-18" },
    [{ kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "split-item", quantity: "60", unitPrice: "12.50" }], "2026-11-01");
  assert.equal(firstIp.quantityMatchesInvoice, true);
  assert.equal(secondIp.quantityMatchesInvoice, true);
  assert.equal(firstIp.eta, "2026-10-26");
  assert.equal(secondIp.eta, "2026-11-09");
  assert.equal(firstIp.clearanceDays, 7);
  assert.equal(secondIp.clearanceDays, 8);
});

test("each allocation of a split item runs its own China departure stage", () => {
  const item = { id: "split-item", orderedQuantity: "100", unitPrice: "12.50", currencyCode: "USD",
    poSentDate: "2026-08-01", demandType: "MTS" };
  const firstIp = calculateFollowup({ ...item, allocationQuantity: "40", actualFactoryShipDate: "2026-08-10" },
    { actualPortDepartureDate: "2026-08-20" }, [], "2026-08-30");
  const secondIp = calculateFollowup({ ...item, allocationQuantity: "60", actualFactoryShipDate: "2026-08-15" },
    { actualPortDepartureDate: "2026-09-05" }, [], "2026-08-30");
  assert.deepEqual([firstIp.e2e.stages.T3.actualDays, firstIp.e2e.stages.T3.delayDays], [19, -11]);
  assert.deepEqual([secondIp.e2e.stages.T3.actualDays, secondIp.e2e.stages.T3.delayDays], [35, 5]);
});

test("confirmed dates take precedence and delivered shipment has no alert", () => {
  const result = calculateFollowup({ id: "item", necessityDate: "2026-12-31" },
    { transportMode: "AIR", etd: "2026-09-01", etaConfirmed: "2026-09-03",
      eteConfirmed: "2026-09-05", arrivalDate: "2026-09-03", deliveryDate: "2026-09-05" },
    [], "2026-10-04");
  assert.equal(result.eta, "2026-09-03");
  assert.equal(result.ete, "2026-09-05");
  assert.equal(result.storageDueDate, "2026-09-08");
  assert.equal(result.status, "ENTREGUE");
  assert.equal(result.alert, "—");
  assert.equal(result.ruptureRisk, null);
});

test("documents assigned to another PO item do not advance this item", () => {
  const result = calculateFollowup({ id: "item-a", allocationQuantity: "10" }, { etd: "2026-10-10" }, [
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-a", quantity: "10" },
    { kind: "NF", status: "ACTIVE", purchaseOrderItemId: "item-b", issueDate: "2026-10-03" },
  ], "2026-10-04");
  assert.equal(result.status, "AGUARDANDO EMBARQUE");
  assert.equal(result.billDate, null);
  assert.equal(result.nfIssueDate, null);
});

test("BL number and date come from the IP, so every item in the IP shares them", () => {
  const process = { transportMode: "SEA", etd: "2026-10-01", blNumber: "BL-IP-1", blDate: "2026-10-03" };
  const docs = [
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: null, quantity: null },
    // A legacy BL document is history only; it no longer drives the shipment dates.
    { kind: "BL", status: "ACTIVE", purchaseOrderItemId: null, number: "BL-OLD", issueDate: "2026-09-01" },
  ];
  const first = calculateFollowup({ id: "item-a", allocationQuantity: "60", poSentDate: "2026-08-01" }, process, docs, "2026-10-04");
  const second = calculateFollowup({ id: "item-b", allocationQuantity: "50" }, process, docs, "2026-10-04");
  for (const result of [first, second]) {
    assert.equal(result.billDate, "2026-10-03");
    assert.equal(result.billNumber, "BL-IP-1");
    assert.equal(result.status, "AGUARDANDO CHEGADA");
  }
  assert.equal(first.factoryLeadDays, 63);
  const withoutBl = calculateFollowup({ id: "item-a" }, { transportMode: "SEA", etd: "2026-10-01" }, docs, "2026-10-04");
  assert.equal(withoutBl.billDate, null);
  assert.equal(withoutBl.billNumber, null);
  assert.equal(withoutBl.status, "AGUARDANDO EMBARQUE");
});

test("invoice totals remain separated by currency and report incomplete lines", () => {
  const result = invoiceTotals([
    { kind: "INVOICE", status: "ACTIVE", currencyCode: "USD", quantity: "3", unitPrice: "0.10" },
    { kind: "INVOICE", status: "ACTIVE", currencyCode: "USD", amount: "5.20" },
    { kind: "INVOICE", status: "ACTIVE", currencyCode: "EUR", amount: "8.00" },
    { kind: "INVOICE", status: "ACTIVE", currencyCode: "USD" },
    { kind: "INVOICE", status: "CANCELLED", currencyCode: "USD", amount: "100" },
  ]);
  assert.deepEqual(result.amounts, [
    { currency: "EUR", amount: "8.00000000" }, { currency: "USD", amount: "5.50000000" },
  ]);
  assert.equal(result.incompleteLines, 1);
});

test("does not assume a transit or storage rule without a transport mode", () => {
  const result = calculateFollowup({ id: "item" }, { etd: "2026-09-01", arrivalDate: "2026-10-01" }, [], "2026-10-04");
  assert.equal(result.eta, null);
  assert.equal(result.storageDueDate, null);
});

test("an informed logistics status no longer freezes the status calculated from the dates", () => {
  const invoice = { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: null, number: "INV-1" };
  const result = calculateFollowup({ id: "item" }, { logisticsStatus: "WAITING SHIPMENT", transportMode: "SEA",
    etd: "2026-09-01", blDate: "2026-09-02", arrivalDate: "2026-10-01" }, [invoice], "2026-10-04");
  assert.equal(result.status, "DESEMBARAÇO");
  assert.equal(result.statusSource, "calculated");
  assert.equal(result.informedStatus, "WAITING SHIPMENT");

  const informedDelivered = calculateFollowup({ id: "item" }, { logisticsStatus: "DELIVERED", transportMode: "SEA",
    etd: "2026-08-01", blDate: "2026-08-02" }, [invoice], "2026-10-04");
  assert.equal(informedDelivered.status, "AGUARDANDO CHEGADA");
  assert.equal(informedDelivered.alert, "Conferir chegada da carga");
});

test("an informed cancellation still prevails over the dates", () => {
  const result = calculateFollowup({ id: "item" }, { logisticsStatus: "CANCELLED", blDate: "2026-09-02" }, [], "2026-10-04");
  assert.equal(result.status, "CANCELADO");
  assert.equal(result.statusSource, "informed");
  assert.equal(result.alert, "—");
});

test("product lines carry the invoice and NF numbers that apply to the item", () => {
  const result = calculateFollowup({ id: "item-a" }, { blDate: "2026-09-02" }, [
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-a", number: "INV-B" },
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: null, number: "INV-A" },
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-a", number: "INV-B" },
    { kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-b", number: "INV-OTHER" },
    { kind: "INVOICE", status: "CANCELLED", purchaseOrderItemId: null, number: "INV-OLD" },
    { kind: "NF", status: "ACTIVE", purchaseOrderItemId: null, number: "NF-2", issueDate: "2026-10-05" },
    { kind: "NF", status: "ACTIVE", purchaseOrderItemId: null, number: "NF-1", issueDate: "2026-10-03" },
  ], "2026-10-04");
  assert.deepEqual(result.invoiceNumbers, ["INV-A", "INV-B"]);
  assert.equal(result.nfNumber, "NF-1");
  assert.equal(result.nfIssueDate, "2026-10-03");
});

test("the IP summary shows its own status and calculated ETA/ETE beside the confirmed dates", () => {
  const docs = [{ kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: "item-a", number: "INV-1" }];
  const projected = calculateProcess({ transportMode: "SEA", etd: "2026-09-01", logisticsStatus: "WAITING SHIPMENT" }, docs);
  assert.deepEqual(projected, { status: "AGUARDANDO EMBARQUE", statusSource: "calculated",
    informedStatus: "WAITING SHIPMENT", eta: "2026-10-26", etaSource: "calculated", ete: "2026-11-05",
    eteSource: "calculated", transitDays: 55, storageDueDate: null });
  const confirmed = calculateProcess({ transportMode: "AIR", etd: "2026-09-01", etaConfirmed: "2026-09-03",
    eteConfirmed: "2026-09-06", blDate: "2026-09-01", arrivalDate: "2026-09-03" }, []);
  assert.equal(confirmed.status, "DESEMBARAÇO");
  assert.equal(confirmed.etaSource, "confirmed");
  assert.equal(confirmed.eteSource, "confirmed");
  assert.equal(confirmed.storageDueDate, "2026-09-08");
  assert.equal(calculateProcess({}, []).eta, null);
  assert.equal(calculateProcess({}, []).etaSource, null);
});

test("blocks only impossible effective-date sequences touched by the edit", () => {
  const current = { actualPortDepartureDate: "2026-09-10", arrivalDate: null, etd: "2026-09-05" };
  assert.deepEqual(checkShipmentDates(current, { arrivalDate: "2026-09-09" }).errors,
    ["Chegada efetiva antes da saída do porto (Departure)"]);
  assert.deepEqual(checkShipmentDates({ arrivalDate: "2026-10-01" }, { deliveryDate: "2026-09-30" }).errors,
    ["Entrega efetiva antes da chegada efetiva"]);
  assert.deepEqual(checkShipmentDates({ etd: "2026-09-05" }, { etaConfirmed: "2026-09-04" }).errors,
    ["ETA confirmada antes do ETD"]);
  assert.deepEqual(checkShipmentDates(current, { arrivalDate: "2026-10-20" }), { errors: [], warnings: [] });
});

test("keeps historical inconsistencies as warnings so the IP can still be edited", () => {
  // Already stored: arrival before departure. Editing another field must not be blocked.
  const historical = { actualPortDepartureDate: "2026-09-10", arrivalDate: "2026-09-09", etd: "2026-09-12",
    clearanceDate: "2026-09-08", etaConfirmed: "2026-10-01", eteConfirmed: "2026-09-30" };
  const result = checkShipmentDates(historical, { duimpNumber: "26BR1" });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, [
    "Chegada efetiva antes da saída do porto (Departure)",
    "Chegada efetiva antes do ETD",
    "Desembaraço antes da chegada efetiva",
    "ETE confirmada antes da ETA confirmada",
  ]);
  // Re-sending the same stored value is not a change.
  assert.deepEqual(checkShipmentDates(historical, { arrivalDate: "2026-09-09" }).errors, []);
  // Clearance before arrival is never blocked: it can happen with early customs registration.
  assert.deepEqual(checkShipmentDates({ arrivalDate: "2026-10-01" }, { clearanceDate: "2026-09-30" }).errors, []);
});

// End to End (aba End-to-End do Follow Up): prazo = fim real da etapa anterior + meta; T0 = necessidade − 4 meses + 4 dias.
const resistor = { id: "line-b", necessityDate: "2026-12-01", commercialPlanReceivedDate: "2026-08-03",
  scApprovalDate: "2026-08-21", poSentDate: "2026-08-24", demandType: "MTS" };
const shippedBySea = { transportMode: "SEA", etd: "2026-09-28", blDate: "2026-09-29", actualPortDepartureDate: "2026-09-30" };
const invoice = [{ kind: "INVOICE", status: "ACTIVE", purchaseOrderItemId: null, number: "HX1" }];

test("E2E stages chain each deadline on the previous actual date and use forecasts for open stages", () => {
  const { e2e } = calculateFollowup(resistor, shippedBySea, invoice, "2026-10-26");
  const row = code => { const stage = e2e.stages[code];
    return [stage.deadline, stage.actual, stage.source, stage.targetDays, stage.actualDays, stage.delayDays]; };
  assert.deepEqual(row("T0"), ["2026-08-05", "2026-08-03", "actual", 8, -2, -10]);
  assert.deepEqual(row("T1"), ["2026-08-11", "2026-08-21", "actual", 8, 18, 10]);
  assert.deepEqual(row("T2"), ["2026-08-28", "2026-08-24", "actual", 7, 3, -4]);
  assert.deepEqual(row("T3"), ["2026-09-23", "2026-09-30", "actual", 30, 37, 7]);
  assert.deepEqual(row("T4"), ["2026-11-24", "2026-11-22", "forecast", 55, 53, -2]);
  assert.deepEqual(row("T5"), ["2026-12-02", "2026-12-02", "forecast", 10, 10, 0]);
  assert.deepEqual([e2e.totalTargetDays, e2e.totalActualDays, e2e.totalDelayDays, e2e.bottleneck], [118, 119, 1, "T1"]);
  assert.deepEqual([e2e.demandType, e2e.air, e2e.currentStatus, e2e.arrivalYearMonth, e2e.targetSetValidFrom],
    ["mts", false, "AGUARDANDO CHEGADA", "2026-11", DEFAULT_E2E_TARGET_SET.validFrom]);
});

test("E2E targets follow the demand type and the transport mode", () => {
  const notMtsByAir = calculateFollowup({ ...resistor, demandType: "Não MTS" },
    { transportMode: "COURIER", etd: "2026-10-12" }, [], "2026-10-26").e2e;
  assert.equal(notMtsByAir.stages.T3.targetDays, 45);
  assert.equal(notMtsByAir.stages.T3.deadline, "2026-10-08");
  assert.equal(notMtsByAir.stages.T4.targetDays, 10);
  assert.equal(notMtsByAir.air, true);
  // Without a demand type the item is planned as Não MTS; without a mode there is no transit target.
  const unknown = calculateFollowup({ ...resistor, demandType: null }, { etd: "2026-10-12" }, [], "2026-10-26").e2e;
  assert.equal(unknown.demandType, "unknown");
  assert.equal(unknown.stages.T3.targetDays, 45);
  assert.equal(unknown.stages.T4.targetDays, null);
  assert.equal(unknown.totalTargetDays, null);
});

test("E2E target sets apply from their necessity date", () => {
  const sets = [DEFAULT_E2E_TARGET_SET, { ...DEFAULT_E2E_TARGET_SET, validFrom: "2026-11-15", t3MtsDays: 25, t4SeaDays: 50 }];
  assert.equal(e2eTargetSetFor(sets, "2026-12-01", "2026-10-26").validFrom, "2026-11-15");
  assert.equal(e2eTargetSetFor(sets, "2026-11-14", "2026-10-26").validFrom, DEFAULT_E2E_TARGET_SET.validFrom);
  assert.equal(e2eTargetSetFor(sets, null, "2026-10-26").validFrom, DEFAULT_E2E_TARGET_SET.validFrom);
  assert.equal(e2eTargetSetFor(sets, null, "2026-11-20").validFrom, "2026-11-15");
  const { e2e } = calculateFollowup(resistor, shippedBySea, invoice, "2026-10-26", sets);
  assert.equal(e2e.targetSetValidFrom, "2026-11-15");
  assert.deepEqual([e2e.stages.T3.targetDays, e2e.stages.T3.deadline], [25, "2026-09-18"]);
  assert.equal(e2e.stages.T4.targetDays, 50);
});

test("E2E of a balance without IP plans the HQ shipment from the PO and leaves later stages empty", () => {
  const e2e = calculateE2e(resistor, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null);
  assert.equal(e2e.stages.T3.deadline, "2026-09-23");
  assert.equal(e2e.stages.T3.actual, null);
  assert.equal(e2e.stages.T4.deadline, null);
  // T0 to T2 are known: their days and delays are summed, the shipment stages are left out.
  assert.deepEqual([e2e.totalActualDays, e2e.totalDelayDays, e2e.totalTargetDays], [19, -4, null]);
  assert.equal(e2e.bottleneck, "T1");
  // Without the commercial plan date the chain cannot start.
  const noPlan = calculateE2e({ ...resistor, commercialPlanReceivedDate: null }, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null);
  assert.deepEqual([noPlan.stages.T0.actualDays, noPlan.stages.T1.deadline, noPlan.stages.T1.actualDays], [null, null, null]);
});

test("E2E current stage follows the last actual date and is late only after its deadline", () => {
  const atSea = today => calculateFollowup(resistor, shippedBySea, invoice, today).e2e;
  // T3 has an actual date (departure), so the line is in T4 until it arrives; the T4 deadline is 2026-11-24.
  assert.deepEqual([atSea("2026-10-26").currentStage, atSea("2026-10-26").currentStageLate], ["T4", false]);
  assert.equal(atSea("2026-11-24").currentStageLate, false);
  assert.equal(atSea("2026-11-25").currentStageLate, true);
  // A missing date in the middle does not pull the line back: shipped without the PO sent date is still in T4.
  assert.equal(calculateFollowup({ ...resistor, poSentDate: null }, shippedBySea, invoice, "2026-10-26").e2e.currentStage, "T4");
  // The balance without IP waits for the HQ shipment (T3), due on 2026-09-23.
  const balance = calculateE2e(resistor, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-10-26");
  assert.deepEqual([balance.currentStage, balance.currentStageLate], ["T3", true]);
  const notStarted = calculateE2e({ necessityDate: "2026-12-01" }, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-07-31");
  assert.deepEqual([notStarted.currentStage, notStarted.currentStageLate], ["T0", false]);
});

test("E2E lines delivered or cancelled leave the flow; a stage without deadline is never late", () => {
  const delivered = calculateFollowup(resistor, { ...shippedBySea, arrivalDate: "2026-11-20", deliveryDate: "2026-11-28" },
    invoice, "2026-12-30").e2e;
  assert.deepEqual([delivered.currentStage, delivered.currentStageLate], [null, false]);
  const cancelled = calculateFollowup(resistor, { ...shippedBySea, logisticsStatus: "CANCELLED" }, invoice, "2026-12-30").e2e;
  assert.deepEqual([cancelled.currentStage, cancelled.currentStageLate], [null, false]);
  // Without a transport mode the transit has no target, so there is no deadline to miss.
  const noMode = calculateFollowup(resistor, { ...shippedBySea, transportMode: null }, invoice, "2027-06-01").e2e;
  assert.deepEqual([noMode.currentStage, noMode.stages.T4.deadline, noMode.currentStageLate], ["T4", null, false]);
  const noNeed = calculateE2e({}, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-10-26");
  assert.deepEqual([noNeed.currentStage, noNeed.stages.T0.deadline, noNeed.currentStageLate], ["T0", null, false]);
});

test("E2E accumulated delay adds the known stage delays from T0 on", () => {
  const { e2e } = calculateFollowup(resistor, shippedBySea, invoice, "2026-10-26");
  assert.deepEqual(["T0", "T1", "T2", "T3", "T4", "T5"].map(code => e2e.stages[code].accumulatedDelayDays), [-10, 0, -4, 3, 1, 1]);
  const noMode = calculateFollowup(resistor, { ...shippedBySea, transportMode: null }, invoice, "2026-10-26").e2e;
  assert.deepEqual(["T3", "T4", "T5"].map(code => noMode.stages[code].accumulatedDelayDays), [3, 3, 3]);
});

test("E2E total delay is the sum of the stage delays that exist, as SOMA on the End-to-End sheet", () => {
  // Without the SC approval, T1 and T2 cannot be counted; T0, T3, T4 and T5 still are.
  const { e2e } = calculateFollowup({ ...resistor, scApprovalDate: null }, shippedBySea, invoice, "2026-10-26");
  assert.deepEqual(["T0", "T1", "T2", "T3", "T4", "T5"].map(code => e2e.stages[code].delayDays), [-10, null, null, 7, -2, 0]);
  assert.deepEqual([e2e.totalTargetDays, e2e.totalActualDays, e2e.totalDelayDays], [118, 98, -5]);
  assert.deepEqual(["T0", "T1", "T2", "T3", "T4", "T5"].map(code => e2e.stages[code].accumulatedDelayDays),
    [-10, -10, -10, -3, -5, -5]);
  // The first row of the sheet: only T0 is filled and the total is its delay.
  const onlyPlan = calculateE2e({ necessityDate: "2026-01-01", commercialPlanReceivedDate: "2025-08-05" }, {},
    "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-10-26");
  assert.equal(onlyPlan.totalDelayDays, -39);
  // With no stage at all there is nothing to sum: the line stays without data.
  const nothing = calculateE2e({}, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-10-26");
  assert.deepEqual([nothing.totalActualDays, nothing.totalDelayDays, nothing.stages.T5.accumulatedDelayDays], [null, null, null]);
});

test("E2E T0 is due four months before the need date plus four days, as on the End-to-End sheet", () => {
  const deadline = necessityDate => calculateE2e({ necessityDate }, {}, "AGUARDANDO PRODUÇÃO", DEFAULT_E2E_TARGET_SET, null, "2026-10-26").stages.T0.deadline;
  assert.equal(deadline("2026-01-01"), "2025-09-05");
  // The month keeps the need day when it exists; the four days can cross into the next month.
  assert.equal(deadline("2026-06-30"), "2026-03-04");
  assert.equal(deadline("2026-06-28"), "2026-03-04");
  assert.equal(deadline(null), null);
  // The sheet's row: need 2026-01-01, plan received 2025-08-05, actual -31 and delay -39 days.
  const { stages } = calculateE2e({ necessityDate: "2026-01-01", commercialPlanReceivedDate: "2025-08-05" }, {}, "AGUARDANDO PRODUÇÃO",
    DEFAULT_E2E_TARGET_SET, null, "2026-10-26");
  assert.deepEqual([stages.T0.actualDays, stages.T0.delayDays], [-31, -39]);
});

test("the actual T3 end is the BL date: the ETD is only an estimate", () => {
  const item = { necessityDate: "2026-12-01", scApprovalDate: "2026-06-01", poSentDate: "2026-06-10" };
  const shipped = calculateE2e(item, { transportMode: "SEA", etd: "2026-08-20", blDate: "2026-08-25" }, "AGUARDANDO CHEGADA",
    DEFAULT_E2E_TARGET_SET, null, "2026-09-01");
  assert.equal(shipped.stages.T3.actual, "2026-08-25");
  assert.equal(shipped.stages.T3.source, "actual");
  const estimated = calculateE2e(item, { transportMode: "SEA", etd: "2026-08-20" }, "AGUARDANDO EMBARQUE",
    DEFAULT_E2E_TARGET_SET, null, "2026-08-01");
  assert.equal(estimated.stages.T3.actual, "2026-08-20");
  assert.equal(estimated.stages.T3.source, "forecast");
});

// Spec 2026-12-22-cartao-etd-planejado-design: the planned ETD is the T3 deadline (PO sent + 45 days Não MTS, 30 MTS), the planned
// ETA and ETE follow it in chain, and only a confirmed value after the planned one reports a delay.
test("the planned ETD is the PO sent date plus the T3 days, the latest one of the IP", () => {
  const sent = (poSentDate, demandType = "Não MTS") => ({ poSentDate, demandType, necessityDate: "2026-05-01" });
  const plan = (items, process = { transportMode: "SEA" }) => calculateIpPlan(process, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  assert.equal(plan([sent("2026-02-10")]).etdPlanned, "2026-03-27");
  assert.equal(plan([sent("2026-02-10", "MTS")]).etdPlanned, "2026-03-12");
  assert.equal(plan([sent("2026-02-10"), sent("2026-02-20")]).etdPlanned, "2026-04-06");
  // An item with no sent date or no demand type does not count; none that counts leaves no plan.
  assert.equal(plan([sent("2026-02-10"), sent(null), { poSentDate: "2026-06-01", demandType: null }]).etdPlanned, "2026-03-27");
  assert.deepEqual(plan([sent(null)]), { etd: null, etdSource: null, etdPlanned: null, etaPlanned: null, etePlanned: null,
    etdDelayDays: null, etaDelayDays: null, eteDelayDays: null });
  assert.equal(plan([]).etdPlanned, null);
});

test("the planned ETA and ETE follow the planned ETD in chain by the mode", () => {
  const items = [{ poSentDate: "2026-02-10", demandType: "Não MTS", necessityDate: "2026-05-01" }];
  const sea = calculateIpPlan({ transportMode: "SEA" }, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  assert.deepEqual([sea.etdPlanned, sea.etaPlanned, sea.etePlanned], ["2026-03-27", "2026-05-21", "2026-05-31"]);
  const air = calculateIpPlan({ transportMode: "AIR" }, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  assert.deepEqual([air.etdPlanned, air.etaPlanned, air.etePlanned], ["2026-03-27", "2026-04-06", "2026-04-16"]);
  // Without a mode the ETD is planned but the ETA is not.
  const noMode = calculateIpPlan({}, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  assert.deepEqual([noMode.etdPlanned, noMode.etaPlanned, noMode.etePlanned], ["2026-03-27", null, null]);
});

test("a typed ETD is confirmed and reports its delay only when it is after the planned one", () => {
  const items = [{ poSentDate: "2026-02-10", demandType: "Não MTS", necessityDate: "2026-05-01" }];
  const plan = process => calculateIpPlan({ transportMode: "SEA", ...process }, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  const late = plan({ etd: "2026-04-05" });
  assert.deepEqual([late.etd, late.etdSource, late.etdDelayDays], ["2026-04-05", "confirmed", 9]);
  assert.equal(plan({ etd: "2026-03-27" }).etdDelayDays, null);
  assert.equal(plan({ etd: "2026-03-20" }).etdDelayDays, null);
  const calculated = plan({});
  assert.deepEqual([calculated.etd, calculated.etdSource, calculated.etdDelayDays], ["2026-03-27", "calculated", null]);
  assert.deepEqual([calculateIpPlan({}, [], [DEFAULT_E2E_TARGET_SET]).etd, calculateIpPlan({}, [], [DEFAULT_E2E_TARGET_SET]).etdSource], [null, null]);
});

test("a confirmed ETA or ETE after the planned one reports its delay; the calculated ones never do", () => {
  const items = [{ poSentDate: "2026-02-10", demandType: "Não MTS", necessityDate: "2026-05-01" }];
  const plan = process => calculateIpPlan({ transportMode: "SEA", ...process }, items, [DEFAULT_E2E_TARGET_SET], "2026-12-22");
  const late = plan({ etaConfirmed: "2026-06-01", eteConfirmed: "2026-06-20" });
  assert.deepEqual([late.etaDelayDays, late.eteDelayDays], [11, 20]);
  const onTime = plan({ etaConfirmed: "2026-05-21", eteConfirmed: "2026-05-30" });
  assert.deepEqual([onTime.etaDelayDays, onTime.eteDelayDays], [null, null]);
  // A confirmed ETD that is late moves the calculated ETA, which is no confirmation: no delay is reported for it.
  const lateEtdOnly = plan({ etd: "2026-04-05" });
  assert.deepEqual([lateEtdOnly.etaDelayDays, lateEtdOnly.eteDelayDays], [null, null]);
  // Nothing planned, nothing to compare with.
  assert.equal(calculateIpPlan({ transportMode: "SEA", etaConfirmed: "2026-06-01" }, [], [DEFAULT_E2E_TARGET_SET]).etaDelayDays, null);
});

test("the summary of the IP keeps its values when the plan is added beside it", () => {
  const process = { transportMode: "SEA", etd: "2026-09-01", logisticsStatus: "WAITING SHIPMENT" };
  const summary = calculateProcess(process);
  assert.equal(summary.eta, "2026-10-26");
  assert.equal("etdPlanned" in summary, false);
});
