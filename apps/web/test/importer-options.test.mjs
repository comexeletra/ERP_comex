import assert from "node:assert/strict";
import test from "node:test";
import { importerOptionLabel, importerAcceptsNewPos } from "../lib/importer-options.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { en } from "../lib/i18n/en.ts";

const matriz = { code: "ELETRA INDUSTRIA E COMERCIO DE MEDIDORES ELETRICOS L", shortName: "ELETRA ENERGY-MATRIZ", cnpj: "12.115.480/0001-15" };
const legado = { code: "Eletra Matriz", shortName: null, cnpj: null };

test("an importer with CNPJ is listed by its short name and CNPJ", () => {
  assert.equal(importerOptionLabel(matriz, ptBR), "ELETRA ENERGY-MATRIZ · CNPJ 12.115.480/0001-15");
});

test("an importer without CNPJ says so, so nobody picks it for a new PO by mistake", () => {
  assert.equal(importerOptionLabel(legado, ptBR), "Eletra Matriz · sem CNPJ cadastrado");
  assert.equal(importerOptionLabel(legado, en), "Eletra Matriz · no CNPJ registered");
});

test("only a CNPJ in the registered format lets new POs be created", () => {
  assert.equal(importerAcceptsNewPos(matriz), true);
  assert.equal(importerAcceptsNewPos(legado), false);
  assert.equal(importerAcceptsNewPos({ code: "X", cnpj: "12115480000115" }), false);
  assert.equal(importerAcceptsNewPos(undefined), false);
});
