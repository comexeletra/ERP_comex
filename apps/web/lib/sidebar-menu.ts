import type { Messages } from "./i18n/pt-BR";

export type SidebarIconName = "guide" | "orders" | "ship" | "reports" | "portfolio" | "followUp" | "catalog"
  | "sc" | "noIp" | "noPo" | "quality" | "audit" | "sourceAudit" | "users" | "events" | "flow";

export type SidebarItem = {
  label: keyof Messages["sidebar"]["items"]; href: string; icon: SidebarIconName; match?: string[]; exclude?: string[]; exact?: boolean;
};

/** A group without `heading` has no title; only a `collapsible` group can be closed by the user. */
export type SidebarGroup = {
  id: "start" | "operation" | "management" | "support";
  heading?: keyof Messages["sidebar"]["groups"];
  collapsible?: boolean;
  items: SidebarItem[];
};

export type SidebarAccess = { isMaster: boolean; roles: readonly string[] };

/** The platform opens here after the login, and the brand at the top of the menu leads back to it. */
export const homeHref = "/reports/pre";

const startItems: SidebarItem[] = [
  { label: "indicators", href: "/reports/pre", icon: "reports", match: ["/reports"] },
  { label: "onboarding", href: "/onboarding", icon: "guide" },
  { label: "flowchart", href: "/fluxos", icon: "flow" },
];

// Same order as the work: portfolio of POs, product lines, IPs, Follow Up, invoice. End to End is a tab of Indicadores.
const operationItems: SidebarItem[] = [
  { label: "preShipment", href: "/", icon: "orders", match: ["/purchase-orders"], exclude: ["/purchase-orders/lines"] },
  { label: "productPortfolio", href: "/purchase-orders/lines", icon: "portfolio" },
  { label: "postShipment", href: "/processes", icon: "ship" },
  { label: "followUp", href: "/follow-up", icon: "followUp" },
  { label: "invoiceAudit", href: "/invoices/audit", icon: "audit" },
];

const supportItems: SidebarItem[] = [
  { label: "dataQuality", href: "/quality", icon: "quality" },
  { label: "sourceAudit", href: "/source-audit", icon: "sourceAudit" },
  { label: "linesWithoutIp", href: "/pending-import-items", icon: "noIp" },
  { label: "linesWithoutPo", href: "/unassigned-po-items", icon: "noPo" },
];

const purchaseRequestsItem: SidebarItem = { label: "purchaseRequests", href: "/pcm", icon: "sc" };

const adminItems: SidebarItem[] = [
  { label: "users", href: "/admin/users", icon: "users" },
  { label: "outbox", href: "/admin/outbox", icon: "events" },
];

/** What the menu shows for this access. The API still decides what each screen allows. */
export function visibleSidebarGroups({ isMaster, roles }: SidebarAccess): SidebarGroup[] {
  const sees = isMaster || roles.includes("Administrador") || roles.includes("PCM");
  return [
    { id: "start", items: startItems },
    { id: "operation", heading: "operation", items: sees ? [...operationItems, purchaseRequestsItem] : operationItems },
    { id: "management", items: [{ label: "catalog", href: "/catalog", icon: "catalog", exact: true }] },
    { id: "support", heading: "support", collapsible: true, items: isMaster ? [...supportItems, ...adminItems] : supportItems },
  ];
}

export function isSidebarItemActive(pathname: string, item: SidebarItem) {
  if (item.exclude?.some(path => pathname === path || pathname.startsWith(`${path}/`))) return false;
  if (item.match?.some(path => pathname === path || pathname.startsWith(`${path}/`))) return true;
  if (item.exact) return pathname === item.href;
  return pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));
}
