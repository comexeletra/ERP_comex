"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "./I18nProvider";
import LanguageSwitcher from "./LanguageSwitcher";
import SidebarIcon from "./SidebarIcon";
import { Tooltip } from "./Tooltip";
import type { Theme } from "./useThemeToggle";

export type AccountMenuPosition = { left: number; bottom: number };

/** Opens beside the avatar, bottom-aligned with it, always inside the window (the sidebar clips whatever is drawn in it). */
export function accountMenuPosition(button: HTMLElement): AccountMenuPosition {
  const rect = button.getBoundingClientRect();
  const width = Math.min(288, window.innerWidth - 16);
  const left = Math.min(Math.max(8, rect.right + 8), Math.max(8, window.innerWidth - width - 8));
  return { left, bottom: Math.max(8, window.innerHeight - rect.bottom) };
}

/**
 * The account of the signed-in user: the avatar opens a menu with who is signed in, the language, the theme, the
 * password and the exit. It closes on Escape and on a click outside, and the focus goes back to the avatar.
 */
export default function AccountMenu({ collapsed, userName, initials, roleText, importerText, theme, onToggleTheme, onLogout }: {
  collapsed: boolean; userName: string; initials: string; roleText: string; importerText: string; theme: Theme;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void; onLogout: () => void;
}) {
  const { m } = useI18n();
  const t = m.sidebar;
  const [position, setPosition] = useState<AccountMenuPosition>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const open = position !== undefined;
  const themeLabel = theme === "dark" ? m.theme.light : m.theme.dark;
  const themeAria = theme === "dark" ? m.theme.lightAria : m.theme.darkAria;

  function close() {
    setPosition(undefined);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    menuRef.current?.focus();
    const closeOnResize = () => setPosition(undefined);
    window.addEventListener("resize", closeOnResize);
    return () => window.removeEventListener("resize", closeOnResize);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "Tab") return;
    const focusable = menuRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === menuRef.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return <>
    <Tooltip content={collapsed && !open ? `${userName} · ${t.role(roleText)} · ${t.importers(importerText)}` : undefined} placement="right">
      <button ref={triggerRef} className="sidebar-user" type="button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={t.openAccount} onClick={event => setPosition(accountMenuPosition(event.currentTarget))}>
        <span className="sidebar-avatar" aria-hidden="true">{initials || "U"}</span>
        <span className="sidebar-user-copy"><strong>{userName}</strong></span>
        <span className="sidebar-user-chevron"><SidebarIcon name="chevron" /></span>
      </button>
    </Tooltip>
    {open && typeof document !== "undefined" && createPortal(<>
      <button className="account-menu-backdrop" type="button" aria-label={t.closeAccount} tabIndex={-1} onClick={close} />
      <section ref={menuRef} className="account-menu" role="dialog" aria-label={t.account} tabIndex={-1}
        onKeyDown={handleKeyDown} style={position}>
        <div className="account-menu-user">
          <span className="account-menu-avatar" aria-hidden="true">{initials || "U"}</span>
          <span className="account-menu-user-copy"><strong>{userName}</strong><small>{t.role(roleText)}</small><small>{t.importers(importerText)}</small></span>
        </div>
        <LanguageSwitcher className="account-menu-language" />
        <button className="account-menu-action" type="button" onClick={onToggleTheme} aria-label={themeAria} aria-pressed={theme === "dark"}>
          <SidebarIcon name={theme === "dark" ? "sun" : "moon"} /><span>{themeLabel}</span>
        </button>
        <Link className="account-menu-action" href="/change-password" onClick={() => setPosition(undefined)}>
          <SidebarIcon name="password" /><span>{t.changePassword}</span>
        </Link>
        <button className="account-menu-action is-danger" type="button" onClick={onLogout}>
          <SidebarIcon name="logout" /><span>{t.logout}</span>
        </button>
      </section>
    </>, document.body)}
  </>;
}
