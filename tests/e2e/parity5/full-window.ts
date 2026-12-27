// Cells that open a Modal on a page with `vh` units. A Modal fills the window, `vh` on the page is
// the root's, and a Chromium page has one viewport for both. So these cells, and no others, run
// with the system's bars hidden: the root is as large as the window, and one viewport is right for both.
//
// A root that is smaller than its window is tested on the devices, in
// tests/e2e/platform/catalog/offset-card.e2e.ts.

export const FULL_WINDOW_CELLS = ['codex-relay-pair', 'shadcn-dialog', 'shadcn-menu', 'rn-parity-suite-modal-open'];

/** Whether the cell of this name (with its scheme and size) runs with the system bars hidden. */
export const isFullWindow = (cell: string) =>
  FULL_WINDOW_CELLS.some((name) => cell.startsWith(`${name}-light-`) || cell.startsWith(`${name}-dark-`));

export interface WindowDump {
  viewport: number[];
  window?: number[];
  /** [x, y, width, height]; a held first frame does not have it. */
  viewportInWindow?: number[];
}

const same = (a: number, b: number) => Math.abs(a - b) <= 0.01;

/** Why a full-window cell cannot be judged, or null: the root is the window, in whole CSS px. */
export function windowFault({ viewport, window, viewportInWindow: at }: WindowDump): string | null {
  if (window?.length !== 2) return 'not judged: the host does not say how large the window is';
  const root = `the root is ${viewport.join('×')}`;
  if (!same(viewport[0], window[0]) || !same(viewport[1], window[1]))
    return `not judged: ${root}, the window ${window.join('×')}`;
  if (at && (!same(at[0], 0) || !same(at[1], 0))) return `not judged: ${root}, at ${at[0]}, ${at[1]} in the window`;
  if (window.some((side) => !same(side, Math.round(side))))
    return `not judged: the window is ${window.join('×')}, and Chromium takes whole CSS px only`;
  return null;
}

export interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Whether two pictures of the display are equal where the system bars are: `bars` px from the left, top, right and bottom. */
export function sameBars(a: Picture, b: Picture, [left, top, right, bottom]: number[]): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let y = 0; y < a.height; y++) {
    const across = y < top || y >= a.height - bottom;
    for (let x = 0; x < a.width; x++) {
      if (!across && x === left) x = Math.max(left, a.width - right);
      if (x >= a.width) break;
      const i = (y * a.width + x) * 4;
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) return false;
    }
  }
  return true;
}
