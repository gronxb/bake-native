// Reads where text is drawn in the cells of tests/view-defaults/app/src/TextAlign.tsx, from the
// pixels of one screenshot. The cells are found by their color, so every host is measured the same
// way, and nothing here depends on accessibility boxes: a text's box fills its cell on every side.
import type { PNG } from 'pngjs';

export const CELL_WIDTH = 160;
export const LINE_HEIGHT = 22;
const CELL_RGB = [0xcf, 0xe8, 0xff] as const;
const DIRS = ['ltr', 'rtl'] as const;
const ALIGNS = ['start', 'end', 'left', 'right', 'center'] as const;

export type GroupName = 'line' | 'wrap' | 'box' | 'value' | 'placeholder' | 'style' | 'change' | 'changed';

const scripts = (['latin', 'hebrew'] as const).flatMap((script) => ALIGNS.map((align) => `${script} ${align}`));
const changes = [
  ...['text', 'field'].flatMap((kind) =>
    ['direction', 'start to end', 'left to right'].map((what) => `${kind} ${what}`),
  ),
  ...['start', 'end', 'match-parent'].map((align) => `${align} below the other direction`),
];

/** The rows of each group, top to bottom. Each row has an ltr and an rtl cell. */
export const GROUPS: Readonly<Record<GroupName, readonly string[]>> = {
  line: scripts,
  wrap: scripts,
  box: scripts,
  value: scripts,
  placeholder: scripts,
  style: ['auto', 'left', 'right', 'center'].map((align) => `inline ${align}`),
  change: changes,
  changed: changes,
};

/** One drawn line: the empty space beside its ink in CSS px, and the side its long word is on. */
export interface Line {
  readonly left: number;
  readonly right: number;
  readonly longWord: 'left' | 'right';
}
export type Cells = Readonly<Record<string, readonly Line[]>>;

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Runs of `true` at least `min` long, as [first, last + 1]. */
export function runs(on: readonly boolean[], min = 1): [number, number][] {
  const found: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= on.length; i++) {
    if (on[i] && start < 0) start = i;
    if (!on[i] && start >= 0) {
      if (i - start >= min) found.push([start, i]);
      start = -1;
    }
  }
  return found;
}

const distance = (png: PNG, x: number, y: number) => {
  const i = (y * png.width + x) * 4;
  return Math.max(...CELL_RGB.map((c, k) => Math.abs(png.data[i + k] - c)));
};
const isCell = (png: PNG, x: number, y: number) => distance(png, x, y) <= 10;

/** The cells, row by row and left to right. */
export function findCells(png: PNG): Rect[] {
  const wide = Math.round(png.width / 8);
  const rows: boolean[] = [];
  for (let y = 0; y < png.height; y++) {
    let count = 0;
    for (let x = 0; x < png.width; x++) if (isCell(png, x, y)) count++;
    rows.push(count >= wide);
  }
  return runs(rows, 8).flatMap(([y0, y1]) => {
    // The top pixels of a row are above its glyphs, so a cell is one unbroken run there.
    const y = y0 + 1;
    const columns = Array.from({ length: png.width }, (_, x) => isCell(png, x, y));
    return runs(columns, wide).map(([x0, x1]) => ({ x0, y0, x1, y1 }));
  });
}

function readLine(png: PNG, cell: Rect, y0: number, y1: number, scale: number): Line | undefined {
  const ink = Array.from({ length: cell.x1 - cell.x0 }, (_, i) => {
    // The outermost pixels may blend with the page.
    if (i < 2 || i >= cell.x1 - cell.x0 - 2) return false;
    for (let y = y0; y < y1; y++) if (distance(png, cell.x0 + i, y) > 64) return true;
    return false;
  });
  const parts = runs(ink);
  if (!parts.length) return undefined;
  const left = parts[0][0];
  const right = parts[parts.length - 1][1];
  let gap = [left, left] as [number, number];
  for (let i = 1; i < parts.length; i++) {
    if (parts[i][0] - parts[i - 1][1] > gap[1] - gap[0]) gap = [parts[i - 1][1], parts[i][0]];
  }
  const css = (px: number) => Math.round((px / scale) * 100) / 100;
  return {
    left: css(left),
    right: css(cell.x1 - cell.x0 - right),
    longWord: gap[0] - left >= right - gap[1] ? 'left' : 'right',
  };
}

/** The drawn lines of every cell of `group`, by `<row> <direction of the column>`. */
export function readCells(png: PNG, group: GroupName): Cells {
  const names = GROUPS[group].flatMap((row) => DIRS.map((dir) => `${row} | ${dir}`));
  const cells = findCells(png);
  if (cells.length !== names.length) {
    throw new Error(`${group}: expected ${names.length} cells in the screenshot, found ${cells.length}`);
  }
  return Object.fromEntries(
    names.map((name, i) => {
      const cell = cells[i];
      const scale = (cell.x1 - cell.x0) / CELL_WIDTH;
      const height = cell.y1 - cell.y0;
      const count = Math.max(1, Math.round(height / scale / LINE_HEIGHT));
      const lines: Line[] = [];
      for (let n = 0; n < count; n++) {
        const y = (k: number) => cell.y0 + Math.round((height * k) / count);
        const line = readLine(png, cell, y(n), y(n + 1), scale);
        if (line) lines.push(line);
      }
      return [name, lines];
    }),
  );
}

export type Side = 'left' | 'center' | 'right';

/** The side a line touches. Center: the same space on both sides. */
export function side(line: Pick<Line, 'left' | 'right'>, slack = 3): Side {
  if (Math.abs(line.left - line.right) <= slack) return 'center';
  return line.left < line.right ? 'left' : 'right';
}

const show = (line: Line) => `${side(line)} (${line.left} | ${line.right})`;

/** Whether `line` is on `want`'s side, with the same space there within `tolerance` CSS px. */
function placed(line: Line, want: Line, tolerance: number): boolean {
  const wanted = side(want);
  if (wanted === 'center') return side(line) === 'center';
  return Math.abs(line[wanted] - want[wanted]) <= tolerance;
}

/**
 * The cells whose ink is not where Chromium has it. System fonts differ in width, so the space on
 * the far side is not compared. A wrapped line may fill its cell, where both sides are right; the
 * last line is short and must be on one side only.
 */
export function misplaced(actual: Cells, chromium: Cells, tolerance = 2): string[] {
  return Object.entries(chromium).flatMap(([name, want]) => {
    const got = actual[name] ?? [];
    const last = got.at(-1);
    const right =
      last !== undefined &&
      got.length >= Math.min(want.length, 2) &&
      side(last) === side(want[0]) &&
      got.every((line) => placed(line, want[0], tolerance));
    if (right) return [];
    return [`${name}: Chromium ${want.map(show).join(', ')}; drawn ${got.map(show).join(', ') || 'nothing'}`];
  });
}

/** The one-line cells whose words are in another order than in Chromium. */
export function misordered(actual: Cells, chromium: Cells): string[] {
  return Object.entries(chromium).flatMap(([name, [want]]) => {
    const got = actual[name]?.[0]?.longWord;
    return got === want.longWord ? [] : [`${name}: long word ${want.longWord} in Chromium, ${got ?? 'not'} drawn`];
  });
}
