import { readFileSync } from 'node:fs';
import { expect } from 'e2e';
import type { App } from 'e2e';
import { PNG } from 'pngjs';

// An open modal's scrim, read from screenshots (platform/shadcn/modal-scrim.e2e.ts,
// platform/ui-sdk-showcase/modal-scrim.e2e.ts, platform/element-api/modal-scrim.e2e.ts).
//
// A `fixed inset-0` scrim (a popover's `::backdrop`) covers the whole screen in Chromium and does
// not move when the page behind it scrolls. A bottom sheet (`fixed`, `inset: auto 0 0 0`) sits on
// the screen's bottom edge. On iOS the brownfield app shows the page in a scroll view under a
// native navigation bar, above the home indicator and, in landscape, inside the safe area on both
// sides. Those bands are not part of the layout viewport: the host carries a fixed box that
// reaches a viewport edge through the band past it to the screen's edge (host.oschema
// `Sticky.edges`). Before that, the scrim stopped at the bands (an undimmed strip at the bottom
// and at each side in landscape, the page bright under the bar), the sheet stopped above the home
// indicator with the page showing under it, and the scrim rode up with a collapsing large title.
//
// Each check reads pixels: strips along the screen's edges, squares at its corners, and the
// bottom strip under a sheet. A pixel is dimmed when it is darker than an undimmed light page
// (`LIGHT`, luminance; the scrims are 40% black or more over a near-white page, about 150). The
// device is in light appearance.

export type Edge = 'top' | 'bottom' | 'left' | 'right';
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type Rgb = [number, number, number];
/** A rectangle in screen points. */
export type Box = { x: number; y: number; width: number; height: number };

/** Luminance below which a pixel counts as dimmed. */
const LIGHT = 205;
/** The depth of an edge strip and the side of a corner square, in points. */
const DEPTH = 6;
/** The bottom strip under a sheet, in points: below the home indicator (5 pt tall, 8 pt above
 *  the screen's bottom edge on iPhones), which is dark on a light sheet. */
const FLOOR = 4;

/** A screenshot in the screen's own orientation and in points (`scale` pixels each). */
export class Shot {
  readonly width: number;
  readonly height: number;
  constructor(
    private readonly png: PNG,
    readonly scale: number,
    private readonly rotate: 0 | 90,
  ) {
    this.width = (rotate ? png.height : png.width) / scale;
    this.height = (rotate ? png.width : png.height) / scale;
  }

  /** The pixel at screen pixel (x, y). An iOS simulator's screenshot stays in the device's
   *  portrait space in landscape (`rotate`): the screen's top-left is the image's bottom-left. */
  private rgb(x: number, y: number): Rgb {
    const [ix, iy] = this.rotate ? [y, this.png.height - 1 - x] : [x, y];
    const i = (iy * this.png.width + ix) * 4;
    return [this.png.data[i], this.png.data[i + 1], this.png.data[i + 2]];
  }

  /** Visits every other pixel of `box` (points), clipped to the screen, outside `except`. */
  private each(box: Box, f: (c: Rgb) => void, except?: Box) {
    const s = this.scale;
    const x0 = Math.max(0, Math.round(box.x * s)),
      y0 = Math.max(0, Math.round(box.y * s));
    const x1 = Math.min(Math.round(this.width * s), Math.round((box.x + box.width) * s));
    const y1 = Math.min(Math.round(this.height * s), Math.round((box.y + box.height) * s));
    const out = (x: number, y: number) =>
      !except ||
      x < except.x * s ||
      x >= (except.x + except.width) * s ||
      y < except.y * s ||
      y >= (except.y + except.height) * s;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) if (out(x, y)) f(this.rgb(x, y));
  }

  /** The fraction of `box` that is dimmed, leaving out `except` (the modal's own box). */
  dimmed(box: Box, except?: Box): number {
    let dim = 0,
      all = 0;
    this.each(
      box,
      ([r, g, b]) => {
        all++;
        if (0.299 * r + 0.587 * g + 0.114 * b < LIGHT) dim++;
      },
      except,
    );
    return all ? dim / all : 0;
  }

  /** Whether the pixel at (x, y) points is dimmed. */
  dimAt(x: number, y: number): boolean {
    const [r, g, b] = this.rgb(Math.round(x * this.scale), Math.round(y * this.scale));
    return 0.299 * r + 0.587 * g + 0.114 * b < LIGHT;
  }

  /** The light box of a dialog's card over the scrim, wherever the card is placed (its own CSS
   *  can put it off the screen's center: a fixed `top` in landscape). Its row is the middle of the
   *  longest undimmed run down the screen's middle column; its left and right are the outermost
   *  undimmed points across that row (the card's padding: the page under the scrim is dimmed),
   *  its top and bottom where its side padding meets the scrim. */
  centerCard(): Box | undefined {
    const y = cardRow((y) => this.dimAt(this.width / 2, y), this.height);
    if (y === undefined) return undefined;
    let l = -1,
      r = -1;
    for (let x = 0; x < this.width; x++)
      if (!this.dimAt(x, y)) {
        if (l < 0) l = x;
        r = x;
      }
    if (l < 0) return undefined;
    // Inside the card's side padding (16 pt or more), where a 16 pt corner leaves 2 pt.
    const x = l + 8;
    let t = y,
      b = y;
    while (t > 0 && !this.dimAt(x, t - 1)) t--;
    while (b < this.height - 1 && !this.dimAt(x, b + 1)) b++;
    return { x: l - 2, y: t - 4, width: r - l + 5, height: b - t + 9 };
  }

  /** The fraction of `box` within `tolerance` of `color` on every channel. */
  matches(box: Box, color: Rgb, tolerance = 6): number {
    let hit = 0,
      all = 0;
    this.each(box, (c) => {
      all++;
      if (c.every((v, i) => Math.abs(v - color[i]) <= tolerance)) hit++;
    });
    return all ? hit / all : 0;
  }

  /** The most common color of `box`. */
  color(box: Box): Rgb {
    const counts = new Map<string, number>();
    this.each(box, (c) => {
      const k = c.join(',');
      counts.set(k, (counts.get(k) ?? 0) + 1);
    });
    const [k] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['255,255,255'];
    return k.split(',').map(Number) as Rgb;
  }

  edge(e: Edge, depth = DEPTH): Box {
    const { width: w, height: h } = this;
    return {
      top: { x: 0, y: 0, width: w, height: depth },
      bottom: { x: 0, y: h - depth, width: w, height: depth },
      left: { x: 0, y: 0, width: depth, height: h },
      right: { x: w - depth, y: 0, width: depth, height: h },
    }[e];
  }

  corner(c: Corner): Box {
    const { width: w, height: h } = this;
    return {
      x: c.endsWith('left') ? 0 : w - DEPTH,
      y: c.startsWith('top') ? 0 : h - DEPTH,
      width: DEPTH,
      height: DEPTH,
    };
  }
}

/** The screen as `shoot` (`app.screenshot`) sees it: `size` is the screen in points (the tap
 *  space, landscape when the device is). */
export async function shot(app: App, label: string, size: { width: number; height: number }): Promise<Shot> {
  const png = PNG.sync.read(readFileSync(await app.screenshot(label)));
  const landscape = size.width > size.height;
  const rotate = landscape !== png.width > png.height ? 90 : 0;
  const scale = Math.max(png.width, png.height) / Math.max(size.width, size.height);
  return new Shot(png, scale, rotate);
}

/** The middle of the longest undimmed run among rows 0..height-1 (`dimmed(y)` reads one row's
 *  point in the screen's middle column), or undefined when every row is dimmed. */
export function cardRow(dimmed: (y: number) => boolean, height: number): number | undefined {
  let best: [number, number] | undefined;
  let start = -1;
  for (let y = 0; y <= height; y++) {
    const light = y < height && !dimmed(y);
    if (light && start < 0) start = y;
    if (!light && start >= 0) {
      if (!best || y - start > best[1] - best[0]) best = [start, y];
      start = -1;
    }
  }
  return best && (best[0] + best[1] - 1) / 2;
}

const pct = (f: number) => `${(f * 100).toFixed(0)}%`;

/** A Dialog: its scrim covers all four edges and corners of the screen, around the dialog's
 *  card (a phone in landscape: the card is as tall as the layout viewport and reaches into the
 *  bands above and below it, but not past its rounded corners). */
export function expectDialogScrim(s: Shot, when: string) {
  const card = s.centerCard();
  const edges = (['top', 'bottom', 'left', 'right'] as const).map((e) => [e, s.dimmed(s.edge(e), card)] as const);
  const corners = (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map(
    (c) => [c, s.dimmed(s.corner(c), card)] as const,
  );
  const all = [...edges, ...corners].map(([k, f]) => `${k} ${pct(f)}`).join(', ') + `; card ${JSON.stringify(card)}`;
  for (const [e, f] of edges) expect(f, `${when}: the ${e} edge is dimmed (${all})`).toBeGreaterThanOrEqual(0.9);
  for (const [c, f] of corners) expect(f, `${when}: the ${c} corner is dimmed (${all})`).toBeGreaterThanOrEqual(0.9);
}

/** A bottom sheet (`panel`: its box in points): the scrim covers the screen around it, edges
 *  and corners, and the sheet's own background runs down to the screen's bottom edge. */
export function expectSheet(s: Shot, panel: Box, when: string) {
  const { width: w, height: h } = s;
  const above = panel.y - 2;
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  const fullWidth = near(panel.x, 0) && near(panel.x + panel.width, w);
  // The sheet's background: its left padding, below its rounded corner.
  const sheet = s.color({ x: panel.x + 6, y: panel.y + 20, width: 6, height: 40 });
  const regions: [string, number][] = [
    ['top edge', s.dimmed(s.edge('top'))],
    ['top-left corner', s.dimmed(s.corner('top-left'))],
    ['top-right corner', s.dimmed(s.corner('top-right'))],
    ['left edge above the sheet', s.dimmed({ x: 0, y: 0, width: DEPTH, height: above })],
    ['right edge above the sheet', s.dimmed({ x: w - DEPTH, y: 0, width: DEPTH, height: above })],
  ];
  if (!fullWidth) {
    // Beside a sheet narrower than the screen (landscape): the scrim reaches the bottom edge and
    // the bottom corners, on both sides of the sheet.
    regions.push(
      ['left edge', s.dimmed(s.edge('left'))],
      ['right edge', s.dimmed(s.edge('right'))],
      ['bottom-left corner', s.dimmed(s.corner('bottom-left'))],
      ['bottom-right corner', s.dimmed(s.corner('bottom-right'))],
      ['bottom edge left of the sheet', s.dimmed({ x: 0, y: h - FLOOR, width: panel.x - 2, height: FLOOR })],
      [
        'bottom edge right of the sheet',
        s.dimmed({ x: panel.x + panel.width + 2, y: h - FLOOR, width: w - panel.x - panel.width - 2, height: FLOOR }),
      ],
    );
  }
  // Under the sheet, at the screen's bottom edge: the sheet's background, not the page.
  const floor = s.matches({ x: panel.x + 14, y: h - FLOOR, width: panel.width - 28, height: FLOOR }, sheet);
  const all = [...regions, ['sheet at the bottom edge', floor] as [string, number]]
    .map(([k, f]) => `${k} ${pct(f)}`)
    .join(', ');
  for (const [k, f] of regions)
    expect(f, `${when}: the ${k} is dimmed (${all}; sheet ${JSON.stringify(panel)})`).toBeGreaterThanOrEqual(0.9);
  expect(
    floor,
    `${when}: the sheet's background (rgb ${sheet.join(', ')}) reaches the screen's bottom edge (${all}; sheet ${JSON.stringify(panel)})`,
  ).toBeGreaterThanOrEqual(0.9);
}

/** The sheet's box in points, from the pixels: its left and right are the outermost undimmed
 *  points 40 pt above the screen's bottom (its padding; the page under the scrim is dimmed), its
 *  top where its left padding meets the scrim above it. */
export function panelOf(s: Shot): Box {
  const y = s.height - 40;
  let l = -1,
    r = -1;
  for (let x = 0; x < s.width; x++)
    if (!s.dimAt(x, y)) {
      if (l < 0) l = x;
      r = x;
    }
  if (l < 0) throw new Error('no sheet 40 pt above the bottom edge');
  const x = l + 6;
  let t = y;
  while (t > 0 && !s.dimAt(x, t - 1)) t--;
  return { x: l, y: t, width: r - l + 1, height: s.height - t };
}
