import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import nextConfig from "../next.config.ts";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Indicadores has three tabs, End to End last", async () => {
  const tabs = await source("components/ReportTabs.tsx");
  const hrefs = [...tabs.matchAll(/\{ key: "(\w+)", href: "([^"]+)" \}/gu)].map(match => [match[1], match[2]]);
  assert.deepEqual(hrefs, [["pre", "/reports/pre"], ["post", "/reports/post"], ["endToEnd", "/reports/end-to-end"]]);
  assert.match(tabs, /aria-current=\{section\.key === current \? "page" : undefined\}/u);
});

test("every Indicadores screen shows the tabs", async () => {
  const [reports, lines, picker, analysis, targets] = await Promise.all(["ReportsView", "E2eLinesView", "E2ePoPicker",
    "E2ePoAnalysis", "E2eTargetsView"].map(name => source(`components/${name}.tsx`)));
  assert.match(reports, /<ReportTabs current=\{scope\} \/>/u);
  for (const screen of [lines, picker, analysis, targets]) assert.match(screen, /<ReportTabs current="endToEnd" \/>/u);
});

// A saved link keeps its filters: Next carries the query over to the destination of a redirect.
test("the old End to End addresses redirect to the tab", async () => {
  assert.deepEqual(await nextConfig.redirects(), [
    { source: "/end-to-end/model", destination: "/reports/end-to-end", permanent: false },
    { source: "/end-to-end/:path*", destination: "/reports/end-to-end/:path*", permanent: false },
  ]);
});

test("nothing on screen links to the old addresses", async () => {
  for (const folder of ["app", "components", "lib"]) {
    const root = new URL(`../${folder}/`, import.meta.url);
    for (const file of await readdir(root, { recursive: true })) {
      if (!/\.tsx?$/u.test(file)) continue;
      const text = await readFile(new URL(file.replaceAll("\\", "/"), root), "utf8");
      assert.doesNotMatch(text, /["'`]\/end-to-end/u, `${folder}/${file}`);
    }
  }
});

test("the views of End to End are a smaller second row, apart from the Indicadores tabs", async () => {
  const [tabs, styles] = await Promise.all([source("components/E2eTabs.tsx"), source("app/styles/features/e2e.css")]);
  assert.match(tabs, /<nav className="tabs e2e-subtabs"/u);
  assert.match(styles, /\.e2e-subtabs \.tab \{/u);
});
