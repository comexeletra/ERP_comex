import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

const source = name => readFile(new URL(`../components/${name}`, import.meta.url), "utf8");
const screens = ["FollowupPanel.tsx", "ProcessPostShipmentPanel.tsx", "ProcessWorkspace.tsx", "NewOperationalRecord.tsx"];

test("every screen that edits the informed IP status uses the field that follows the dates", async () => {
  for (const name of screens) {
    const text = await source(name);
    assert.match(text, /IpLogisticsStatusField/u, `${name} must use IpLogisticsStatusField`);
    assert.doesNotMatch(text, /entity="logistics_status"/u, `${name} must not offer the free logistics_status selector`);
  }
});

test("the IP forms that carry the dates send the status the API will keep", async () => {
  for (const name of ["FollowupPanel.tsx", "ProcessPostShipmentPanel.tsx"]) {
    assert.match(await source(name), /logisticsStatusPayload\(/u, `${name} must send logisticsStatusPayload`);
  }
});

test("choosing Cancelled leads to the guided cancellation instead of saving the value", async () => {
  assert.match(await source("FollowupPanel.tsx"), /\/processes\/\$\{[^}]+\}\?cancelar=1/u);
  const panel = await source("ProcessPostShipmentPanel.tsx");
  assert.match(panel, /onCancelIp/u);
  const workspace = await source("ProcessWorkspace.tsx");
  assert.match(workspace, /cancelar/u);
  assert.match(workspace, /cancelOpen/u);
  assert.match(workspace, /<ProcessPostShipmentPanel id=\{id\} onCancelIp=/u);
});

test("the hints of the field exist in the three languages", () => {
  for (const messages of [ptBR, en, zhCN]) {
    assert.ok(messages.ipLogisticsStatus.derivedHint.length > 0);
    assert.ok(messages.ipLogisticsStatus.cancelHint.length > 0);
  }
});
