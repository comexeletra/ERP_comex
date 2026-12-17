import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const roteiro = readFileSync(new URL("docs/ROTEIRO_TESTE_PROCESSO_T0_T5.md", root), "utf8");
const messages = readFileSync(new URL("apps/web/lib/i18n/pt-BR.ts", root), "utf8");

/** Text of the `## <title>` section, up to the next `## `. */
function section(title) {
  const start = roteiro.search(new RegExp(`^## ${title}`, "m"));
  assert.ok(start >= 0, `missing section "${title}"`);
  const rest = roteiro.slice(start + 3);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

test("the roteiro has the preparation and the comparison sections", () => {
  for (const title of ["Antes de começar", "Como comparar"]) section(title);
  assert.match(section("Como comparar"), /hml-test-snapshot\.mjs diff/);
  assert.match(section("Como comparar"), /erp_po_totvs_hml_antes_teste/);
});

test("each stage T0 to T5 says screen, who, what to fill, what to check and takes a photo", () => {
  for (const stage of [0, 1, 2, 3, 4, 5]) {
    const text = section(`T${stage} `);
    for (const label of ["Tela", "Quem", "Preencher", "Conferir", "Foto"]) {
      assert.match(text, new RegExp(`^- \\*\\*${label}:\\*\\*`, "m"), `T${stage} lacks ${label}`);
    }
    assert.match(text, new RegExp(`hml-test-snapshot\\.mjs take t${stage}\\b`), `T${stage} lacks its photo`);
  }
});

test("the test case is the PO 022822 with its two IPs and the values to type", () => {
  const text = section("Antes de começar");
  for (const value of ["022822", "014213", "5134001820", "5901017704", "NH-003/2026", "NH-004/2026", "2026-01-07", "2026-02-05",
    "2026-02-10", "2026-03-30", "2026-05-20", "2026-05-27", "2026-05-13", "2026-05-21", "26BR0000666910-8", "26BR0000596602-8"]) {
    assert.ok(text.includes(value), `the gabarito lacks ${value}`);
  }
});

test("the PO lifecycle section covers every transition, its blocks and the expected-versus-obtained table", () => {
  const text = section("Ciclo de vida da PO");
  const labels = { close: "Encerrar PO", reopen: "Reabrir PO", cancel: "Cancelar PO", reactivate: "Reativar PO",
    delete: "Excluir da carteira", restore: "Restaurar PO" };
  for (const [key, label] of Object.entries(labels)) {
    assert.ok(text.includes(label), `lifecycle lacks ${label}`);
    assert.ok(messages.includes(`${key}: "${label}"`), `${label} is not a button label of pt-BR.ts`);
  }
  for (const code of ["PO_HAS_ACTIVE_ALLOCATIONS", "PO_NOT_ACTIVE", "PO_NOT_CLOSED"]) assert.ok(text.includes(code), code);
  assert.match(text, /Esperado × obtido/);
  assert.match(text, /Master|Administrador/);
});
