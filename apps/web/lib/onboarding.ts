/**
 * Content model of the onboarding guide (/onboarding). The texts live in the dictionaries under `onboarding`;
 * this module holds what is not text: the chapter order, which screen supports which stage, the HML prints of
 * each walkthrough step with the area to highlight, and the links of the videos recorded by the team.
 * It imports no values from other `lib/` modules, so `node --test` can load it on its own.
 */

export const ONBOARDING_CHAPTERS = ["purpose", "process", "screens", "catalog", "ncm"] as const;
export type OnboardingChapter = typeof ONBOARDING_CHAPTERS[number];

export const ONBOARDING_STAGES = ["T0", "T1", "T2", "T3", "T4", "T5"] as const;
export type OnboardingStage = typeof ONBOARDING_STAGES[number];

/** Same keys as the sidebar items, so the guide names each screen exactly as the menu (or the Indicadores tab) does. */
export const ONBOARDING_SCREEN_KEYS = ["preShipment", "productPortfolio", "postShipment", "invoiceAudit",
  "endToEnd", "indicators", "dataQuality"] as const;
export type OnboardingScreenKey = typeof ONBOARDING_SCREEN_KEYS[number];

/**
 * Prints taken in HML (dark theme, pt-BR), cropped without the sidebar and kept in `public/onboarding/<name>.png`.
 * The sizes let the page reserve the space of each image before it loads.
 */
export const ONBOARDING_SHOT_SIZES = {
  "po-portfolio": { width: 1752, height: 905 },
  "po-portfolio-list": { width: 1752, height: 906 },
  "po-detail": { width: 1759, height: 901 },
  "po-data": { width: 1752, height: 904 },
  "po-quantities": { width: 1752, height: 910 },
  "po-lines": { width: 1752, height: 901 },
  "po-ip-data": { width: 1752, height: 907 },
  "product-lines": { width: 1752, height: 901 },
  "product-lines-without-ip": { width: 1752, height: 904 },
  "ip-list": { width: 1752, height: 907 },
  "ip-detail": { width: 1752, height: 900 },
  "ip-distribution": { width: 1752, height: 899 },
  "ip-post-shipment": { width: 1752, height: 910 },
  "ip-documents": { width: 1752, height: 866 },
  "invoice-audit-files": { width: 1752, height: 892 },
  "invoice-audit-summary": { width: 1752, height: 899 },
  "invoice-audit-conference": { width: 1752, height: 897 },
  "invoice-audit-corrections": { width: 1752, height: 896 },
  "invoice-audit-lines": { width: 1752, height: 899 },
  "e2e-stages": { width: 1752, height: 904 },
  "e2e-horizon": { width: 1752, height: 895 },
  "e2e-charts": { width: 1752, height: 909 },
  "e2e-table": { width: 1752, height: 904 },
  "reports-pre": { width: 1752, height: 905 },
  "reports-pre-table": { width: 1748, height: 909 },
  "reports-post": { width: 1747, height: 909 },
  "reports-post-charts": { width: 1752, height: 907 },
  "reports-clearance": { width: 1752, height: 892 },
  "quality-current": { width: 1752, height: 899 },
  "quality-current-list": { width: 1752, height: 914 },
  "quality-load": { width: 1751, height: 886 },
  "quality-load-list": { width: 1752, height: 907 },
  "catalog-list": { width: 1752, height: 913 },
  "entity-values": { width: 1736, height: 906 },
  "entity-values-add": { width: 1686, height: 434 },
  "ncm-sync": { width: 1752, height: 899 },
  "ncm-attributes": { width: 1748, height: 899 },
  "ncm-official-search": { width: 1741, height: 899 },
  "ncm-manual": { width: 1752, height: 545 },
  "ncm-rates": { width: 1745, height: 915 },
  "ncm-icms": { width: 1752, height: 908 },
} as const;
export type OnboardingShot = keyof typeof ONBOARDING_SHOT_SIZES;

export function onboardingShotSrc(shot: OnboardingShot): string {
  return `/onboarding/${shot}.png`;
}

/** Area of a print highlighted in a step, in percent of the image width and height. */
export type OnboardingFocus = { x: number; y: number; w: number; h: number };
export type OnboardingStep = { shot: OnboardingShot; box: OnboardingFocus };

/**
 * Where the step number sits so it never covers the highlighted control: above the area, below it when the area
 * starts at the top of the print, and inside only when the area fills the print from top to bottom.
 */
export function focusBadgePlacement(box: OnboardingFocus): "above" | "below" | "inside" {
  if (box.y >= 8) return "above";
  return box.y + box.h <= 92 ? "below" : "inside";
}

export type OnboardingScreen = {
  key: OnboardingScreenKey;
  href: string;
  /** Stages of the T0–T5 flow this screen follows; empty for a screen that supports every stage. */
  stages: readonly OnboardingStage[];
  /** One print and highlighted area per step, in the order of the steps in the dictionaries. */
  steps: readonly OnboardingStep[];
};

export const ONBOARDING_SCREENS: readonly OnboardingScreen[] = [
  {
    key: "preShipment", href: "/", stages: ["T1", "T2", "T3"],
    steps: [
      { shot: "po-portfolio", box: { x: 1.4, y: 19.6, w: 98.3, h: 27 } },
      { shot: "po-portfolio", box: { x: 1.4, y: 48.7, w: 98.3, h: 12.4 } },
      { shot: "po-portfolio-list", box: { x: 2.9, y: 9.1, w: 14.2, h: 4.6 } },
      { shot: "po-portfolio-list", box: { x: 84.8, y: 24.9, w: 8.2, h: 4.9 } },
      { shot: "po-detail", box: { x: 1.5, y: 26.7, w: 97.9, h: 5.8 } },
      { shot: "po-detail", box: { x: 3, y: 55.9, w: 95.1, h: 27.1 } },
      { shot: "po-data", box: { x: 2.7, y: 59.7, w: 95.4, h: 20.1 } },
      { shot: "po-quantities", box: { x: 3, y: 35.3, w: 95.4, h: 36.4 } },
      { shot: "po-lines", box: { x: 2.9, y: 42.2, w: 95.4, h: 17.5 } },
      { shot: "po-ip-data", box: { x: 3, y: 8.6, w: 95.4, h: 84 } },
    ],
  },
  {
    key: "productPortfolio", href: "/purchase-orders/lines", stages: ["T2", "T3"],
    steps: [
      { shot: "product-lines", box: { x: 1.6, y: 21.2, w: 98.2, h: 39.7 } },
      { shot: "product-lines-without-ip", box: { x: 26.7, y: 33, w: 23.9, h: 8.1 } },
      { shot: "product-lines-without-ip", box: { x: 3, y: 78.1, w: 95.4, h: 21.9 } },
      { shot: "product-lines-without-ip", box: { x: 3, y: 71.7, w: 14, h: 4.6 } },
    ],
  },
  {
    key: "postShipment", href: "/processes", stages: ["T3", "T4", "T5"],
    steps: [
      { shot: "ip-list", box: { x: 1.7, y: 18.7, w: 98.2, h: 21.4 } },
      { shot: "ip-list", box: { x: 3.1, y: 50.6, w: 95.4, h: 49.2 } },
      { shot: "ip-list", box: { x: 95.1, y: 10.7, w: 4.8, h: 4.6 } },
      { shot: "ip-detail", box: { x: 1.6, y: 35.3, w: 98.2, h: 38.8 } },
      { shot: "ip-distribution", box: { x: 3, y: 32.3, w: 95.4, h: 26.1 } },
      { shot: "ip-distribution", box: { x: 3, y: 65.6, w: 95.5, h: 22.2 } },
      { shot: "ip-post-shipment", box: { x: 3, y: 55.5, w: 95.4, h: 44.5 } },
      { shot: "ip-documents", box: { x: 3.1, y: 28.9, w: 95.4, h: 33.5 } },
    ],
  },
  {
    key: "invoiceAudit", href: "/invoices/audit", stages: ["T3"],
    steps: [
      { shot: "invoice-audit-files", box: { x: 3.1, y: 26.9, w: 95.4, h: 8.6 } },
      { shot: "invoice-audit-files", box: { x: 3.1, y: 38.1, w: 64.8, h: 10.3 } },
      { shot: "invoice-audit-summary", box: { x: 2.9, y: 36.7, w: 95.4, h: 41.2 } },
      { shot: "invoice-audit-conference", box: { x: 3.2, y: 2.8, w: 95.4, h: 27.1 } },
      { shot: "invoice-audit-conference", box: { x: 3.2, y: 31.7, w: 95.4, h: 45.5 } },
      { shot: "invoice-audit-corrections", box: { x: 2.7, y: 1.1, w: 96.9, h: 85.5 } },
      { shot: "invoice-audit-lines", box: { x: 3.2, y: 7.8, w: 95.4, h: 63 } },
      { shot: "invoice-audit-lines", box: { x: 3.2, y: 74.1, w: 95.4, h: 13.8 } },
    ],
  },
  {
    key: "endToEnd", href: "/reports/end-to-end", stages: ["T0", "T1", "T2", "T3", "T4", "T5"],
    steps: [
      { shot: "e2e-stages", box: { x: 1.5, y: 23.6, w: 18.4, h: 4.8 } },
      { shot: "e2e-stages", box: { x: 1.5, y: 32.1, w: 98.3, h: 4.9 } },
      { shot: "e2e-stages", box: { x: 1.5, y: 72.9, w: 98.3, h: 26.7 } },
      { shot: "e2e-horizon", box: { x: 1.3, y: 17.3, w: 98.3, h: 26.3 } },
      { shot: "e2e-horizon", box: { x: 1.3, y: 50.1, w: 98.3, h: 47.4 } },
      { shot: "e2e-charts", box: { x: 1.5, y: 26.6, w: 98.3, h: 72.4 } },
      { shot: "e2e-table", box: { x: 3.1, y: 9.3, w: 95.4, h: 90.7 } },
    ],
  },
  {
    key: "indicators", href: "/reports/pre", stages: ["T3", "T4", "T5"],
    steps: [
      { shot: "reports-pre", box: { x: 1.4, y: 14.9, w: 16.3, h: 4.9 } },
      { shot: "reports-pre", box: { x: 1.4, y: 21.7, w: 98.3, h: 6 } },
      { shot: "reports-pre", box: { x: 1.4, y: 29.4, w: 98.3, h: 63.8 } },
      { shot: "reports-pre-table", box: { x: 1.4, y: 0.7, w: 98.5, h: 98.9 } },
      { shot: "reports-post", box: { x: 1.2, y: 29.4, w: 98.6, h: 23.7 } },
      { shot: "reports-post-charts", box: { x: 1.5, y: 36.9, w: 98.3, h: 43.2 } },
      { shot: "reports-clearance", box: { x: 1.7, y: 16.3, w: 98.3, h: 63 } },
    ],
  },
  {
    key: "dataQuality", href: "/quality", stages: [],
    steps: [
      { shot: "quality-current", box: { x: 1.3, y: 16.1, w: 17, h: 5 } },
      { shot: "quality-current", box: { x: 1.3, y: 26.6, w: 98.3, h: 12.7 } },
      { shot: "quality-current", box: { x: 1.3, y: 41.4, w: 98.3, h: 43.2 } },
      { shot: "quality-current-list", box: { x: 1.4, y: 0.9, w: 98.3, h: 12.7 } },
      { shot: "quality-current-list", box: { x: 1.9, y: 19.5, w: 97.7, h: 11.9 } },
      { shot: "quality-load", box: { x: 1.3, y: 42.6, w: 98.3, h: 28.6 } },
      { shot: "quality-load-list", box: { x: 1.4, y: 19.6, w: 98.3, h: 12 } },
    ],
  },
];

/** Chapters told as one walkthrough of their own, with questions: Cadastros and NCM. */
export const ONBOARDING_TOPICS = ["catalog", "ncm"] as const;
export type OnboardingTopic = typeof ONBOARDING_TOPICS[number];

/**
 * What a help link can open: the walkthrough of a screen of chapter 3, or a topic chapter. Keys are unique across
 * the guide, so one query parameter keeps working for the links that already exist.
 */
export const ONBOARDING_HELP_TOPICS = [...ONBOARDING_SCREEN_KEYS, ...ONBOARDING_TOPICS] as const;
export type OnboardingHelpTopic = typeof ONBOARDING_HELP_TOPICS[number];

export function isOnboardingScreenKey(value: OnboardingHelpTopic): value is OnboardingScreenKey {
  return (ONBOARDING_SCREEN_KEYS as readonly string[]).includes(value);
}

/** Query parameter that opens the guide on the walkthrough of one screen or chapter: `/onboarding?tela=<key>`. */
export const onboardingScreenParam = "tela";

export function onboardingHelpHref(topic: OnboardingHelpTopic): string {
  return `/onboarding?${onboardingScreenParam}=${topic}`;
}

/** The screen or chapter asked in the query, or null when the value is missing, repeated or unknown. */
export function parseOnboardingHelp(value: string | string[] | undefined): OnboardingHelpTopic | null {
  return typeof value === "string" && (ONBOARDING_HELP_TOPICS as readonly string[]).includes(value)
    ? value as OnboardingHelpTopic : null;
}

// Address prefixes of each screen, detail pages included; the first match wins, so longer prefixes come first
// (product lines before POs, End to End before the other Indicadores tabs, NCM rates before Cadastros).
// Cadastros and entity values pass `help="ncm"` to the header while NCM is the open choice.
const screenPaths: readonly [string, OnboardingHelpTopic][] = [
  ["/purchase-orders/lines", "productPortfolio"],
  ["/purchase-orders", "preShipment"],
  ["/processes", "postShipment"],
  ["/invoices/audit", "invoiceAudit"],
  ["/reports/end-to-end", "endToEnd"],
  ["/reports", "indicators"],
  ["/quality", "dataQuality"],
  ["/catalog/ncm-rates", "ncm"],
  ["/catalog", "catalog"],
];

/** Part of the guide that explains the page at `pathname`, or null when the guide has no walkthrough for it. */
export function onboardingHelpForPath(pathname: string): OnboardingHelpTopic | null {
  if (pathname === "/") return "preShipment";
  const match = screenPaths.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return match ? match[1] : null;
}

/**
 * Chapter 2, laid out like chapters 3 to 5: the sections of the process on the side, each with its part of the
 * walkthrough over HML prints. The overview opens on End to End, each stage from T0 to T5 shows where it is
 * recorded, and the tracking section ends where End to End measures the delays. A stage takes its name, owner and
 * deadline from the End to End model (`lib/e2e-flow.ts`).
 */
export const ONBOARDING_PROCESS_OVERVIEWS = ["overview", "tracking"] as const;
export type OnboardingProcessOverview = typeof ONBOARDING_PROCESS_OVERVIEWS[number];
export type OnboardingProcessSection = OnboardingProcessOverview | OnboardingStage;
export const ONBOARDING_PROCESS_SECTIONS: readonly OnboardingProcessSection[] = ["overview", ...ONBOARDING_STAGES,
  "tracking"];

/** One process step: its section and the sidebar screen that the section's button opens. */
export type OnboardingProcessStep = OnboardingStep & { section: OnboardingProcessSection; screen: OnboardingScreenKey };
export const ONBOARDING_PROCESS_STEPS: readonly OnboardingProcessStep[] = [
  { section: "overview", screen: "endToEnd", shot: "e2e-stages", box: { x: 1.5, y: 72.9, w: 98.3, h: 26.7 } },
  { section: "T0", screen: "preShipment", shot: "po-quantities", box: { x: 51, y: 8.4, w: 11.3, h: 9.5 } },
  { section: "T1", screen: "preShipment", shot: "po-quantities", box: { x: 15, y: 8.4, w: 35.4, h: 9.5 } },
  { section: "T2", screen: "preShipment", shot: "po-quantities", box: { x: 3, y: 19.3, w: 11.3, h: 7.3 } },
  { section: "T3", screen: "preShipment", shot: "po-data", box: { x: 2.7, y: 69.7, w: 95.4, h: 10.2 } },
  { section: "T3", screen: "preShipment", shot: "po-ip-data", box: { x: 15.8, y: 47.6, w: 34.5, h: 9.5 } },
  { section: "T4", screen: "preShipment", shot: "po-ip-data", box: { x: 51, y: 47.6, w: 22.8, h: 9.5 } },
  { section: "T5", screen: "preShipment", shot: "po-ip-data", box: { x: 4.1, y: 58.4, w: 58, h: 7.7 } },
  { section: "tracking", screen: "endToEnd", shot: "e2e-table", box: { x: 3.1, y: 9.3, w: 95.4, h: 90.7 } },
];

export function isOnboardingStage(section: OnboardingProcessSection): section is OnboardingStage {
  return (ONBOARDING_STAGES as readonly string[]).includes(section);
}

/**
 * A section of chapter 2 as listed beside the walkthrough: the run of consecutive steps of the section, from
 * `first` in the chapter's step texts, and the screen its button opens (the screen of its first step).
 */
export type OnboardingProcessSectionGroup = {
  section: OnboardingProcessSection;
  screen: OnboardingScreenKey;
  first: number;
  steps: readonly OnboardingProcessStep[];
};

export function onboardingProcessSections(): OnboardingProcessSectionGroup[] {
  const sections: { section: OnboardingProcessSection; screen: OnboardingScreenKey; first: number;
    steps: OnboardingProcessStep[] }[] = [];
  ONBOARDING_PROCESS_STEPS.forEach((step, index) => {
    const last = sections[sections.length - 1];
    if (last?.section === step.section) { last.steps.push(step); return; }
    sections.push({ section: step.section, screen: step.screen, first: index, steps: [step] });
  });
  return sections;
}

/** Screens that a step of the Cadastros and NCM chapters opens. */
export const ONBOARDING_STEP_TARGETS = {
  catalog: "/catalog",
  entityValues: "/catalog/values",
  ncmRates: "/catalog/ncm-rates",
  invoiceAudit: "/invoices/audit",
} as const;
export type OnboardingStepTarget = keyof typeof ONBOARDING_STEP_TARGETS;
export type OnboardingTopicStep = OnboardingStep & { target: OnboardingStepTarget };

/**
 * Chapter 4 walkthrough: Cadastros with one generic example. The shortcuts and the product list, then one field of
 * entity values (Importadora) from choosing it to adding a value; the other fields work the same way.
 */
export const ONBOARDING_CATALOG_STEPS: readonly OnboardingTopicStep[] = [
  { target: "catalog", shot: "catalog-list", box: { x: 1.1, y: 16.6, w: 98.2, h: 13.4 } },
  { target: "catalog", shot: "catalog-list", box: { x: 1.1, y: 47.1, w: 98.2, h: 52.9 } },
  { target: "entityValues", shot: "entity-values", box: { x: 2.3, y: 28.5, w: 25.3, h: 8.6 } },
  { target: "entityValues", shot: "entity-values", box: { x: 2.3, y: 38.6, w: 53.5, h: 56.7 } },
  { target: "entityValues", shot: "entity-values", box: { x: 2.6, y: 50.3, w: 52.8, h: 6.4 } },
  { target: "entityValues", shot: "entity-values-add", box: { x: 1.4, y: 6, w: 38.4, h: 75.6 } },
];

/**
 * Chapter 5 walkthrough: the NCM cycle over HML prints, from the Cadastros shortcuts to the official search, the
 * attributes, the synchronisation, the reference rates and ICMS, ending where the invoice audit uses the NCM.
 */
export const ONBOARDING_NCM_STEPS: readonly OnboardingTopicStep[] = [
  { target: "catalog", shot: "catalog-list", box: { x: 1.1, y: 16.6, w: 98.2, h: 13.4 } },
  { target: "catalog", shot: "catalog-list", box: { x: 1.1, y: 32.2, w: 98.2, h: 12.8 } },
  { target: "entityValues", shot: "ncm-sync", box: { x: 2.3, y: 27.6, w: 52.6, h: 17.1 } },
  { target: "entityValues", shot: "ncm-sync", box: { x: 2.3, y: 44.9, w: 52.6, h: 22.1 } },
  { target: "entityValues", shot: "ncm-sync", box: { x: 2.6, y: 82.5, w: 52.2, h: 17.5 } },
  { target: "entityValues", shot: "ncm-attributes", box: { x: 3.4, y: 12.5, w: 50.9, h: 24.9 } },
  { target: "entityValues", shot: "ncm-attributes", box: { x: 4.9, y: 37.4, w: 49, h: 62.6 } },
  { target: "entityValues", shot: "ncm-official-search", box: { x: 2.3, y: 1.6, w: 53.3, h: 36.7 } },
  { target: "entityValues", shot: "ncm-official-search", box: { x: 2.6, y: 41.2, w: 52.6, h: 55.2 } },
  { target: "entityValues", shot: "ncm-manual", box: { x: 2.3, y: 1.1, w: 25.1, h: 80 } },
  { target: "ncmRates", shot: "ncm-rates", box: { x: 0.7, y: 14.4, w: 99.2, h: 8.7 } },
  { target: "ncmRates", shot: "ncm-rates", box: { x: 2.3, y: 31.7, w: 96.3, h: 8.7 } },
  { target: "ncmRates", shot: "ncm-rates", box: { x: 2.3, y: 41.3, w: 96.3, h: 16.4 } },
  { target: "ncmRates", shot: "ncm-icms", box: { x: 2.6, y: 2.4, w: 96.1, h: 36.8 } },
  { target: "ncmRates", shot: "ncm-icms", box: { x: 78.5, y: 20.5, w: 16.6, h: 73.1 } },
  { target: "invoiceAudit", shot: "invoice-audit-corrections", box: { x: 2.7, y: 0.9, w: 97.3, h: 49.9 } },
];

export const ONBOARDING_TOPIC_STEPS: Readonly<Record<OnboardingTopic, readonly OnboardingTopicStep[]>> = {
  catalog: ONBOARDING_CATALOG_STEPS,
  ncm: ONBOARDING_NCM_STEPS,
};

/**
 * A screen of the Cadastros or NCM chapter, listed beside the walkthrough like the screens of chapter 3: the run of
 * consecutive steps that open it, from `first` in the chapter's step texts. A screen of the menu keeps its stages;
 * the master data screens support every stage (empty list).
 */
export type OnboardingTopicScreen = {
  target: OnboardingStepTarget;
  stages: readonly OnboardingStage[];
  first: number;
  steps: readonly OnboardingTopicStep[];
};

export function onboardingTopicScreens(topic: OnboardingTopic): OnboardingTopicScreen[] {
  const screens: { target: OnboardingStepTarget; stages: readonly OnboardingStage[]; first: number;
    steps: OnboardingTopicStep[] }[] = [];
  ONBOARDING_TOPIC_STEPS[topic].forEach((step, index) => {
    const last = screens[screens.length - 1];
    if (last?.target === step.target) { last.steps.push(step); return; }
    const stages = ONBOARDING_SCREENS.find(screen => screen.key === step.target)?.stages ?? [];
    screens.push({ target: step.target, stages, first: index, steps: [step] });
  });
  return screens;
}

/**
 * Videos recorded by the team, one slot per chapter or screen. A slot without a link shows that the video is
 * still being recorded. Only corporate hosts are accepted (see `isAllowedVideoUrl`); add the shared link here.
 */
export type OnboardingVideoSlot = "purpose" | "process" | OnboardingScreenKey | OnboardingTopic;
export const ONBOARDING_VIDEO_URLS: Readonly<Record<OnboardingVideoSlot, string | null>> = {
  purpose: null,
  process: null,
  preShipment: null,
  productPortfolio: null,
  postShipment: null,
  invoiceAudit: null,
  endToEnd: null,
  indicators: null,
  dataQuality: null,
  catalog: null,
  ncm: null,
};

const allowedVideoHosts = [/^[a-z0-9-]+\.sharepoint\.com$/u, /^([a-z0-9-]+\.)?stream\.microsoft\.com$/u];

/** Video links must be HTTPS on SharePoint or Microsoft Stream, where the company keeps its recordings. */
export function isAllowedVideoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === ""
      && allowedVideoHosts.some(host => host.test(url.hostname));
  } catch {
    return false;
  }
}

/** The link of a slot, or null when there is none yet or it is not on an allowed host. */
export function onboardingVideoUrl(slot: OnboardingVideoSlot): string | null {
  const url = ONBOARDING_VIDEO_URLS[slot];
  return url && isAllowedVideoUrl(url) ? url : null;
}

/** What the guide remembers in the browser: the open chapter and the chapters already seen. */
export type OnboardingProgress = { chapter: OnboardingChapter; seen: OnboardingChapter[] };
export type ProgressStorage = Pick<Storage, "getItem" | "setItem">;
export const onboardingStorageKey = "erp-comex-onboarding";

const isChapter = (value: unknown): value is OnboardingChapter =>
  typeof value === "string" && (ONBOARDING_CHAPTERS as readonly string[]).includes(value);

/** Reads the stored progress; nothing stored or an unknown value starts the guide from the first chapter. */
export function parseOnboardingProgress(raw: string | null | undefined): OnboardingProgress {
  const start: OnboardingProgress = { chapter: ONBOARDING_CHAPTERS[0], seen: [ONBOARDING_CHAPTERS[0]] };
  if (!raw) return start;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return start;
    const { chapter, seen } = value as { chapter?: unknown; seen?: unknown };
    if (!isChapter(chapter)) return start;
    const seenChapters = Array.isArray(seen) ? seen.filter(isChapter) : [];
    return { chapter, seen: ONBOARDING_CHAPTERS.filter(item => item === chapter || seenChapters.includes(item)) };
  } catch {
    return start;
  }
}

/** Opens a chapter and marks it as seen. */
export function visitChapter(progress: OnboardingProgress, chapter: OnboardingChapter): OnboardingProgress {
  return { chapter, seen: ONBOARDING_CHAPTERS.filter(item => item === chapter || progress.seen.includes(item)) };
}

export function writeOnboardingProgress(storage: ProgressStorage | null, progress: OnboardingProgress): void {
  try {
    storage?.setItem(onboardingStorageKey, JSON.stringify(progress));
  } catch {
    // Private windows and blocked site data keep the progress only in this page.
  }
}
