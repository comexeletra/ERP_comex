import type { Locale } from "./i18n/locales";

/** Files of the lifecycle flowchart, one page and one PDF per language (public/fluxos/). */
export function flowchartFiles(locale: Locale) {
  return { html: `/fluxos/fluxo.${locale}.html`, pdf: `/fluxos/fluxo.${locale}.pdf` };
}
