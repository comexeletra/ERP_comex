import { useEffect, useRef, type RefObject } from "react";
import { anchorInView, anchorShift } from "../lib/popover-anchor";

/**
 * Keeps an open panel (position: fixed, computed from its button when it opened) next to the button while the page, or any
 * scroller inside it, scrolls. The panel moves with the `translate` property, so the position the component computed stays
 * as it is and nothing re-renders; it ends (`onHide`) only when the button leaves the window. Scrolling the list inside the
 * panel does not move it. A resize still closes the panel in each component, because its size and side were chosen for the
 * window it opened in.
 */
export function useFollowAnchor(open: boolean, anchorRef: RefObject<HTMLElement | null>, panelRef: RefObject<HTMLElement | null>,
  onHide: () => void) {
  const hide = useRef(onHide);
  useEffect(() => { hide.current = onHide; });
  useEffect(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!open || !anchor || !panel) return undefined;
    const origin = anchor.getBoundingClientRect();
    const follow = (event: Event) => {
      if (event.target instanceof Node && panel.contains(event.target)) return;
      const rect = anchor.getBoundingClientRect();
      if (!anchorInView(rect, { width: window.innerWidth, height: window.innerHeight })) { hide.current(); return; }
      const { x, y } = anchorShift(origin, rect);
      panel.style.translate = `${x}px ${y}px`;
    };
    window.addEventListener("scroll", follow, true);
    return () => window.removeEventListener("scroll", follow, true);
  }, [open, anchorRef, panelRef]);
}
