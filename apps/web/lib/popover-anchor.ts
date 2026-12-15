/** The edges of an element in the window, as `getBoundingClientRect` gives them. */
export type AnchorRect = { left: number; top: number; right: number; bottom: number };

/** How far the button of an open panel has moved since the panel opened: the panel moves by the same amount. */
export function anchorShift(origin: AnchorRect, current: AnchorRect): { x: number; y: number } {
  return { x: current.left - origin.left, y: current.top - origin.top };
}

/** True while any part of the button is inside the window; a button scrolled out of sight ends its panel. */
export function anchorInView(rect: AnchorRect, viewport: { width: number; height: number }): boolean {
  return rect.bottom > 0 && rect.top < viewport.height && rect.right > 0 && rect.left < viewport.width;
}
