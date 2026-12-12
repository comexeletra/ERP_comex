import assert from "node:assert/strict";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

/** Every text of a dictionary, with its path; message functions are called with sample arguments. */
function texts(node, path = "") {
  if (typeof node === "string") return [[path, node]];
  if (typeof node === "function") {
    for (const args of [["x", "x", "x"], [1, 1, 1]]) {
      try {
        const value = node(...args);
        if (typeof value === "string") return [[path, value]];
      } catch { /* the sample arguments do not fit this function: try the next ones */ }
    }
    return [];
  }
  if (Array.isArray(node)) return node.flatMap((item, index) => texts(item, `${path}[${index}]`));
  if (node && typeof node === "object") return Object.entries(node).flatMap(([key, value]) => texts(value, path ? `${path}.${key}` : key));
  return [];
}

const dictionaries = { "pt-BR": ptBR, en, "zh-CN": zhCN };

/** Words that belong to the team, not to the person using the screen. */
const internalTerms = [
  { name: "API", pattern: /\bAPI\b/u },
  { name: "HML", pattern: /\bHML\b/u },
  { name: "outbox", pattern: /\boutbox\b/iu },
  { name: "payload", pattern: /\bpayloads?\b|载荷/iu },
  { name: "HTTP status", pattern: /\bHTTP\b/u },
  // Codes such as IP_SOURCE_CONFLICT belong to the data, not to the sentence.
  { name: "internal code", pattern: /\b[A-Z]{2,}(?:_[A-Z]{2,})+\b/u },
  // The test environment is the team's concern: a screen print is just a print of the screen.
  { name: "test environment", pattern: /\bna homologação\b|prints? d[ae]s? homologação|in homologation|homologation (prints|environment)|测试环境/iu },
];

for (const [locale, dictionary] of Object.entries(dictionaries)) {
  test(`${locale}: screen texts do not expose internal terms`, () => {
    const found = [];
    for (const [path, text] of texts(dictionary)) {
      for (const term of internalTerms) if (term.pattern.test(text)) found.push(`${path}: ${term.name} — ${text.slice(0, 90)}`);
    }
    assert.deepEqual(found, []);
  });
}

test("pt-BR: no text talks about re-reading data", () => {
  const found = texts(ptBR).filter(([, text]) => /releitura|relid/iu.test(text)).map(([path]) => path);
  assert.deepEqual(found, []);
});

/** Screen intros and help lines: the long explanations live in the onboarding guide, not above the table. */
const introKeys = new Set(["intro", "introValues", "currentIntro", "help", "helpSave", "description", "productFillHelp"]);
const maxIntroLength = 260;

for (const [locale, dictionary] of Object.entries(dictionaries)) {
  test(`${locale}: screen intros and help lines stay short`, () => {
    const tooLong = texts(dictionary)
      .filter(([path, text]) => !path.startsWith("onboarding") && introKeys.has(path.split(".").at(-1)) && text.length > maxIntroLength)
      .map(([path, text]) => `${path} (${text.length})`);
    assert.deepEqual(tooLong, []);
  });
}
