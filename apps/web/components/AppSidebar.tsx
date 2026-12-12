"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { productName } from "../lib/brand";
import { roleLabel } from "../lib/i18n/labels";
import { toggleSidebarGroup, withActiveSidebarGroup } from "../lib/sidebar-groups";
import { homeHref, isSidebarItemActive, visibleSidebarGroups } from "../lib/sidebar-menu";
import AccountMenu from "./AccountMenu";
import { useI18n } from "./I18nProvider";
import SidebarIcon from "./SidebarIcon";
import { Tooltip } from "./Tooltip";
import type { Theme } from "./useThemeToggle";

export default function AppSidebar({ collapsed, isMaster, displayName, roles, importerScopes, theme, onToggleTheme, onToggle, onLogout }: {
  collapsed: boolean; isMaster: boolean; displayName: string | null; roles: string[];
  importerScopes: string[]; theme: Theme; onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void; onToggle: () => void; onLogout: () => void;
}) {
  const pathname = usePathname();
  const { locale, m } = useI18n();
  const t = m.sidebar;
  const groups = visibleSidebarGroups({ isMaster, roles });
  const activeGroup = groups.find(group => group.items.some(item => isSidebarItemActive(pathname, item)))?.id;
  const [openGroups, setOpenGroups] = useState<readonly string[]>(() => withActiveSidebarGroup([], activeGroup));
  const [shownActiveGroup, setShownActiveGroup] = useState(activeGroup);
  if (activeGroup !== shownActiveGroup) {
    // Navigating to a page of a closed section opens it, so the current page stays visible.
    setShownActiveGroup(activeGroup);
    setOpenGroups(open => withActiveSidebarGroup(open, activeGroup));
  }
  const userName = displayName ?? t.authenticatedUser;
  const initials = userName.split(/\s+/u).filter(Boolean).slice(0, 2).map(name => name[0]).join("").toLocaleUpperCase(locale);
  const roleText = roles.length > 0 ? roles.map(role => roleLabel(m, role)).join(", ") : t.noRole;
  const importerText = isMaster ? t.allImporters : importerScopes.length > 0 ? importerScopes.join(", ") : t.noImporters;

  return <aside className={collapsed ? "app-sidebar is-collapsed" : "app-sidebar"}>
    <Link className="sidebar-brand" href={homeHref} aria-label={t.homeLabel}>
      <Image className="sidebar-brand-mark" src="/brand-mark.png" alt="" width={40} height={40} priority />
      <span className="sidebar-brand-copy">{productName}<small>{t.brandSubtitle}</small></span>
    </Link>
    <Tooltip content={collapsed ? t.expandTitle : t.collapseTitle} placement="right">
      <button className="sidebar-toggle" type="button" onClick={onToggle} aria-label={collapsed ? t.expandAria : t.collapseAria}>
        <SidebarIcon name="collapse" />
        <span>{collapsed ? t.expand : t.collapse}</span>
      </button>
    </Tooltip>
    <nav className="sidebar-navigation" aria-label={t.navigation}>
      {groups.map(group => {
        const open = !group.collapsible || openGroups.includes(group.id);
        const listId = `sidebar-group-${group.id}`;
        const heading = group.heading ? t.groups[group.heading] : undefined;
        return <section className={open ? "sidebar-group is-open" : "sidebar-group"} key={group.id}>
        {heading !== undefined && (group.collapsible
          ? <h2><button className="sidebar-group-toggle" type="button" aria-expanded={open} aria-controls={listId}
            onClick={() => setOpenGroups(current => toggleSidebarGroup(current, group.id))}>
            <span>{heading}</span><SidebarIcon name="chevron" />
          </button></h2>
          : <h2 className="sidebar-group-title">{heading}</h2>)}
        <ul id={listId}>{group.items.map(item => {
          const active = isSidebarItemActive(pathname, item);
          const label = heading === undefined ? t.items[item.label] : `${heading}: ${t.items[item.label]}`;
          return <li key={item.href}><Tooltip content={collapsed ? label : undefined} placement="right">
            <Link href={item.href} className={active ? "sidebar-link active" : "sidebar-link"}
              aria-current={active ? "page" : undefined} aria-label={collapsed ? label : undefined}>
              <SidebarIcon name={item.icon} /><span>{t.items[item.label]}</span>
            </Link>
          </Tooltip></li>;
      })}</ul>
      </section>;
      })}
    </nav>
    <section className="sidebar-account" aria-label={t.account}>
      <AccountMenu collapsed={collapsed} userName={userName} initials={initials} roleText={roleText} importerText={importerText}
        theme={theme} onToggleTheme={onToggleTheme} onLogout={onLogout} />
    </section>
  </aside>;
}
