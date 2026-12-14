import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";
import { focusBadgePlacement, isAllowedVideoUrl, isOnboardingStage, ONBOARDING_CATALOG_STEPS, ONBOARDING_CHAPTERS,
  ONBOARDING_HELP_TOPICS, ONBOARDING_NCM_STEPS, ONBOARDING_PROCESS_SECTIONS, ONBOARDING_PROCESS_STEPS, ONBOARDING_SCREEN_KEYS, ONBOARDING_SCREENS, ONBOARDING_SHOT_SIZES,
  ONBOARDING_STAGES, ONBOARDING_STEP_TARGETS, ONBOARDING_TOPIC_STEPS, ONBOARDING_TOPICS, ONBOARDING_VIDEO_URLS, onboardingShotSrc, onboardingHelpForPath, onboardingHelpHref,
  onboardingProcessSections, onboardingStorageKey, onboardingTopicScreens, onboardingVideoUrl, parseOnboardingHelp, parseOnboardingProgress, visitChapter,
  writeOnboardingProgress } from "../lib/onboarding.ts";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const dictionaries = { ptBR, en, zhCN };
const [reportTabs, header, help, sidebar, page, guide, process, screens, walkthrough, video, styles, layout, topic, catalogPage,
  valuesPage, stageChips] = await Promise.all([source("components/ReportTabs.tsx"),
  source("components/PageHeader.tsx"), source("components/ScreenHelpLink.tsx"),
  source("lib/sidebar-menu.ts"), source("app/onboarding/page.tsx"), source("components/OnboardingGuide.tsx"),
  source("components/OnboardingProcess.tsx"), source("components/OnboardingScreens.tsx"),
  source("components/OnboardingWalkthrough.tsx"), source("components/OnboardingVideo.tsx"),
  source("app/styles/features/onboarding.css"), source("app/layout.tsx"), source("components/OnboardingTopic.tsx"),
  source("app/catalog/page.tsx"), source("app/catalog/values/page.tsx"), source("components/OnboardingStageChips.tsx"),
]);
const shotsFolder = new URL("../public/onboarding/", import.meta.url);

/** Width and height of a PNG, read from its IHDR chunk. */
async function pngSize(url) {
  const bytes = await readFile(url);
  assert.equal(bytes.toString("latin1", 1, 4), "PNG", url.pathname);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("the guide opens from the top of the sidebar for every role", () => {
  assert.match(page, /<OnboardingGuide key=\{initialHelp \?\? ""\} initialHelp=\{initialHelp\} \/>/u);
  assert.match(sidebar, /const startItems: SidebarItem\[\] = \[\s*\{ label: "indicators"[^\n]*\n\s*\{ label: "onboarding", href: "\/onboarding", icon: "guide" \}/u);
  assert.match(sidebar, /return \[\s*\{ id: "start", items: startItems \}/u);
  for (const [name, m] of Object.entries(dictionaries)) {
    assert.ok(m.sidebar.items.onboarding, name);
  }
});

test("the guide has five chapters in order: purpose, process, screens, Cadastros and NCM", () => {
  assert.deepEqual([...ONBOARDING_CHAPTERS], ["purpose", "process", "screens", "catalog", "ncm"]);
  for (const [name, m] of Object.entries(dictionaries)) {
    for (const chapter of ONBOARDING_CHAPTERS) assert.ok(m.onboarding.chapters[chapter], `${name}.${chapter}`);
  }
});

test("each screen of the guide is the sidebar item, or the Indicadores tab, with the same name and address", () => {
  assert.deepEqual(ONBOARDING_SCREENS.map(screen => screen.key), [...ONBOARDING_SCREEN_KEYS]);
  for (const screen of ONBOARDING_SCREENS) {
    if (screen.href.startsWith("/reports/") && screen.key !== "indicators") {
      assert.match(reportTabs, new RegExp(`\\{ key: "${screen.key}", href: "${screen.href}" \\}`, "u"), screen.key);
      continue;
    }
    assert.match(sidebar, new RegExp(`\\{ label: "${screen.key}", href: "${screen.href.replace(/\//gu, "\\/")}"`, "u"), screen.key);
  }
});

test("each screen of the guide is found from its address, detail pages included, and only those", () => {
  const cases = {
    "/": "preShipment", "/purchase-orders/abc-123": "preShipment", "/purchase-orders/new": "preShipment",
    "/purchase-orders/lines": "productPortfolio", "/processes": "postShipment", "/processes/abc-123": "postShipment",
    "/invoices/audit": "invoiceAudit", "/reports/end-to-end": "endToEnd", "/reports/end-to-end/po": "endToEnd",
    "/reports/pre": "indicators", "/reports/post": "indicators", "/quality": "dataQuality",
    "/onboarding": null, "/requests": null, "/purchase-orders-old": null, "/qualityx": null,
    // NCM rates is only about NCM; the other Cadastros pages open the Cadastros chapter, and pass `help="ncm"`
    // to the header while NCM is the open choice.
    "/catalog/ncm-rates": "ncm", "/catalog/ncm-rates/x": "ncm", "/catalog": "catalog", "/catalog/values": "catalog",
    "/catalog/reference-loads": "catalog", "/catalogx": null, "/catalog/ncm-ratesx": "catalog",
  };
  for (const [path, screen] of Object.entries(cases)) assert.equal(onboardingHelpForPath(path), screen, path);
  // The address of every screen in the guide leads back to it.
  for (const screen of ONBOARDING_SCREENS) assert.equal(onboardingHelpForPath(screen.href), screen.key, screen.href);
});

test("the help link opens the guide on the walkthrough of the screen, and odd queries are ignored", () => {
  assert.deepEqual([...ONBOARDING_TOPICS], ["catalog", "ncm"]);
  assert.deepEqual([...ONBOARDING_HELP_TOPICS], [...ONBOARDING_SCREEN_KEYS, "catalog", "ncm"]);
  assert.equal(onboardingHelpHref("invoiceAudit"), "/onboarding?tela=invoiceAudit");
  assert.equal(onboardingHelpHref("ncm"), "/onboarding?tela=ncm");
  assert.equal(parseOnboardingHelp("invoiceAudit"), "invoiceAudit");
  assert.equal(parseOnboardingHelp("ncm"), "ncm");
  assert.equal(parseOnboardingHelp("catalog"), "catalog");
  for (const value of [undefined, "", "Catalog", "__proto__", "toString", ["endToEnd", "quality"]]) {
    assert.equal(parseOnboardingHelp(value), null, String(value));
  }
  assert.match(header, /<ScreenHelpLink topic=\{help\} \/>/u);
  assert.match(help, /topic \?\? onboardingHelpForPath\(pathname\)/u);
  assert.match(help, /href=\{onboardingHelpHref\(current\)\}/u);
  assert.match(page, /parseOnboardingHelp\(\(await searchParams\)\[onboardingScreenParam\]\)/u);
  assert.match(page, /<OnboardingGuide key=\{initialHelp \?\? ""\} initialHelp=\{initialHelp\} \/>/u);
  assert.match(guide, /<OnboardingScreens initialScreen=\{initialScreen\} \/>/u);
  assert.match(guide, /<OnboardingTopic key=\{chapter\} topic=\{chapter\} fromHelp=\{initialHelp === chapter\} \/>/u);
  for (const [name, m] of Object.entries(dictionaries)) assert.ok(m.onboarding.help && m.onboarding.helpAria("x"), name);
});

test("Cadastros and entity values show the help link of the NCM chapter while NCM is the open choice", () => {
  assert.match(catalogPage,
    /<PageHeader eyebrow=\{m\.sidebar\.groups\.management\} title=\{t\.title\} help=\{resource === "ncms" \? "ncm" : undefined\} \/>/u);
  // Only the NCM view of entity values has the link: the other fields are not explained in the NCM chapter.
  assert.equal(valuesPage.match(/help="ncm"/gu)?.length, 1);
  assert.match(valuesPage, /if \(entity === "ncm"\) return <main className="shell">\s*<PageHeader help="ncm"/u);
});

test("the Cadastros and NCM walkthroughs open the screen of each step and are told in all three languages", async () => {
  assert.deepEqual(Object.keys(ONBOARDING_STEP_TARGETS), ["catalog", "entityValues", "ncmRates", "invoiceAudit"]);
  for (const href of Object.values(ONBOARDING_STEP_TARGETS)) {
    await readFile(new URL(`../app${href}/page.tsx`, import.meta.url));
  }
  assert.deepEqual(ONBOARDING_TOPIC_STEPS, { catalog: ONBOARDING_CATALOG_STEPS, ncm: ONBOARDING_NCM_STEPS });
  // Cadastros uses one generic example of entity values; NCM goes through its whole cycle, in order.
  assert.deepEqual([...new Set(ONBOARDING_CATALOG_STEPS.map(step => step.target))], ["catalog", "entityValues"]);
  assert.deepEqual([...new Set(ONBOARDING_NCM_STEPS.map(step => step.target))], Object.keys(ONBOARDING_STEP_TARGETS));
  assert.ok(ONBOARDING_CATALOG_STEPS.length >= 5 && ONBOARDING_NCM_STEPS.length >= 10);
  assert.match(topic, /<OnboardingWalkthrough steps=\{screen\.steps\} texts=\{steps\} name=\{name\} \/>/u);
  assert.match(topic, /const steps = texts\.steps\.slice\(screen\.first, screen\.first \+ screen\.steps\.length\);/u);
  assert.match(topic, /href=\{ONBOARDING_STEP_TARGETS\[screen\.target\]\}/u);
  assert.match(topic, /<OnboardingVideo slot=\{topic\} \/>/u);
  for (const item of ONBOARDING_TOPICS) {
    assert.ok(item in ONBOARDING_VIDEO_URLS, item);
    for (const [name, m] of Object.entries(dictionaries)) {
      const t = m.onboarding[item];
      assert.ok(m.onboarding.chapters[item] && t.heading && t.lead && t.notice && t.name && t.faqTitle, `${name}.${item}`);
      assert.equal(t.steps.length, ONBOARDING_TOPIC_STEPS[item].length, `${name}.${item}: texts × prints`);
      assert.equal(t.faq.length, ptBR.onboarding[item].faq.length, `${name}.${item}: questions`);
      for (const question of t.faq) assert.ok(question.question && question.answer, `${name}.${item}`);
    }
  }
});

// User decision (2026-11-25): Cadastros and NCM follow the layout of chapter 3, with the screens of the chapter and
// their stages on the side and, beside them, what the chosen screen is for and its part of the walkthrough.
test("the Cadastros and NCM chapters list their screens with stages beside the walkthrough, like chapter 3", () => {
  assert.deepEqual(onboardingTopicScreens("catalog").map(screen => [screen.target, screen.first, screen.steps.length]),
    [["catalog", 0, 2], ["entityValues", 2, 4]]);
  assert.deepEqual(onboardingTopicScreens("ncm").map(screen => [screen.target, screen.first, screen.steps.length]),
    [["catalog", 0, 2], ["entityValues", 2, 8], ["ncmRates", 10, 5], ["invoiceAudit", 15, 1]]);
  const invoiceAudit = ONBOARDING_SCREENS.find(screen => screen.key === "invoiceAudit");
  for (const item of ONBOARDING_TOPICS) {
    const list = onboardingTopicScreens(item);
    // Each screen appears once: the steps that open it are consecutive, and together they cover the chapter.
    assert.equal(new Set(list.map(screen => screen.target)).size, list.length, item);
    assert.deepEqual(list.flatMap(screen => screen.steps), [...ONBOARDING_TOPIC_STEPS[item]], item);
    for (const screen of list) {
      // A menu screen keeps its stages; master data serves every stage.
      assert.deepEqual(screen.stages, screen.target === "invoiceAudit" ? invoiceAudit.stages : [], screen.target);
    }
    for (const [name, m] of Object.entries(dictionaries)) {
      assert.deepEqual(Object.keys(m.onboarding[item].screens), list.map(screen => screen.target), `${name}.${item}`);
      for (const texts of Object.values(m.onboarding[item].screens)) assert.ok(texts.summary && texts.when, `${name}.${item}`);
    }
  }
  // Same pieces and classes as the list of chapter 3.
  for (const piece of [/<div className="onboarding-screens" ref=\{screensRef\}>/u, /<ul className="onboarding-screen-list"/u,
    /"onboarding-screen-option is-current" : "onboarding-screen-option"/u, /<OnboardingStageChips stages=\{item\.stages\} \/>/u,
    /<article className="card onboarding-screen" aria-labelledby=\{titleId\}>/u,
    /<p><strong>\{t\.screens\.when\}:<\/strong> \{item\.when\}<\/p>/u]) {
    assert.match(topic, piece);
    assert.match(screens, piece);
  }
});

test("the NCM chapter says that a reference rate is not the tax due", () => {
  assert.match(topic, /<p className=\{topic === "ncm" \? "notice warning" : "notice"\}>\{texts\.notice\}<\/p>/u);
  assert.match(ptBR.onboarding.ncm.notice, /não são o imposto devido/u);
  assert.match(en.onboarding.ncm.notice, /not the tax due/u);
  assert.match(zhCN.onboarding.ncm.notice, /不是应纳税额/u);
});

test("the process walkthrough goes through T0 to T5 in order, opening a screen of the menu at each step", () => {
  const stages = ONBOARDING_PROCESS_STEPS.map(step => step.section).filter(isOnboardingStage);
  assert.deepEqual([...new Set(stages)], [...ONBOARDING_STAGES]);
  assert.deepEqual(stages, [...stages].sort());
  for (const step of ONBOARDING_PROCESS_STEPS) assert.ok(ONBOARDING_SCREEN_KEYS.includes(step.screen), step.screen);
  for (const [name, m] of Object.entries(dictionaries)) {
    const texts = Object.values(m.onboarding.process.steps);
    assert.equal(texts.length, ONBOARDING_PROCESS_STEPS.length, `${name}: texts × prints`);
    // The first step of each stage starts with its code, so texts and highlighted prints stay in the same order.
    ONBOARDING_PROCESS_STEPS.forEach((step, k) => {
      if (isOnboardingStage(step.section) && ONBOARDING_PROCESS_STEPS[k - 1]?.section !== step.section) {
        assert.ok(texts[k].startsWith(step.section), `${name} ${k + 1}`);
      }
    });
  }
  for (const screen of ONBOARDING_SCREENS) {
    for (const stage of screen.stages) assert.ok(ONBOARDING_STAGES.includes(stage), `${screen.key}: ${stage}`);
  }
});

test("the process chapter lists its sections beside the walkthrough, like the screens chapters", () => {
  const sections = onboardingProcessSections();
  assert.deepEqual(sections.map(item => item.section), [...ONBOARDING_PROCESS_SECTIONS]);
  assert.deepEqual([...ONBOARDING_PROCESS_SECTIONS], ["overview", ...ONBOARDING_STAGES, "tracking"]);
  // Each section is one run of steps on one screen, and the runs cover every step once, in order.
  let next = 0;
  for (const item of sections) {
    assert.equal(item.first, next, item.section);
    assert.deepEqual(item.steps, ONBOARDING_PROCESS_STEPS.slice(item.first, item.first + item.steps.length));
    for (const step of item.steps) assert.equal(step.screen, item.screen, item.section);
    next += item.steps.length;
  }
  assert.equal(next, ONBOARDING_PROCESS_STEPS.length);
  for (const [name, m] of Object.entries(dictionaries)) {
    assert.ok(m.onboarding.process.listLabel && m.onboarding.process.owner && m.onboarding.process.deadline, name);
    for (const section of ONBOARDING_PROCESS_SECTIONS) {
      const item = m.onboarding.process.sections[section];
      assert.ok(item.summary && item.when, `${name}.${section}`);
      // Stages take their name from the End to End model; only the overview sections are named in the guide.
      assert.equal(Boolean(item.name), !isOnboardingStage(section), `${name}.${section}.name`);
    }
  }
  // Same layout as chapters 3 to 5: the list on the side and the chosen section in a card beside it.
  for (const chapter of [process, screens, topic]) {
    assert.match(chapter, /<div className="onboarding-screens"/u);
    assert.match(chapter, /<ul className="onboarding-screen-list" aria-label=/u);
    assert.match(chapter, /<article className="card onboarding-screen" aria-labelledby=\{titleId\}>/u);
    assert.match(chapter, /<p><strong>\{t\.screens\.when\}:<\/strong> \{item\.when\}<\/p>/u);
  }
});

// User decision (2026-11-30): each option of the side lists says what it is for, labels what its chips mean and
// names the stages; the process chapter names the End to End scenario of its deadlines.
test("each option of the side lists says what it is for and labels its stages, owner and deadline", () => {
  for (const [name, m] of Object.entries(dictionaries)) {
    const t = m.onboarding;
    for (const key of ONBOARDING_SCREEN_KEYS) assert.ok(t.screens.items[key].hint, `${name}.screens.${key}`);
    for (const section of ONBOARDING_PROCESS_SECTIONS) assert.ok(t.process.sections[section].hint, `${name}.${section}`);
    for (const item of ONBOARDING_TOPICS) {
      for (const screen of onboardingTopicScreens(item)) assert.ok(t[item].screens[screen.target].hint, `${name}.${item}`);
    }
    // The hint is a short line: the summary of the card says the rest.
    const hints = [...ONBOARDING_SCREEN_KEYS.map(key => t.screens.items[key].hint),
      ...ONBOARDING_PROCESS_SECTIONS.map(section => t.process.sections[section].hint),
      ...ONBOARDING_TOPICS.flatMap(item => Object.values(t[item].screens).map(screen => screen.hint))];
    for (const hint of hints) assert.ok(hint.length <= 48, `${name}: ${hint}`);
    assert.ok(t.screens.stagesNote && t.process.scenarioNote && t.process.start && t.process.transport, name);
    assert.ok(t.process.owners.T3 && t.process.owners.T4 && t.process.scenario.T3 && t.process.scenario.T4, name);
    assert.match(t.process.startValue(120), /120/u, name);
  }
  // The note names the scenario the chapter computes: Não MTS, by sea.
  assert.match(ptBR.onboarding.process.scenarioNote, /Não MTS/u);
  assert.match(ptBR.onboarding.process.scenarioNote, /marítimo/u);
  assert.equal(ptBR.onboarding.process.scenario.T3, "Não MTS");
  assert.equal(ptBR.onboarding.process.scenario.T4, "marítimo");
  // Labels are visible, every stage code names its stage on hover, and a screen of every stage says so in words.
  assert.match(stageChips, /<span className="onboarding-option-label">\{t\.stages\}<\/span>/u);
  assert.match(stageChips, /<Tooltip key=\{stage\} content=\{label\(stage\)\}>/u);
  assert.match(stageChips, /return <span className="onboarding-option-every">\{t\.everyStage\}<\/span>;/u);
  assert.doesNotMatch(stageChips, /title=/u);
  assert.match(process, /<span className="onboarding-option-label">\{t\.owner\}<\/span>/u);
  assert.match(process, /\{stage === "T0" \? t\.start : t\.deadline\}/u);
  for (const chapter of [process, screens, topic]) assert.match(chapter, /className="onboarding-option-hint"/u);
  assert.match(process, /<p className="onboarding-list-note">\{t\.scenarioNote\}<\/p>/u);
  assert.match(screens, /<p className="onboarding-list-note">\{t\.stagesNote\}<\/p>/u);
  // Hover only outlines an option: the background marks the chosen one alone.
  assert.match(styles, /\.onboarding-screen-option:hover \{ border-color: var\(--color-primary-border\); \}/u);
});

test("each walkthrough step has a print and a highlighted area inside it, in all three languages", () => {
  for (const [chapter, steps] of Object.entries({ process: ONBOARDING_PROCESS_STEPS, ...ONBOARDING_TOPIC_STEPS })) {
    for (const [k, { shot, box }] of steps.entries()) {
      assert.ok(shot in ONBOARDING_SHOT_SIZES, `${chapter} ${k + 1}: ${shot}`);
      assert.ok(box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= 100 && box.y + box.h <= 100,
        `${chapter} ${k + 1}: the highlight leaves the print`);
    }
  }
  for (const screen of ONBOARDING_SCREENS) {
    assert.ok(screen.steps.length >= 2, screen.key);
    for (const [name, m] of Object.entries(dictionaries)) {
      const item = m.onboarding.screens.items[screen.key];
      assert.ok(item.summary && item.when, `${name}.${screen.key}`);
      assert.equal(Object.keys(item.steps).length, screen.steps.length, `${name}.${screen.key}: texts × prints`);
    }
    for (const [k, { shot, box }] of screen.steps.entries()) {
      assert.ok(shot in ONBOARDING_SHOT_SIZES, `${screen.key} ${k + 1}: ${shot}`);
      assert.ok(box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= 100 && box.y + box.h <= 100,
        `${screen.key} ${k + 1}: the highlight leaves the print`);
    }
  }
});

test("the step number sits outside the highlighted control whenever the print leaves room for it", () => {
  assert.equal(focusBadgePlacement({ x: 95, y: 10.7, w: 4.8, h: 4.6 }), "above");
  assert.equal(focusBadgePlacement({ x: 3, y: .9, w: 95, h: 12.7 }), "below");
  assert.equal(focusBadgePlacement({ x: 3, y: .7, w: 95, h: 98.9 }), "inside");
  assert.match(walkthrough, /<span className=\{badgeClass\[focusBadgePlacement\(step\.box\)\]\}>/u);
});

test("every print exists with the declared size and every print in the folder is used", async () => {
  const used = new Set([...ONBOARDING_SCREENS.flatMap(screen => screen.steps), ...ONBOARDING_PROCESS_STEPS,
    ...ONBOARDING_CATALOG_STEPS, ...ONBOARDING_NCM_STEPS].map(step => step.shot));
  assert.deepEqual([...used].sort(), Object.keys(ONBOARDING_SHOT_SIZES).sort());
  const files = (await readdir(shotsFolder)).sort();
  assert.deepEqual(files, Object.keys(ONBOARDING_SHOT_SIZES).map(shot => `${shot}.png`).sort());
  for (const [shot, size] of Object.entries(ONBOARDING_SHOT_SIZES)) {
    assert.equal(onboardingShotSrc(shot), `/onboarding/${shot}.png`);
    assert.deepEqual(await pngSize(new URL(`${shot}.png`, shotsFolder)), { ...size }, shot);
  }
});

test("the process chapter takes the stages and deadlines from the End to End model", () => {
  assert.match(stageChips, /buildE2eFlow\(DEFAULT_E2E_FLOW_CONFIG, \{ mts: false, air: false \}, m\)/u);
  assert.match(stageChips, /label: \(stage: OnboardingStage\) => `\$\{stage\} · \$\{name\(stage\)\}`/u);
  assert.match(process, /const phase = useOnboardingStages\(\)\.phase\(stage\);/u);
  assert.match(process, /\? t\.owners\[stage\] : phase\.owner;/u);
  assert.match(process, /t\.startValue\(DEFAULT_E2E_FLOW_CONFIG\.horizonte\)/u);
  assert.match(process, /`\$\{phase\.lt\} \(\$\{t\.scenario\[stage\]\}\)` : phase\.lt;/u);
  // All chapters use the same walkthrough over HML prints.
  assert.match(process, /<OnboardingWalkthrough steps=\{group\.steps\} texts=\{steps\} name=\{name\} \/>/u);
  assert.match(screens, /<OnboardingWalkthrough steps=\{screen\.steps\} texts=\{item\.steps\} name=\{name\} \/>/u);
  // No deadline is written in the guide texts: a change of target in e2e-flow.ts reaches the guide by itself.
  for (const [name, m] of Object.entries(dictionaries)) {
    assert.doesNotMatch(JSON.stringify(m.onboarding), /\d+\s*(dias|days|d\b|天)/u, name);
  }
});

test("prints are described for screen readers and carry the step as caption; videos open only corporate links", () => {
  assert.match(walkthrough, /alt=\{t\.figure\(name, current \+ 1\)\}/u);
  assert.match(walkthrough, /<span className="sr-only">\{t\.enlarge\}<\/span>/u);
  assert.match(walkthrough, /<figcaption aria-live="polite">/u);
  assert.match(walkthrough, /<span className="onboarding-shot-focus" aria-hidden="true"/u);
  assert.match(video, /target="_blank" rel="noopener noreferrer"/u);
  assert.match(video, /onboardingVideoUrl\(slot\)/u);
  for (const [slot, url] of Object.entries(ONBOARDING_VIDEO_URLS)) {
    if (url !== null) assert.ok(isAllowedVideoUrl(url), `${slot}: ${url}`);
  }
  assert.equal(isAllowedVideoUrl("https://eletra.sharepoint.com/:v:/s/comex/video"), true);
  assert.equal(isAllowedVideoUrl("https://web.microsoftstream.com/video/1"), false);
  assert.equal(isAllowedVideoUrl("https://stream.microsoft.com/video/1"), true);
  assert.equal(isAllowedVideoUrl("http://eletra.sharepoint.com/video"), false);
  assert.equal(isAllowedVideoUrl("https://eletra.sharepoint.com.attacker.example/video"), false);
  assert.equal(isAllowedVideoUrl("https://user:secret@eletra.sharepoint.com/video"), false);
  assert.equal(isAllowedVideoUrl("javascript:alert(1)"), false);
  assert.equal(onboardingVideoUrl("process"), ONBOARDING_VIDEO_URLS.process);
});

test("the walkthrough animation stands still with reduced motion and loads after the shared styles", () => {
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{ \.onboarding \*, \.onboarding \*::after \{ animation: none !important; transition: none !important; \} \}/u);
  // The highlight slides between areas and pulses; the print fades in when the step changes to another print.
  assert.match(styles, /\.onboarding-shot-focus \{[^}]*transition: left/u);
  assert.match(styles, /\.onboarding-shot-focus::after \{[^}]*animation: onboarding-pulse/u);
  assert.match(styles, /\.onboarding-shot-image \{[^}]*animation: onboarding-fade/u);
  assert.match(layout, /import "\.\/styles\/features\/onboarding\.css";/u);
});

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), values };
}
const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };

test("the guide remembers the open chapter and the chapters seen, and starts over when the stored value is odd", () => {
  const start = { chapter: "purpose", seen: ["purpose"] };
  for (const raw of [null, undefined, "", "not json", "null", "[]", '{"chapter":"other"}']) {
    assert.deepEqual(parseOnboardingProgress(raw), start, String(raw));
  }

  const storage = memoryStorage();
  const progress = visitChapter(visitChapter(parseOnboardingProgress(null), "screens"), "process");
  assert.deepEqual(progress, { chapter: "process", seen: ["purpose", "process", "screens"] });
  writeOnboardingProgress(storage, progress);
  assert.deepEqual(parseOnboardingProgress(storage.getItem(onboardingStorageKey)), progress);
  assert.doesNotThrow(() => writeOnboardingProgress(blocked, progress));
  assert.doesNotThrow(() => writeOnboardingProgress(null, progress));

  assert.deepEqual(parseOnboardingProgress('{"chapter":"screens","seen":["x","purpose"]}'),
    { chapter: "screens", seen: ["purpose", "screens"] });
});

test("the guide page uses the shared header, the chapter tabs and remembers the progress", () => {
  assert.match(guide, /<PageHeader eyebrow=\{t\.eyebrow\} title=\{t\.title\(productName\)\}/u);
  assert.match(guide, /<nav className="tabs onboarding-chapters" aria-label=\{t\.chaptersLabel\}>/u);
  assert.match(guide, /useSyncExternalStore\(subscribe, storedProgress, \(\) => ""\)/u);
  assert.match(guide, /parseOnboardingProgress\(/u);
  assert.match(guide, /writeOnboardingProgress\(/u);
});
