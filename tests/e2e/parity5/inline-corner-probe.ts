// Chromium's rounded borders around inline text, as the reference for where two border sides meet:
//   node tests/e2e/parity5/inline-corner-probe.ts
// A bordered span whose text breaks over three lines, with equal and unequal border widths, with one
// color and with a color per side, at 1x, 2x, 2.625x and 3x. For each piece it prints:
//   rule      border pixels that have the color the rule gives, of those that are clearly in one side.
//             The rule (native/rust/crates/bake-core/src/paint_effects/border_sides.rs): the border is
//             the area between the outer and the inner curve, inner radius = outer radius - width, not
//             below 0, for each axis (CSS Backgrounds 3 §4.2). Two sides meet on the line from the corner
//             of the border box through the corner of the padding box.
//   past      the same for the pixels beyond the corner of the padding box, which a side that ends
//             there leaves unpainted. "0/0" says that the piece has no such pixel.
// Then the top left corner of the first piece and the bottom right corner of the last one, one letter a
// device pixel: T R B L a side, '.' the background, '?' a mixture.
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { chromiumArgs } from './web.ts';

type Four = [number, number, number, number]; // top, right, bottom, left
type Rgb = [number, number, number];
interface Piece {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SCALES = [1, 2, 2.625, 3];
const RADIUS = 14;
const SIDES = 'TRBL';
const COLORS: Rgb[] = [
  [255, 0, 0],
  [0, 160, 0],
  [0, 0, 255],
  [255, 0, 255],
];
const BACKGROUND: Rgb = [255, 255, 0];
const WIDTHS: Record<string, Four> = { equal: [6, 6, 6, 6], unequal: [2, 8, 6, 4] };
const CLEAR = 0.75; // device px from every edge of a side, so that no smoothed pixel is judged

const css = (c: Rgb) => `rgb(${c.join(',')})`;
const html = (widths: Four, colors: Rgb[]) => `<!doctype html><body style="margin:0;background:white">
  <div style="width:150px;padding:12px;font:16px/48px monospace;color:transparent">ab <span id="box" style="
    padding:6px 8px;border-style:solid;border-width:${widths.map((w) => `${w}px`).join(' ')};
    border-color:${colors.map(css).join(' ')};border-radius:${RADIUS}px;background:${css(BACKGROUND)}"
    >one two three four five six seven</span> cd</div></body>`;

/** The side that owns a point of the piece, or '.' for the inside, or '' when it is close to an edge. */
function owner(px: number, py: number, box: Piece, widths: Four, radii: Four): { side: string; past: boolean } {
  const none = { side: '', past: false };
  const right = px > box.w / 2;
  const bottom = py > box.h / 2;
  const corner = bottom ? (right ? 2 : 3) : right ? 1 : 0;
  const x = right ? box.w - px : px; // from the two outer edges of this corner
  const y = bottom ? box.h - py : py;
  const sideX = right ? 1 : 3;
  const sideY = bottom ? 2 : 0;
  const [wx, wy, r] = [widths[sideX]!, widths[sideY]!, radii[corner]!];
  if (x < CLEAR || y < CLEAR) return none;
  if (x < r && y < r && Math.hypot(r - x, r - y) > r - CLEAR) return none;
  // Inside the inner curve by `grow` device px (below 0: outside it by that much).
  const inside = (grow: number) => {
    const [ix, iy] = [x - wx - grow, y - wy - grow];
    if (ix < 0 || iy < 0) return false;
    const [rx, ry] = [Math.max(0, r - wx - grow), Math.max(0, r - wy - grow)];
    return !(ix < rx && iy < ry) || ((rx - ix) / rx) ** 2 + ((ry - iy) / ry) ** 2 <= 1;
  };
  if (inside(CLEAR)) return { side: '.', past: false };
  if (inside(-CLEAR)) return none;
  const past = x > wx && y > wy;
  if (wx === 0) return { side: SIDES[sideY]!, past };
  if (wy === 0) return { side: SIDES[sideX]!, past };
  const join = (x * wy - y * wx) / Math.hypot(wx, wy);
  if (Math.abs(join) < CLEAR) return none;
  return { side: SIDES[join > 0 ? sideY : sideX]!, past };
}

async function probe(scale: number): Promise<string[]> {
  const out: string[] = [];
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    out.push(`== ${scale}x, Chromium ${browser.version()}`);
    const page = await browser.newPage({ viewport: { width: 240, height: 360 }, deviceScaleFactor: scale });
    for (const [name, cssWidths] of Object.entries(WIDTHS)) {
      for (const colors of [COLORS, COLORS.map(() => COLORS[0]!)]) {
        await page.setContent(html(cssWidths, colors));
        const rects: Piece[] = await page.evaluate(() =>
          [...document.getElementById('box')!.getClientRects()].map((r) => ({
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
          })),
        );
        if (rects.length < 3) throw new Error(`setup failed: ${rects.length} pieces, three are needed`);
        const image = PNG.sync.read(await page.screenshot());
        const letter = (x: number, y: number) => {
          const at = (y * image.width + x) * 4;
          const near = (c: Rgb) => c.every((v, i) => Math.abs(image.data[at + i]! - v) <= 12);
          const side = colors.findIndex(near);
          return side >= 0 ? SIDES[side]! : near(BACKGROUND) ? '.' : near([255, 255, 255]) ? ' ' : '?';
        };
        const four = new Set(colors.map(css)).size > 1;
        out.push(`-- ${name} widths ${cssWidths.join('/')}, ${four ? 'a color per side' : 'one color'}`);
        const corners: string[] = [];
        rects.forEach((rect, i) => {
          const [first, last] = [i === 0, i === rects.length - 1];
          // Chromium paints on whole device px: the edges are rounded, a width is rounded down.
          const x0 = Math.round(rect.x * scale);
          const y0 = Math.round(rect.y * scale);
          const box = {
            x: x0,
            y: y0,
            w: Math.round((rect.x + rect.w) * scale) - x0,
            h: Math.round((rect.y + rect.h) * scale) - y0,
          };
          const widths = cssWidths.map((w) => Math.max(1, Math.floor(w * scale))) as Four;
          if (!first) widths[3] = 0; // a cut piece has no border and no corner at the cut
          if (!last) widths[1] = 0;
          const r = RADIUS * scale;
          const radii: Four = [first ? r : 0, last ? r : 0, last ? r : 0, first ? r : 0];
          const counts = { rule: [0, 0], past: [0, 0] };
          for (let y = 0; y < box.h; y++) {
            for (let x = 0; x < box.w; x++) {
              const want = owner(x + 0.5, y + 0.5, box, widths, radii);
              if (want.side === '' || want.side === '.') continue;
              const got = letter(box.x + x, box.y + y);
              const right = got === (four ? want.side : 'T') ? 1 : 0;
              counts.rule[0]! += right;
              counts.rule[1]!++;
              if (want.past) {
                counts.past[0]! += right;
                counts.past[1]!++;
              }
            }
          }
          out.push(
            `piece ${i + 1}/${rects.length} css ${[rect.x, rect.y, rect.w, rect.h].map((v) => +v.toFixed(4)).join(' ')}` +
              ` device ${box.x} ${box.y} ${box.w} ${box.h}  rule ${counts.rule.join('/')}  past ${counts.past.join('/')}`,
          );
          if (four && (first || last)) {
            const size = Math.ceil(r * 0.75);
            const [cx, cy] = first ? [box.x, box.y] : [box.x + box.w - size, box.y + box.h - size];
            for (let y = 0; y < size; y++) {
              corners.push(Array.from({ length: size }, (_, x) => letter(cx + x, cy + y)).join(''));
            }
            corners.push('');
          }
        });
        out.push(...corners);
      }
    }
  } finally {
    await browser.close();
  }
  return out;
}

// One browser after the other: the scale is an argument of the process.
for (const scale of SCALES) console.log((await probe(scale)).join('\n'));
