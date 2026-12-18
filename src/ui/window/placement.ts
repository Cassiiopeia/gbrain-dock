// Where the management window sits relative to the monitors: the pure geometry behind "move it into view" (native.ts
// reads the real window rectangle and monitor work areas, tests pass plain numbers).

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Top strip of the window that must be inside a monitor's work area so the window can still be grabbed and dragged. */
const TITLE_BAR_HEIGHT_PIXELS = 40;
/** Width of that strip that must be inside the work area. */
const MIN_REACHABLE_TITLE_BAR_WIDTH_PIXELS = 160;

const widthOf = (rect: Rect) => rect.right - rect.left;
const heightOf = (rect: Rect) => rect.bottom - rect.top;

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/** Distance between the rectangles' centers; picks the nearest monitor when the window overlaps none. */
function centerDistance(a: Rect, b: Rect): number {
  return Math.hypot((a.left + a.right - b.left - b.right) / 2, (a.top + a.bottom - b.top - b.bottom) / 2);
}

/** The title bar lies in the work area wide enough to be grabbed (a window hanging mostly outside is still reachable). */
export function isTitleBarReachable(rect: Rect, workArea: Rect): boolean {
  const visibleWidth = Math.min(rect.right, workArea.right) - Math.max(rect.left, workArea.left);
  const isTopInside = rect.top >= workArea.top && rect.top + TITLE_BAR_HEIGHT_PIXELS <= workArea.bottom;
  return isTopInside && visibleWidth >= Math.min(MIN_REACHABLE_TITLE_BAR_WIDTH_PIXELS, widthOf(rect));
}

/**
 * Where the window must move to be reachable, or null when it already is (or no monitor is known).
 * Unreachable (saved on a monitor that is gone, dragged off the edge) > nearest work area > clamp size and position into it.
 */
export function moveRectIntoView(rect: Rect, workAreas: Rect[]): Rect | null {
  if (workAreas.length === 0) return null;
  if (workAreas.some((area) => isTitleBarReachable(rect, area))) return null;
  const target = [...workAreas].sort((a, b) => overlapArea(rect, b) - overlapArea(rect, a) || centerDistance(rect, a) - centerDistance(rect, b))[0];
  const width = Math.min(widthOf(rect), widthOf(target));
  const height = Math.min(heightOf(rect), heightOf(target));
  const left = Math.min(Math.max(rect.left, target.left), target.right - width);
  const top = Math.min(Math.max(rect.top, target.top), target.bottom - height);
  return { left, top, right: left + width, bottom: top + height };
}

/** A POINT passed by value (x in the low 32 bits, y in the high 32 bits), as the 64-bit register the Win32 call reads. */
export function packPoint(x: number, y: number): bigint {
  return BigInt.asIntN(64, (BigInt(y) << 32n) | BigInt(x >>> 0));
}

export const centerOf = (rect: Rect) => ({ x: Math.round((rect.left + rect.right) / 2), y: Math.round((rect.top + rect.bottom) / 2) });
