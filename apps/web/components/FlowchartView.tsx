"use client";

import { flowchartFiles } from "../lib/flowcharts";
import { useI18n } from "./I18nProvider";
import PageHeader from "./PageHeader";

/** The flowchart of the PO and IP lifecycle (public/fluxos/), in the language of the platform. */
export default function FlowchartView() {
  const { m, locale } = useI18n();
  const t = m.flowchart;
  const files = flowchartFiles(locale);
  return <main className="shell">
    <PageHeader title={t.title} actions={<a className="button secondary" href={files.pdf} download>{t.download}</a>}>
      <p>{t.lead}</p>
    </PageHeader>
    <iframe className="flowchart-frame" src={files.html} aria-label={t.frameLabel} />
  </main>;
}
