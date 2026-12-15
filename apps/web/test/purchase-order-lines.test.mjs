import assert from "node:assert/strict";
import test from "node:test";
import { activeProductLineFilterCount, e2eDeadlineStatuses, e2eDelayRanges, e2eOptionsQuery, e2eOverviewFilterCount, e2eStageCodes,
  e2eStageFilterBody,
  e2eSummaryQuery, emptyE2eStageFilter, emptyProductLineFilters, nextChartSelection, parseE2eStageFilter,
  parseProductLineFilters, productLineFilterBody, productLineQuery, productLineStatuses, withE2eLists,
  withProductLineStatus } from "../lib/purchase-order-lines.ts";

test("product line filters round-trip through the URL and ignore invalid values", () => {
  const filters = parseProductLineFilters(new URLSearchParams(
    "ipNumber=IP-1&status=AGUARDANDO%20CHEGADA&etaFrom=2026-10-01&etaTo=31/10/2026&situation=all"));
  assert.equal(filters.ipNumber, "IP-1");
  assert.deepEqual(filters.status, ["AGUARDANDO CHEGADA"]);
  assert.equal(filters.etaFrom, "2026-10-01");
  assert.equal(filters.etaTo, "");
  assert.equal(filters.situation, "all");
  assert.deepEqual(parseProductLineFilters(new URLSearchParams("status=WAITING")).status, []);
  assert.equal(parseProductLineFilters(new URLSearchParams("")).situation, "open");
  const query = productLineQuery(filters, 2, 50);
  assert.equal(query.get("status"), "AGUARDANDO CHEGADA");
  assert.equal(query.get("page"), "2");
  assert.equal(query.has("etaTo"), false);
  assert.deepEqual(productLineFilterBody(emptyProductLineFilters), { situation: "open" });
});

test("the list filters keep several values in the URL, repeating the key, and send them to the API", () => {
  const filters = parseProductLineFilters(new URLSearchParams("status=ENTREGUE&status=WAITING&status=A%20DISTRIBUIR"
    + "&status=AGUARDANDO%20PRODU%C3%87%C3%83O&status=ENTREGUE&group=Energy&group=%20Water%20&group=&importers=FOR"
    + "&purchaseOrders=PO-9&purchaseOrders=PO-10&ipNumbers=IP-1&productCodes=P-2"));
  // Statuses keep the order of the list; invalid, empty and repeated values are dropped. A DISTRIBUIR of an older
  // link is now part of AGUARDANDO PRODUÇÃO, so it is dropped too.
  assert.deepEqual(filters.status, ["AGUARDANDO PRODUÇÃO", "ENTREGUE"]);
  assert.deepEqual([filters.group, filters.importers, filters.purchaseOrders, filters.ipNumbers, filters.productCodes],
    [["Energy", "Water"], ["FOR"], ["PO-9", "PO-10"], ["IP-1"], ["P-2"]]);
  assert.deepEqual(productLineFilterBody(filters), { situation: "open", status: ["AGUARDANDO PRODUÇÃO", "ENTREGUE"],
    group: ["Energy", "Water"], importers: ["FOR"], purchaseOrders: ["PO-9", "PO-10"], ipNumbers: ["IP-1"], productCodes: ["P-2"] });
  const query = productLineQuery(filters, 1, 50);
  assert.deepEqual(query.getAll("status"), ["AGUARDANDO PRODUÇÃO", "ENTREGUE"]);
  assert.deepEqual(query.getAll("purchaseOrders"), ["PO-9", "PO-10"]);
  assert.deepEqual(parseProductLineFilters(query), filters);
  // "Todas" sends nothing; a list counts as one filter.
  for (const key of ["status", "group", "purpose", "importers", "purchaseOrders", "ipNumbers", "productCodes"]) {
    assert.deepEqual(emptyProductLineFilters[key], [], key);
  }
  assert.equal(activeProductLineFilterCount(filters), 6);
});

test("choosing a delivered or cancelled status shows every situation, as the API applies it", () => {
  for (const status of ["ENTREGUE", "CANCELADO"]) {
    assert.deepEqual(productLineFilterBody(withProductLineStatus(emptyProductLineFilters, [status])),
      { situation: "all", status: [status] });
  }
  assert.equal(withProductLineStatus(emptyProductLineFilters, ["DESEMBARAÇO", "ENTREGUE"]).situation, "all");
  // An open status, or clearing the status, keeps the situation chosen on the form.
  assert.equal(withProductLineStatus(emptyProductLineFilters, ["DESEMBARAÇO"]).situation, "open");
  const all = withProductLineStatus(emptyProductLineFilters, ["ENTREGUE"]);
  assert.deepEqual(withProductLineStatus(all, []), { ...emptyProductLineFilters, situation: "all" });
  // The statuses keep the order of the list.
  assert.deepEqual(withProductLineStatus(emptyProductLineFilters, ["ENTREGUE", "AGUARDANDO PRODUÇÃO"]).status,
    ["AGUARDANDO PRODUÇÃO", "ENTREGUE"]);
});

test("the IP filter keeps the lines with an IP or only the balance without IP, in the URL and the API body", () => {
  assert.deepEqual([...productLineStatuses], ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE", "AGUARDANDO CHEGADA",
    "DESEMBARAÇO", "ENTREGUE", "CANCELADO"]);
  assert.equal(emptyProductLineFilters.ip, "");
  for (const ip of ["with", "without"]) {
    const filters = parseProductLineFilters(new URLSearchParams(`ip=${ip}`));
    assert.equal(filters.ip, ip);
    assert.deepEqual(productLineFilterBody(filters), { situation: "open", ip });
    assert.equal(productLineQuery(filters, 1, 50).get("ip"), ip);
    assert.equal(e2eSummaryQuery(filters, emptyE2eStageFilter).get("ip"), ip);
    assert.equal(activeProductLineFilterCount(filters), 1);
  }
  assert.equal(parseProductLineFilters(new URLSearchParams("ip=sem")).ip, "");
  assert.equal(productLineQuery(emptyProductLineFilters, 1, 50).has("ip"), false);
});

test("on the End to End screen a text filter from an older link becomes one value of its list", () => {
  const filters = withE2eLists(parseProductLineFilters(new URLSearchParams(
    "purchaseOrder=PO-1&importer=%20FOR%20&ipNumber=IP-1&ipNumbers=IP-1&product=P-2&productCodes=P-1")));
  assert.deepEqual([filters.importer, filters.purchaseOrder, filters.ipNumber, filters.product], ["", "", "", ""]);
  assert.deepEqual([filters.importers, filters.purchaseOrders, filters.ipNumbers, filters.productCodes],
    [["FOR"], ["PO-1"], ["IP-1"], ["P-1", "P-2"]]);
  assert.deepEqual(withE2eLists(emptyProductLineFilters), emptyProductLineFilters);
});

test("a chart click keeps only its category, Ctrl+click adds or removes it, as in Power BI", () => {
  assert.deepEqual(nextChartSelection([], "ENTREGUE", false), ["ENTREGUE"]);
  assert.deepEqual(nextChartSelection(["ENTREGUE", "DESEMBARAÇO"], "ENTREGUE", false), ["ENTREGUE"]);
  assert.deepEqual(nextChartSelection(["DESEMBARAÇO"], "ENTREGUE", false), ["ENTREGUE"]);
  // Clicking the only category selected clears it.
  assert.deepEqual(nextChartSelection(["ENTREGUE"], "ENTREGUE", false), []);
  assert.deepEqual(nextChartSelection(["DESEMBARAÇO"], "ENTREGUE", true), ["DESEMBARAÇO", "ENTREGUE"]);
  assert.deepEqual(nextChartSelection(["DESEMBARAÇO", "ENTREGUE"], "ENTREGUE", true), ["DESEMBARAÇO"]);
});

test("the End to End stage filter round-trips through the URL and joins the line filters", () => {
  const filter = parseE2eStageFilter(new URLSearchParams("stage=T3&view=reached&late=true&ipNumber=IP-1"));
  assert.deepEqual(filter, { stage: "T3", view: "reached", late: true, deadline: [], delayRange: [], demandType: "", modal: "" });
  assert.deepEqual(parseE2eStageFilter(new URLSearchParams("stage=T9&view=all&late=1")), emptyE2eStageFilter);
  assert.deepEqual(emptyE2eStageFilter, { stage: "", view: "current", late: false, deadline: [], delayRange: [], demandType: "", modal: "" });
  assert.deepEqual(e2eStageFilterBody(filter), { stage: "T3", view: "reached", late: "true" });
  // The default view is not sent, so the API default applies.
  assert.deepEqual(e2eStageFilterBody({ stage: "T0", view: "current", late: false, deadline: [], delayRange: [], demandType: "", modal: "" }), { stage: "T0" });
  assert.deepEqual(e2eStageFilterBody(emptyE2eStageFilter), {});
  const query = productLineQuery(emptyProductLineFilters, 1, 50, filter);
  assert.deepEqual([query.get("stage"), query.get("view"), query.get("late"), query.get("situation")], ["T3", "reached", "true", "open"]);
  assert.deepEqual(productLineFilterBody(emptyProductLineFilters, { stage: "T5", view: "current", late: true, deadline: [], delayRange: [], demandType: "", modal: "" }),
    { situation: "open", stage: "T5", late: "true" });
  assert.deepEqual([...e2eStageCodes], ["T0", "T1", "T2", "T3", "T4", "T5"]);
});

test("the End to End deadline filter goes to the lines, the export and the summary", () => {
  assert.deepEqual([...e2eDeadlineStatuses], ["onTime", "onLimit", "late", "noData"]);
  const filter = parseE2eStageFilter(new URLSearchParams("stage=T4&late=true&deadline=late"));
  assert.deepEqual(filter.deadline, ["late"]);
  assert.deepEqual(parseE2eStageFilter(new URLSearchParams("deadline=atrasado")).deadline, []);
  assert.deepEqual(e2eStageFilterBody(filter), { stage: "T4", late: "true", deadline: ["late"] });
  assert.equal(productLineQuery(emptyProductLineFilters, 1, 50, filter).get("deadline"), "late");
  // The summary takes the same filters as the table, without the page.
  const filters = { ...emptyProductLineFilters, status: ["AGUARDANDO CHEGADA"], ipNumber: " IP-1 " };
  assert.deepEqual(Object.fromEntries(e2eSummaryQuery(filters, { ...emptyE2eStageFilter, deadline: ["noData"] })),
    { situation: "open", ipNumber: "IP-1", status: "AGUARDANDO CHEGADA", deadline: "noData" });
  assert.deepEqual(Object.fromEntries(e2eSummaryQuery(emptyProductLineFilters, emptyE2eStageFilter)), { situation: "open" });
  // The product line filters shared with the Linhas de produto screen do not change.
  assert.equal("deadline" in emptyProductLineFilters, false);
});

test("the deadline and delay range charts keep several categories in the URL, in the order of the chart", () => {
  const filter = parseE2eStageFilter(new URLSearchParams("deadline=noData&deadline=late&deadline=foo&deadline=late"
    + "&delayRange=days30To45&delayRange=upTo30"));
  assert.deepEqual([filter.deadline, filter.delayRange], [["late", "noData"], ["upTo30", "days30To45"]]);
  const query = productLineQuery(emptyProductLineFilters, 1, 50, filter);
  assert.deepEqual([query.getAll("deadline"), query.getAll("delayRange")], [["late", "noData"], ["upTo30", "days30To45"]]);
  assert.deepEqual(parseE2eStageFilter(query), filter);
  assert.deepEqual(e2eSummaryQuery(emptyProductLineFilters, filter).getAll("deadline"), ["late", "noData"]);
});

test("the collapsed filter bar counts the filters that change the table", () => {
  assert.equal(activeProductLineFilterCount(emptyProductLineFilters), 0);
  assert.equal(activeProductLineFilterCount({ ...emptyProductLineFilters, ipNumber: "  " }), 0);
  assert.equal(activeProductLineFilterCount({ ...emptyProductLineFilters, ipNumber: "IP-1", status: ["ENTREGUE"],
    etaFrom: "2026-10-01", situation: "all" }), 4);
});

test("the End to End delay range filter goes to the lines, the export and the summary", () => {
  assert.deepEqual([...e2eDelayRanges], ["inAdvance", "onTime", "upTo30", "days30To45", "days45To60", "days60To90",
    "days90To120", "days120Plus", "noData"]);
  const filter = parseE2eStageFilter(new URLSearchParams("deadline=late&delayRange=days30To45"));
  assert.deepEqual(filter.delayRange, ["days30To45"]);
  assert.deepEqual(parseE2eStageFilter(new URLSearchParams("delayRange=30-45")).delayRange, []);
  assert.deepEqual(e2eStageFilterBody(filter), { deadline: ["late"], delayRange: ["days30To45"] });
  assert.equal(productLineQuery(emptyProductLineFilters, 1, 50, filter).get("delayRange"), "days30To45");
  assert.deepEqual(Object.fromEntries(e2eSummaryQuery(emptyProductLineFilters,
    { ...emptyE2eStageFilter, deadline: ["late"], delayRange: ["upTo30"] })),
    { situation: "open", deadline: "late", delayRange: "upTo30" });
  assert.deepEqual(Object.fromEntries(e2eSummaryQuery(emptyProductLineFilters, { ...emptyE2eStageFilter, delayRange: ["noData"] })),
    { situation: "open", delayRange: "noData" });
});

test("the End to End scenario filters the lines and the summary takes the same filters as the table", () => {
  const filter = parseE2eStageFilter(new URLSearchParams("demandType=mts&modal=air&stage=T4&late=true"));
  assert.deepEqual([filter.demandType, filter.modal], ["mts", "air"]);
  const invalid = parseE2eStageFilter(new URLSearchParams("demandType=MTS&modal=road"));
  assert.deepEqual([invalid.demandType, invalid.modal], ["", ""]);
  assert.deepEqual(e2eStageFilterBody(filter), { stage: "T4", late: "true", demandType: "mts", modal: "air" });
  const summary = e2eSummaryQuery(emptyProductLineFilters, filter);
  assert.deepEqual(Object.fromEntries(summary), { situation: "open", stage: "T4", late: "true", demandType: "mts", modal: "air" });
  assert.equal(summary.has("page"), false);
});

test("the group, purpose and necessity filters round-trip through the URL and go to the API", () => {
  const filters = parseProductLineFilters(new URLSearchParams(
    "group=Energy&purpose=Estoque%20Revenda&necessityFrom=2026-11-01&necessityTo=2026-11-30"));
  assert.deepEqual([filters.group, filters.purpose, filters.necessityFrom, filters.necessityTo],
    [["Energy"], ["Estoque Revenda"], "2026-11-01", "2026-11-30"]);
  const invalid = parseProductLineFilters(new URLSearchParams("necessityFrom=01/11/2026&necessityTo=2026-11"));
  assert.deepEqual([invalid.necessityFrom, invalid.necessityTo], ["", ""]);
  assert.deepEqual(productLineFilterBody({ ...filters, group: [" Energy "] }), { situation: "open", group: ["Energy"],
    purpose: ["Estoque Revenda"], necessityFrom: "2026-11-01", necessityTo: "2026-11-30" });
  assert.deepEqual(Object.fromEntries(e2eSummaryQuery({ ...emptyProductLineFilters, group: ["  "] }, emptyE2eStageFilter)), { situation: "open" });
  for (const key of ["necessityFrom", "necessityTo"]) assert.equal(emptyProductLineFilters[key], "", key);
});

test("the necessity and ETA date trees keep their items in the URL and send them to the API", () => {
  const filters = parseProductLineFilters(new URLSearchParams("necessityDates=2026-03&necessityDates=2026-04-15&necessityDates=26"
    + "&necessityBlank=true&etaDates=2026&etaFrom=2026-01-01&etaBlank=false"));
  // An item that is no year, month or day is dropped; the blank is only the word true.
  assert.deepEqual([filters.necessityDates, filters.necessityBlank, filters.etaDates, filters.etaBlank],
    [["2026-03", "2026-04-15"], true, ["2026"], false]);
  const body = productLineFilterBody(filters);
  assert.deepEqual([body.necessityDates, body.necessityBlank, body.etaDates, body.etaBlank, body.etaFrom],
    [["2026-03", "2026-04-15"], "true", ["2026"], undefined, "2026-01-01"]);
  assert.deepEqual(parseProductLineFilters(productLineQuery(filters, 1, 50)), filters);
  // No item chosen is the key without a value, which the API reads as the tree keeping no line; no tree is no key.
  const none = { ...emptyProductLineFilters, etaDates: [] };
  assert.deepEqual(productLineQuery(none, 1, 50).getAll("etaDates"), [""]);
  assert.deepEqual(parseProductLineFilters(productLineQuery(none, 1, 50)).etaDates, []);
  assert.equal(productLineQuery(emptyProductLineFilters, 1, 50).has("etaDates"), false);
  assert.equal(parseProductLineFilters(new URLSearchParams("")).necessityDates, null);
  // A link of an older version with a relative period opens without it, and its dates stay.
  const older = parseProductLineFilters(new URLSearchParams("necessityPeriod=month:0:0&necessityFrom=2026-11-01&necessityTo=2026-11-30"));
  assert.equal("necessityPeriod" in older, false);
  assert.deepEqual([older.necessityFrom, older.necessityTo], ["2026-11-01", "2026-11-30"]);
  assert.equal(productLineQuery(older, 1, 50).has("necessityPeriod"), false);
  // De/Até and items of a date count as one filter.
  assert.equal(activeProductLineFilterCount(filters), 2);
  assert.equal(e2eOverviewFilterCount({ ...emptyProductLineFilters, etaBlank: true, etaFrom: "2026-01-01" }, emptyE2eStageFilter), 1);
});

test("the options of the form follow the fields of the form being edited and nothing else", () => {
  const filters = { ...emptyProductLineFilters, status: ["ENTREGUE"], ip: "with", group: ["Water"], purpose: ["Despesa"], importers: ["FOR"],
    purchaseOrders: ["PO-9"], ipNumbers: ["IP-1"], productCodes: ["P-2"], necessityFrom: "2026-01-01", necessityDates: ["2026-03"],
    necessityBlank: true, etaTo: "2026-12-31", etaDates: [], ipNumber: "text", product: "text", situation: "all" };
  const query = e2eOptionsQuery(filters);
  assert.deepEqual([...new Set(query.keys())].sort(), ["etaDates", "etaTo", "group", "importers", "ip", "ipNumbers", "necessityBlank",
    "necessityDates", "necessityFrom", "productCodes", "purchaseOrders", "purpose", "situation", "status"]);
  assert.deepEqual(query.getAll("etaDates"), [""]);
  // The text parts of the product lines screen are not form fields of this screen, and the stage and the charts are not in the query.
  assert.equal(query.has("ipNumber") || query.has("product") || query.has("stage") || query.has("deadline"), false);
  assert.equal(e2eOptionsQuery(emptyProductLineFilters).toString(), "situation=open");
});

test("the summary panel counts its own filters and the chart selections", () => {
  assert.equal(e2eOverviewFilterCount(emptyProductLineFilters, emptyE2eStageFilter), 0);
  assert.equal(e2eOverviewFilterCount({ ...emptyProductLineFilters, status: ["ENTREGUE"], group: ["Water"], purpose: ["Despesa"],
    necessityFrom: "2026-11-01", necessityTo: "2026-11-30" }, { ...emptyE2eStageFilter, deadline: ["late", "noData"], delayRange: ["upTo30"] }), 6);
  // One bound of the necessity period is one filter; the stage and the scenario are shown on the toolbar.
  assert.equal(e2eOverviewFilterCount({ ...emptyProductLineFilters, necessityTo: "2026-11-30" },
    { ...emptyE2eStageFilter, stage: "T3", demandType: "mts" }), 1);
});
