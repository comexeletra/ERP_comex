"use client";

import Link from "next/link";
import { useI18n } from "./I18nProvider";

const sections = [
  { key: "pre", href: "/reports/pre" }, { key: "post", href: "/reports/post" }, { key: "endToEnd", href: "/reports/end-to-end" },
] as const;

/** The tabs of Indicadores: the two dashboards and End to End. */
export default function ReportTabs({ current }: { current: typeof sections[number]["key"] }) {
  const { m } = useI18n();
  const labels = { pre: m.reports.pre, post: m.reports.post, endToEnd: m.sidebar.items.endToEnd };
  return <nav className="tabs" aria-label={m.reports.scopeTabs}>
    {sections.map(section => <Link key={section.key} href={section.href} className={section.key === current ? "tab active" : "tab"}
      aria-current={section.key === current ? "page" : undefined}>{labels[section.key]}</Link>)}
  </nav>;
}
