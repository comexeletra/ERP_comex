import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [menu, sidebar, layout] = await Promise.all([source("components/AccountMenu.tsx"), source("components/AppSidebar.tsx"), source("app/styles/layout.css")]);

test("the sidebar footer is the avatar menu, and the old footer controls are gone", () => {
  assert.match(sidebar, /<AccountMenu collapsed=\{collapsed\}/u);
  for (const gone of [/LanguageSwitcher/u, /\/change-password/u, /onLogout\}>/u, /sidebar-account-action/u, /useThemeToggle\(\)/u]) {
    assert.doesNotMatch(sidebar, gone);
  }
});

test("the avatar button opens a dialog and reports whether it is open", () => {
  assert.match(menu, /className="sidebar-user" type="button" aria-haspopup="dialog" aria-expanded=\{open\}/u);
  assert.match(menu, /aria-label=\{t\.openAccount\}/u);
  assert.match(menu, /setPosition\(accountMenuPosition\(event\.currentTarget\)\)/u);
  assert.match(menu, /role="dialog" aria-label=\{t\.account\}/u);
});

test("it is drawn in a portal, because the sidebar clips whatever it holds", () => {
  assert.match(menu, /createPortal\(<>[\s\S]*<\/>, document\.body\)/u);
  assert.match(menu, /position: fixed|style=\{position\}/u);
});

test("it closes on Escape, on a click outside and when the window is resized, and the focus goes back to the avatar", () => {
  assert.match(menu, /event\.key === "Escape"\) \{ event\.preventDefault\(\); close\(\);/u);
  assert.match(menu, /className="account-menu-backdrop" type="button" aria-label=\{t\.closeAccount\} tabIndex=\{-1\} onClick=\{close\}/u);
  assert.match(menu, /function close\(\) \{\s*setPosition\(undefined\);\s*triggerRef\.current\?\.focus\(\);/u);
  assert.match(menu, /addEventListener\("resize"/u);
  assert.match(menu, /removeEventListener\("resize"/u);
});

test("the focus stays inside the open menu", () => {
  assert.match(menu, /menuRef\.current\?\.focus\(\)/u);
  assert.match(menu, /event\.key !== "Tab"/u);
  assert.match(menu, /event\.shiftKey/u);
});

test("it holds who is signed in, the language, the theme, the password and the exit", () => {
  assert.match(menu, /t\.role\(roleText\)/u);
  assert.match(menu, /t\.importers\(importerText\)/u);
  assert.match(menu, /<LanguageSwitcher className="account-menu-language" \/>/u);
  assert.match(menu, /onClick=\{onToggleTheme\}/u);
  assert.match(menu, /aria-pressed=\{theme === "dark"\}/u);
  assert.match(menu, /href="\/change-password"/u);
  assert.match(menu, /account-menu-action is-danger" type="button" onClick=\{onLogout\}/u);
});

test("the hint of the collapsed sidebar is a Tooltip, never the native title", () => {
  assert.match(menu, /<Tooltip content=\{collapsed && !open/u);
  assert.doesNotMatch(menu, /\stitle=/u);
});

test("each class of the menu has its rule, in tokens and without !important", () => {
  const classes = [...new Set([...menu.matchAll(/className="([^"]+)"/gu)].flatMap(match => match[1].split(/\s+/u)))];
  for (const name of classes) {
    if (name === "is-danger") continue;
    if (name === "sidebar-avatar") continue;
    assert.ok(layout.includes(`.${name}`), `.${name} has no rule`);
  }
  const rules = layout.split("\n").filter(line => /^\.(account-menu|sidebar-user)/u.test(line));
  assert.ok(rules.length >= 10);
  for (const rule of rules) {
    assert.doesNotMatch(rule, /!important/u);
    assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b/iu, "a literal colour outside tokens.css");
  }
});

test("the avatar of the menu uses the page colours, not the sidebar ones", () => {
  const rule = layout.split("\n").find(line => line.startsWith(".account-menu-avatar"));
  assert.ok(rule);
  assert.doesNotMatch(rule, /--sidebar-/u);
});
