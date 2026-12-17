import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { homeHref, isSidebarItemActive, visibleSidebarGroups } from "../lib/sidebar-menu.ts";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const keys = groups => groups.map(group => [group.id, group.items.map(item => item.label)]);

const regular = { isMaster: false, roles: ["Compras"] };
const master = { isMaster: true, roles: ["Master"] };

test("the platform opens on Indicadores, and the brand and the login lead there", async () => {
  assert.equal(homeHref, "/reports/pre");
  const sidebar = await source("components/AppSidebar.tsx");
  const login = await source("app/login/page.tsx");
  assert.match(sidebar, /<Link className="sidebar-brand" href=\{homeHref\}/u);
  assert.match(login, /session\.mustChangePassword \? "\/change-password" : homeHref/u);
});

test("the menu starts with Indicadores and the guide, then the operation in process order, Cadastros and Apoio", () => {
  assert.deepEqual(keys(visibleSidebarGroups(regular)), [
    ["start", ["indicators", "onboarding", "flowchart"]],
    ["operation", ["preShipment", "productPortfolio", "postShipment", "followUp", "invoiceAudit"]],
    ["management", ["catalog"]],
    ["support", ["dataQuality", "sourceAudit", "linesWithoutIp", "linesWithoutPo"]],
  ]);
});

test("Indicadores opens the report pages, and the guide stays one click from the top", () => {
  const [start] = visibleSidebarGroups(regular);
  assert.deepEqual(start.items.map(item => [item.label, item.href]), [["indicators", "/reports/pre"], ["onboarding", "/onboarding"], ["flowchart", "/fluxos"]]);
  assert.deepEqual(start.items[0].match, ["/reports"]);
});

test("Solicitações de Compra is in Operation for Master, Administrador and PCM; access management is Master only", () => {
  for (const access of [master, { isMaster: false, roles: ["Administrador"] }, { isMaster: false, roles: ["PCM"] }]) {
    const operation = visibleSidebarGroups(access).find(group => group.id === "operation");
    assert.equal(operation.items.at(-1).label, "purchaseRequests", JSON.stringify(access));
    assert.equal(operation.items.at(-1).href, "/pcm");
  }
  const support = access => visibleSidebarGroups(access).find(group => group.id === "support").items.map(item => item.label);
  assert.deepEqual(support(master), ["dataQuality", "sourceAudit", "linesWithoutIp", "linesWithoutPo", "users", "outbox"]);
  assert.ok(!support({ isMaster: false, roles: ["Administrador"] }).includes("users"));
  assert.ok(!support({ isMaster: false, roles: ["PCM"] }).includes("outbox"));
  assert.ok(!visibleSidebarGroups(regular).find(group => group.id === "operation").items.some(item => item.label === "purchaseRequests"));
});

test("only Apoio can be collapsed; Indicadores, the guide and Cadastros have no heading", () => {
  const groups = visibleSidebarGroups(master);
  assert.deepEqual(groups.filter(group => group.collapsible).map(group => group.id), ["support"]);
  assert.deepEqual(groups.filter(group => !group.heading).map(group => group.id), ["start", "management"]);
  assert.equal(groups.find(group => group.id === "operation").heading, "operation");
  assert.equal(groups.find(group => group.id === "support").heading, "support");
  for (const group of groups) assert.ok(group.items.length > 0, `${group.id} has no item`);
});

test("no icon repeats in the menu", () => {
  const icons = visibleSidebarGroups(master).flatMap(group => group.items.map(item => item.icon));
  assert.equal(new Set(icons).size, icons.length, icons.join(", "));
});

test("each item and heading has its text in the three languages", () => {
  for (const [name, m] of Object.entries({ ptBR, en, zhCN })) {
    for (const group of visibleSidebarGroups(master)) {
      if (group.heading) assert.ok(m.sidebar.groups[group.heading], `${name} group ${group.heading}`);
      for (const item of group.items) assert.ok(m.sidebar.items[item.label], `${name} item ${item.label}`);
    }
  }
  // End to End is a tab of Indicadores, not a menu item; its name still labels the tab and the guide.
  assert.equal(ptBR.sidebar.items.endToEnd, "End to End");
  assert.equal(en.sidebar.items.endToEnd, "End to End");
});

test("an item is active on its own pages, and the portfolio is not active on the product lines", () => {
  const items = Object.fromEntries(visibleSidebarGroups(master).flatMap(group => group.items).map(item => [item.label, item]));
  assert.ok(isSidebarItemActive("/reports/pre", items.indicators));
  assert.ok(isSidebarItemActive("/reports/post", items.indicators));
  assert.ok(isSidebarItemActive("/reports/end-to-end/po", items.indicators));
  assert.equal(items.endToEnd, undefined);
  assert.ok(isSidebarItemActive("/", items.preShipment));
  assert.ok(isSidebarItemActive("/purchase-orders/abc", items.preShipment));
  assert.ok(!isSidebarItemActive("/purchase-orders/lines", items.preShipment));
  assert.ok(isSidebarItemActive("/purchase-orders/lines", items.productPortfolio));
  assert.ok(isSidebarItemActive("/processes/123", items.postShipment));
  assert.ok(isSidebarItemActive("/catalog", items.catalog));
  assert.ok(!isSidebarItemActive("/catalog/values", items.catalog));
  assert.ok(!isSidebarItemActive("/reports/pre", items.preShipment));
});
