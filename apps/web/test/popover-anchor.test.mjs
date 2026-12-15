import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { anchorInView, anchorShift } from "../lib/popover-anchor.ts";

const rect = (left, top, width = 120, height = 40) => ({ left, top, right: left + width, bottom: top + height });
const viewport = { width: 1200, height: 800 };

test("the panel shifts by how far the button moved since it opened", () => {
  assert.deepEqual(anchorShift(rect(100, 300), rect(100, 300)), { x: 0, y: 0 });
  assert.deepEqual(anchorShift(rect(100, 300), rect(100, 180)), { x: 0, y: -120 });
  assert.deepEqual(anchorShift(rect(100, 300), rect(60, 340)), { x: -40, y: 40 });
});

test("the button is in view while any part of it is inside the window", () => {
  assert.equal(anchorInView(rect(100, 300), viewport), true);
  assert.equal(anchorInView(rect(100, -20), viewport), true); // half hidden above
  assert.equal(anchorInView(rect(100, 780), viewport), true); // half hidden below
});

test("the button out of the window ends the panel", () => {
  assert.equal(anchorInView(rect(100, -40), viewport), false); // bottom edge at 0
  assert.equal(anchorInView(rect(100, -300), viewport), false);
  assert.equal(anchorInView(rect(100, 800), viewport), false);
  assert.equal(anchorInView(rect(-120, 300), viewport), false);
  assert.equal(anchorInView(rect(1200, 300), viewport), false);
});

// Every anchored panel keeps following its button when the page scrolls, instead of closing and making the person reopen it.
const anchored = [["DateTreeFilter", "triggerRef", "panelRef"], ["DateRangeFilter", "triggerRef", "panelRef"],
  ["MultiSelectFilter", "triggerRef", "menuRef"], ["SearchableSelect", "pickerRef", "menuRef"],
  ["OperationalOptionSelect", "pickerRef", "menuRef"]];
for (const [name, anchorRef, panelRef] of anchored) {
  test(`${name} follows its button on scroll and no longer closes on it`, () => {
    const source = readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), "utf8");
    assert.match(source, new RegExp(`useFollowAnchor\\(open, ${anchorRef}, ${panelRef}, `));
    assert.doesNotMatch(source, /addEventListener\("scroll"/);
    assert.doesNotMatch(source, /closeOnPageScroll/);
  });
}

test("the column filter menu, a dialog over a backdrop, stays where it opened when the page scrolls", () => {
  const source = readFileSync(new URL("../components/ColumnFilterPopover.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /addEventListener\("scroll"/);
  assert.doesNotMatch(source, /closeOnScroll/);
  assert.match(source, /addEventListener\("resize"/);
});

test("the hook moves the panel with the translate property, leaving the position the component computed", () => {
  const source = readFileSync(new URL("../components/useFollowAnchor.ts", import.meta.url), "utf8");
  assert.match(source, /style\.translate/);
  assert.match(source, /addEventListener\("scroll"[^)]*true\)/); // capture: scrollers inside the page count too
  assert.match(source, /panel\.contains\(/); // the list inside the panel scrolls without moving it
});
