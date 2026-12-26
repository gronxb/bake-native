// Where Chromium draws an underline and a line-through on a real screen of 1x, 2x, 2.625x and 3x: the rows each line
// fills, against the rule of Chromium's source in device px, the same rule in CSS px, and a wrong rule that must fail.
//   node parity5/underline-probe.ts <Ahem.ttf>      (from tests/e2e)
// Ahem is fonts/Ahem.ttf of web-platform-tests; it is not in this repository.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { openProbePage } from './probe-browser.ts';

type Kind = 'line-through' | 'underline';
type Font = { size: number; ascent: number };
type Line = Font & { color: string };
/** One piece of text: its box, its own font, and the font and colour of every element that sets a line, outermost first. */
type Piece = Font & { x: number; top: number; baseline: number; lines: Line[] };
type Case = { name: string; html: string; style?: string; offset?: number; skipped?: boolean };
/** Top and height. */
type Rows = [number, number];

const ahemPath = process.argv[2];
if (!ahemPath) throw new Error('usage: node parity5/underline-probe.ts <Ahem.ttf>');
const ahem = readFileSync(ahemPath).toString('base64');
const font = readFileSync(join(process.cwd(), 'parity5/fonts/BakeParitySans-Regular.ttf')).toString('base64');
const sizes = [10, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48];
const scales = [1, 2, 2.625, 3];
const red = 'rgb(255, 0, 0)';
const blue = 'rgb(0, 0, 255)';

/** Blink's layout unit. It also takes away the noise of the way from device px to CSS px and back. */
const unit = (value: number) => Math.round(value * 64) / 64;

/** C's `roundf`: a half goes away from zero, so -4.5 becomes -5. `Math.round` gives -4. */
const roundf = (value: number) => Math.sign(value) * Math.round(Math.abs(value));

/**
 * The rule of `text_decoration_info.cc`, `text_decoration_offset.cc` and `decoration_line_painter.cc`, in the unit of
 * its inputs. `boxTop` is the top of the text's box, `font` the font of the element that sets the line, `offset` a
 * given `text-underline-offset`. `whole` makes the thickness a whole number.
 */
function rule(kind: Kind, boxTop: number, font: Font, offset: number | undefined, whole = Math.floor): Rows {
  const thickness = Math.max(1, font.size / 10);
  const gap = offset === undefined ? Math.max(1, Math.ceil(thickness / 2)) : roundf(offset);
  const fromTop = kind === 'underline' ? Math.round(font.ascent) + gap : (2 * font.ascent) / 3 - thickness / 2;
  return [Math.floor(Math.round(boxTop) + fromTop + 0.5), Math.max(1, whole(thickness))];
}

function casesOf(kind: Kind): Case[] {
  // Every element with a line starts with a text of its own: its ascent is read from that text.
  const lined = (color: string, size: number, inner = '', offset?: number) =>
    `<span data-line="${color}" style="font-size:${size}px;text-decoration:${kind};text-decoration-color:${color}${offset === undefined ? '' : `;text-underline-offset:${offset}px`}">HHHH${inner}</span>`;
  const text = (size: number) => `<span style="font-size:${size}px">HHHH</span>`;
  const both: Case[] = [
    ...sizes.map((size) => ({ name: `sans ${size}px`, html: lined(red, size) })),
    ...sizes.map((size) => ({ name: `Ahem ${size}px`, html: lined(red, size), style: 'font-family:A' })),
    { name: 'sans 16px, line-height 40px', html: lined(red, 16), style: 'line-height:40px' },
    // The view and the text in it both start at a fraction of a CSS px. A host rounds inside its view.
    ...[14, 16, 20].map((size) => ({
      name: `sans ${size}px, 7.3px inside its view`,
      html: lined(red, size),
      style: 'padding-top:7.3px',
    })),
  ];
  if (kind === 'underline') {
    const given = [-1.5, 0, 1.5, 3].flatMap((offset) =>
      [13, 16, 20, 32].map((size) => ({
        name: `sans ${size}px, text-underline-offset ${offset}px`,
        html: lined(red, size, '', offset),
        offset,
        // A negative offset puts the line across the feet of the H.
        style: 'text-decoration-skip-ink:none',
      })),
    );
    // Chromium leaves an underline out where a glyph crosses it (`text-decoration-skip-ink: auto`). Ahem's H goes below
    // the baseline and as wide as its advance, so with `auto` nothing is left of the line.
    const inked = both.map((item) =>
      item.name.startsWith('Ahem') ? { ...item, style: `${item.style};text-decoration-skip-ink:none` } : item,
    );
    const skipped = { name: 'Ahem 20px, skip-ink auto', html: lined(red, 20), style: 'font-family:A', skipped: true };
    return [...inked, ...given, skipped];
  }
  return [
    ...both,
    { name: 'parent 16px, child 32px', html: lined(red, 16, text(32)) },
    { name: 'parent 32px, child 16px', html: lined(red, 32, text(16)) },
    { name: 'parent 16px, child 32px, both struck', html: lined(red, 16, lined(blue, 32)) },
    { name: 'Ahem parent 16px, child 32px', html: lined(red, 16, text(32)), style: 'font-family:A' },
  ];
}

/** Returns whether the wrong rule was seen as wrong. */
async function probe(kind: Kind, scale: number): Promise<boolean> {
  const cases = casesOf(kind);
  // Three columns. Steps that are no whole pixels give each view another fraction.
  const step = 100.37;
  const place = (i: number) => ({ left: 10 + (i % 3) * 260, top: 10 + Math.floor(i / 3) * step + (i % 3) * 0.29 });
  const { browser, page } = await openProbePage(scale, {
    width: 800,
    height: Math.ceil(20 + Math.ceil(cases.length / 3) * step),
  });
  const views = cases
    .map(
      ({ html, style }, i) =>
        `<div class="case" style="position:absolute;white-space:nowrap;left:${place(i).left}px;top:${place(i).top}px;line-height:normal;${style ?? ''}">${html}<span class="b" style="display:inline-block;width:1px;height:0"></span></div>`,
    )
    .join('');
  await page.setContent(
    `<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}@font-face{font-family:A;src:url(data:font/ttf;base64,${ahem})}body{font-family:P;font-synthesis:none;margin:0;background:#fff;color:transparent}</style>${views}`,
  );
  await page.evaluate(() => document.fonts.ready);
  const loaded: string[] = await page.evaluate(() =>
    [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family),
  );
  if (loaded.length !== 2) throw new Error(`loaded only: ${loaded.join(', ') || 'no font'}`);
  const pieces: Piece[][] = await page.evaluate(() => {
    const read = (node: Node, baseline: number) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(node.parentElement!).fontSize);
      return { x: box.x + box.width / 2, top: box.top, size, ascent: baseline - box.top };
    };
    return [...document.querySelectorAll('.case')].map((row) => {
      const baseline = row.querySelector('.b')!.getBoundingClientRect().bottom;
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const found: Piece[] = [];
      while (walker.nextNode()) {
        const lines: Line[] = [];
        for (let e = walker.currentNode.parentElement; e && e !== row; e = e.parentElement) {
          const color = e.getAttribute('data-line');
          if (color) lines.unshift({ ...read(e.firstChild!, baseline), color });
        }
        found.push({ ...read(walker.currentNode, baseline), baseline, lines });
      }
      return found;
    });
  });
  const png = PNG.sync.read(await page.screenshot());
  /** The rows of `color` in the column `x`, in device px: `[first, last]`, or null when there are none. */
  const inkOf = (x: number, from: number, to: number, color: string): [number, number] | null => {
    let ink: [number, number] | null = null;
    for (let y = Math.max(0, Math.round(from * scale)); y < Math.min(png.height, Math.round(to * scale)); y++) {
      const at = (y * png.width + Math.round(x * scale)) * 4;
      if (`rgb(${png.data[at]}, ${png.data[at + 1]}, ${png.data[at + 2]})` === color) ink = [ink ? ink[0] : y, y];
    }
    return ink;
  };
  const range = ([top, height]: Rows) => `${top}..${top + height - 1}`;
  /** Rows in CSS px, on the screen: each edge at the nearest device px. */
  const onScreen = ([top, height]: Rows): Rows => {
    const first = Math.round(top * scale);
    return [first, Math.round((top + height) * scale) - first];
  };
  const differ = { device: 0, css: 0, inView: 0, wrong: 0 };
  let count = 0;
  console.log(`${kind} at ${scale}x, every number in device px`);
  cases.forEach(({ name, offset, skipped }, i) => {
    const from = place(i).top - 5;
    for (const piece of pieces[i]) {
      for (const line of piece.lines) {
        const ink = inkOf(piece.x, from, from + step - 5, line.color);
        const drawn = ink ? `${ink[0]}..${ink[1]}` : 'none';
        if (skipped) {
          console.log(`  ${name} | drawn ${drawn} | expected none: ${drawn === 'none' ? 'ok' : 'DIFFERS'}`);
          continue;
        }
        const boxTop = unit(piece.top * scale);
        const viewTop = unit(place(i).top * scale);
        const inDevice = { size: line.size * scale, ascent: unit(line.ascent * scale) };
        const given = offset === undefined ? undefined : offset * scale;
        const [topInView, height] = rule(kind, boxTop - viewTop, inDevice, given);
        const rows = {
          device: range(rule(kind, boxTop, inDevice, given)),
          css: range(onScreen(rule(kind, unit(piece.top), { size: line.size, ascent: unit(line.ascent) }, offset))),
          inView: range([Math.round(viewTop) + topInView, height]),
          wrong: range(rule(kind, boxTop, inDevice, given, Math.ceil)),
        };
        count++;
        for (const key of ['device', 'css', 'inView', 'wrong'] as const) if (rows[key] !== drawn) differ[key]++;
        const fits =
          rows.device === drawn ? (rows.css === drawn ? 'both' : 'device px') : rows.css === drawn ? 'CSS px' : 'NONE';
        console.log(
          `  ${name} | text ${piece.size}px, line of ${line.size}px ${line.color}` +
            ` | view top ${viewTop.toFixed(2)}, box top ${boxTop.toFixed(2)}, ascent ${inDevice.ascent.toFixed(2)}, baseline ${(piece.baseline * scale).toFixed(2)}` +
            ` | drawn ${drawn}, top ${ink ? ink[0] : '-'}, thickness ${ink ? ink[1] - ink[0] + 1 : '-'}` +
            ` | device px rule ${rows.device} | CSS px rule ${rows.css} | fits: ${fits}` +
            ` | device px rule rounded inside the view ${rows.inView}`,
        );
      }
    }
  });
  await browser.close();
  console.log(
    `${kind} at ${scale}x, lines that differ of ${count}: device px rule ${differ.device}, CSS px rule ${differ.css},` +
      ` device px rule rounded inside the view ${differ.inView}, calibration (thickness rounded up) ${differ.wrong}\n`,
  );
  return differ.wrong > 0;
}

for (const kind of ['line-through', 'underline'] as const) {
  for (const scale of scales) {
    if (await probe(kind, scale)) continue;
    console.log(`CALIBRATION FAILED: ${kind} at ${scale}x did not see the wrong rule`);
    process.exitCode = 1;
  }
}
