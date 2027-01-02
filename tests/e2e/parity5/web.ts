// The reference: a variant's dist/web in Playwright Chromium at exactly the viewport (CSS px),
// device scale and colour scheme the native host reported. Writes the element dump (same paths
// as the native dumps: element-child indices under #root) and a viewport PNG.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';
import { isMobile } from '../support/platform.ts';
import { LETTER_ROOM, PIXEL_TOLERANCES } from './compare.ts';
import { countLines } from './text-lines.ts';

export const CHROMIUM_ARGS = [
  '--force-color-profile=srgb', // the native captures are sRGB
  '--disable-lcd-text', // grayscale glyph AA, like the native renderers
  '--hide-scrollbars',
  '--disable-partial-raster', // REPAINT_ALL invalidates tiles after load; partial tile reuse races full raster on rounded-border AA
];

/**
 * The arguments for a reference at `scale` device px per CSS px. `deviceScaleFactor` emulation
 * alone (Emulation.setDeviceMetricsOverride in the headless shell) lays out and snaps paint in
 * CSS px and scales the result: a box at y 10.5 is drawn at 11 CSS px (33 device px) at 3x,
 * which no Chrome on a 3x screen does. With the same scale forced
 * (`--force-device-scale-factor`, the path of a real high-DPI screen: zoom-for-DSF, layout in
 * device px) boxes and text snap to whole device px (31.5 → 32), as in headed Chrome at 3x.
 * Measured with Chromium 159 (pixel snapping). The emulated scale is
 * kept as well: it fixes the viewport in CSS px exactly; equal to the forced one it changes
 * nothing else.
 */
export function chromiumArgs(scale) {
  return scale && scale !== 1 ? [...CHROMIUM_ARGS, `--force-device-scale-factor=${scale}`] : CHROMIUM_ARGS;
}

const NO_INK_CSS =
  '*, *::before, *::after { -webkit-text-fill-color: transparent !important; text-shadow: none !important; ' +
  'text-decoration-color: transparent !important; }';

/** Hides glyphs without changing layout or any other paint. */
export const NO_TEXT_CSS = `${NO_INK_CSS} ::placeholder { color: transparent !important; }`;

/** In the page: marks the boxes that blur their backdrop, and returns four style sheets for them. `off` sets each blur
 *  to 0px, which keeps the stacking, the layout and the other filters of the page. `white` and `black` give what each
 *  box blurs one colour and keep its shape: a letter that still shows comes past the blur, not through it. `still` stops their
 *  transitions, so that no capture shows a blur on its way. `reach`: how far the largest blur spreads, in CSS px (beyond
 *  twice its radius less than the pixel threshold is left). Null: no box blurs.
 *  The sheets win over every `!important` of the page: theirs is in the first layer, and one in a style attribute is
 *  taken away until `END_BLUR_SHEETS`. */
const BLUR_SHEETS = () => {
  const off = [],
    white = [],
    black = [],
    still = [];
  let reach = 0;
  for (const el of document.querySelectorAll('*'))
    for (const box of ['', '::before', '::after', '::backdrop']) {
      const filter = getComputedStyle(el, box).backdropFilter;
      const blurs = filter?.match(/blur\((?!0px\))[^)]*\)/g);
      if (!blurs) continue;
      if (!el.hasAttribute('data-parity5-blur')) el.setAttribute('data-parity5-blur', String(still.length));
      const at = `[data-parity5-blur="${el.getAttribute('data-parity5-blur')}"]${box}`;
      still.push(`${at} { transition: none !important; backdrop-filter: ${filter} !important; }`);
      const instead = (of: string) => `${at} { backdrop-filter: ${filter.replace(/blur\([^)]*\)/g, of)} !important; }`;
      off.push(instead('blur(0px)'));
      white.push(instead('$& contrast(0) brightness(2)'));
      black.push(instead('$& contrast(0) brightness(0)'));
      for (const blur of blurs) reach = Math.max(reach, 2 * parseFloat(blur.slice(5)));
      if (!box && (el as HTMLElement).style.getPropertyPriority('backdrop-filter')) {
        el.setAttribute('data-parity5-important', el.getAttribute('style'));
        (el as HTMLElement).style.setProperty('backdrop-filter', filter);
      }
    }
  if (!still.length) return null;
  const first = document.createElement('style');
  first.setAttribute('data-parity5-layer', '');
  first.textContent = '@layer parity5;';
  document.documentElement.prepend(first);
  const layer = (rules: string[]) => `@layer parity5 { ${rules.join('\n')} }`;
  return { off: layer(off), white: layer(white), black: layer(black), still: layer(still), reach };
};

/** In the page: takes away what BLUR_SHEETS and the turns of noteBlurredText left. */
const END_BLUR_SHEETS = () => {
  document.querySelector('[data-parity5-layer]').remove();
  for (const el of document.querySelectorAll('[data-parity5-important]'))
    el.setAttribute('style', el.getAttribute('data-parity5-important'));
  for (const name of ['data-parity5-blur', 'data-parity5-ink', 'data-parity5-important'])
    for (const el of document.querySelectorAll(`[${name}]`)) el.removeAttribute(name);
};

/**
 * Notes the pixels where a box visibly blurs the letters of a text (`blurred`: left, top and width of an area of the
 * capture, in device px, and one byte for each pixel in it, deflated). compare.ts textAA judges that text as any other, but
 * allows no anti-aliasing there: a small blur keeps the ink of a letter, its centre and its colours, so the allowance
 * would hide a missing one (#1720). Letters of the same text that no blur changes keep their allowance.
 *
 * The pixels say which text that is, not the DOM: it has no order of the top layer and no box for `::before`, and
 * hit testing finds nothing beside an open modal. `look` captures the page with a style sheet. A box blurs the letters
 * where switching the blur off changes the page by more than it changes the page without letters (`noText`). Letters on
 * the panel only cover a part of what changes behind them, so they never do that, whatever their font and colour. Texts
 * close to each other are measured one at a time (`mark` names the texts of a turn), so a text on the panel is not taken
 * for the one behind it. The pixels of its `letters` are noted instead: the box of a title is often as wide as the panel,
 * and its empty parts must not hide the text below. A text that is blurred in one part has both: its `letters` are those
 * that the blur does not reach, and those that also show sharp where it does (a box with an opacity or a mask shows the
 * page itself too): a host may place them as any other letters. A text that draws nothing (opacity 0) has `letters`
 * without a pixel.
 *
 * Limits: not seen are SVG text (it takes no text fill colour), the markers of a list, generated text where it leaves
 * its element to the left or above, a shadow that only generated text has, and a box in a shadow root. On the pixels
 * that a blur changes, a host has no allowance: letters there that stand a quarter of a pixel beside Chromium's can
 * fail. A blur that changes no pixel by more than the threshold (up to 0.75px over 18px letters at 1x) is as good as none.
 * Where the blur also changes what is behind the letters (a photo, a border), only a larger change of the letters is
 * seen. Where the letters on the panel lie right over the blurred ones, they keep their allowance, and the letters
 * below have it too. So do letters that also show sharp through the box: a missing blur there can pass.
 * In a box that blurs, or in an element with an opacity, a mask or a filter, the letters often also show sharp. There
 * a missing or a wrong blur can pass, as before.
 */
async function noteBlurredText(m, { off, white, black, still, reach }, screen: PNG, noText: PNG, look, mark) {
  const { scale, scroll } = m;
  const { width, height } = screen;
  const areaOf = (n) => n.lettersRect ?? n.rect;
  const pad = Math.ceil(scale); // as far around a text as its allowance reaches (compare.ts textAA)
  /** The pixels near the text that `differs` names: left, top and width of the area and one byte for each pixel in it. */
  const pixels = (n, differs: (i: number) => boolean): [number, number, number, Uint8Array] => {
    const rect = areaOf(n);
    const [x, y] = [0, 1].map((k) => rect[k] - scroll[k]);
    const x0 = Math.max(0, Math.floor(x * scale) - pad),
      y0 = Math.max(0, Math.floor(y * scale) - pad),
      x1 = Math.min(width, Math.ceil((x + rect[2]) * scale) + pad),
      y1 = Math.min(height, Math.ceil((y + rect[3]) * scale) + pad);
    const found: number[] = [];
    for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) found.push(+differs((py * width + px) * 4));
    return [x0, y0, x1 - x0, Uint8Array.from(found)];
  };
  const some = ([, , , bytes]) => bytes.includes(1);
  const packed = ([left, top, width, bytes]) => [left, top, width, deflateSync(bytes).toString('base64')];
  const sharp: PNG = await look(still + off);
  const anyChannel = (i) => [0, 1, 2].some((c) => sharp.data[i + c] !== screen.data[i + c]);
  let texts = m.nodes.filter((n) => (n.text || n.ownText || n.otherLetters) && some(pixels(n, anyChannel)));
  if (!texts.length) return;

  const sharpNoText: PNG = await look(still + off + NO_TEXT_CSS);
  // Less than the threshold is no difference for comparePixels either.
  const blurs = (on: PNG, off: PNG) => (i) =>
    [i, i + 1, i + 2].some((c) => {
      const behind = Math.abs(noText.data[c] - sharpNoText.data[c]);
      return Math.abs(on.data[c] - off.data[c]) > behind + PIXEL_TOLERANCES.channelThreshold;
    });
  // All letters at once: a text that shows nothing here needs no turn.
  texts = texts.filter((n) => some(pixels(n, blurs(screen, sharp))));
  const near = (a, b) => [0, 1].every((k) => a[k] - reach < b[k] + b[k + 2] && b[k] - reach < a[k] + a[k + 2]);
  const turns = [];
  for (const n of texts) {
    const turn = turns.find((t) => t.every((o) => !near(areaOf(o), areaOf(n))));
    if (turn) turn.push(n);
    else turns.push([n]);
  }
  const flats: [string, PNG][] = [];
  for (const flat of turns.length ? [white, black] : []) flats.push([flat, await look(still + flat + NO_TEXT_CSS)]);
  for (const [t, turn] of turns.entries()) {
    for (const [k, n] of turn.entries()) await mark(n, `${t} ${t}-${k}`);
    const draw = (name: string, property: string, value: string) => {
      const at = ['', '::before', '::after'].map((box) => `[data-parity5-ink~="${name}"]${box}`).join();
      return `${at} { ${property}: ${value} !important; }`;
    };
    // Written out for each text: NO_INK_CSS takes from its parent what the text would inherit.
    const own = turn.flatMap((n, k) => [
      ...(n.textFill ? [draw(`${t}-${k}`, '-webkit-text-fill-color', n.textFill)] : []),
      ...(n.textShadow ? [draw(`${t}-${k}`, 'text-shadow', n.textShadow)] : []),
    ]);
    // Without the rule for placeholders: a field that gets its ink back shows its placeholder too.
    const letters = [still, NO_INK_CSS, draw(String(t), '-webkit-text-fill-color', 'currentcolor'), ...own].join(' ');
    const on: PNG = await look(letters);
    const unblurred = await look(letters + off);
    const past: [PNG, PNG][] = [];
    for (const [flat, noLetters] of flats) past.push([await look(letters + flat), noLetters]);
    const drawn = (i) => [i, i + 1, i + 2].some((c) => on.data[c] !== noText.data[c]);
    // The letters of a blurred text that its blur does not reach, so far from it that their room does not either.
    const changed = blurs(on, unblurred);
    const room = Math.ceil(LETTER_ROOM * scale);
    const clear = (i) => {
      if (!drawn(i)) return false;
      const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
      for (let py = Math.max(0, y - room); py <= Math.min(height - 1, y + room); py++)
        for (let px = Math.max(0, x - room); px <= Math.min(width - 1, x + room); px++)
          if (changed((py * width + px) * 4)) return false;
      return true;
    };
    // By more than the threshold. What shows less cannot fail by standing beside its place, and a box that is almost
    // opaque would lose the check for nothing. What shows more can fail when it has no allowance.
    // In a box that blurs, a second one has only letters behind it, and the first one takes the same colour: a letter of
    // that colour is lost there. On white or on black it differs by as much as on any other colour.
    const shows = (i) =>
      past.some(([seen, noLetters]) =>
        [i, i + 1, i + 2].some((c) => Math.abs(seen.data[c] - noLetters.data[c]) > PIXEL_TOLERANCES.channelThreshold),
      );
    // A box lies over the letter here. In the middle of a thick one its blur may change nothing, but its colour does. A
    // small one may be blurred away to nothing, which takes no colour, but then the blur changes it.
    const covered = (i) => changed(i) || [i, i + 1, i + 2].some((c) => past[0][0].data[c] !== past[1][0].data[c]);
    const sharpToo = (i) => clear(i) || (covered(i) && shows(i));
    for (const n of turn) {
      const blurred = pixels(n, changed);
      if (some(blurred)) n.blurred = packed(blurred);
      n.letters = packed(pixels(n, some(blurred) ? sharpToo : drawn));
    }
  }
}

/** In the page: every element under #root (skipping elements that never render a box), its
 *  document-space rect, a CSS selector, and the paint-relevant computed values. */
export const MEASURE = () => {
  const root = document.getElementById('root');
  // Document x from the left end of what the root scrolls over, as the native hosts have it: a
  // right-to-left document wider than the viewport overflows on the left, where Chromium's
  // document x (and scrollX) is negative; the hosts scroll from 0 there (the core moves the page
  // right by that overflow and starts scrolled by it).
  const de0 = document.documentElement;
  const left = getComputedStyle(de0).direction === 'rtl' ? Math.max(0, de0.scrollWidth - de0.clientWidth) : 0;
  // An app embedded in a larger window (`rootInWindow`): page coordinates start at the root's corner.
  const embedded = (globalThis as any).__parity5Root as { x: number; y: number; width: number; height: number };
  const shownBox = embedded ?? { x: 0, y: 0, width: innerWidth, height: innerHeight };
  const sx = window.scrollX + left - shownBox.x,
    sy = window.scrollY - shownBox.y;
  const SKIP = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE']);
  // Skip web-only hidden form-submission inputs (`<input type="checkbox|radio"
  // aria-hidden="true" tabindex="-1">` at opacity:0, pointer-events:none); native omits them
  // because native targets have no HTML form submission.
  const isRadixBubbleInput = (el) => {
    if (el.tagName !== 'INPUT') return false;
    if (el.type !== 'checkbox' && el.type !== 'radio') return false;
    if (el.getAttribute('aria-hidden') !== 'true' || el.getAttribute('tabindex') !== '-1') return false;
    const st = getComputedStyle(el);
    return st.opacity === '0' && st.pointerEvents === 'none';
  };
  const h = (v) =>
    Math.round(Math.max(0, Math.min(255, v)))
      .toString(16)
      .padStart(2, '0');
  // Chromium computes a colour in the space it was written in (Tailwind v4 writes lab() and
  // oklch()). A 2D canvas paints the opaque colour into sRGB, as the page does; the alpha is the
  // one in the text.
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const painted = new Map();
  const srgb = (c) => {
    if (!painted.has(c)) {
      const alpha = /\/\s*([\d.]+%?)\s*\)$/.exec(c)?.[1] ?? '1';
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = c.replace(/\s*\/\s*[\d.]+%?\s*\)$/, ')');
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
      painted.set(
        c,
        '#' + h(r) + h(g) + h(b) + h((alpha.endsWith('%') ? parseFloat(alpha) / 100 : parseFloat(alpha)) * 255),
      );
    }
    return painted.get(c);
  };
  const hex = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return /^(?:lab|lch|oklab|oklch|color)\(/.test(c) ? srgb(c) : c;
    const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean);
    return '#' + h(+r) + h(+g) + h(+b) + h(+a * 255);
  };
  // The text of a paragraph as vertical bands, one per fragment. `countLines` (text-lines.ts)
  // turns them into lines, so the page holds no line rule of its own.
  const REPLACED = /^(IMG|SVG|VIDEO|CANVAS|IFRAME|INPUT|TEXTAREA|SELECT|OBJECT|EMBED)$/i;
  const rectsOf = (node) => {
    const r = document.createRange();
    r.selectNodeContents(node);
    return [...r.getClientRects()];
  };
  const inFlow = (st) => st.display !== 'none' && !/^(absolute|fixed)$/.test(st.position) && st.float === 'none';
  /** `nodes`: child nodes of one inline formatting context. A line without glyphs (a blank line) has
   *  a zero-width break. An inline-block or an image is on its line as a whole. */
  const bandsOf = (nodes) => {
    const bands = [];
    const add = (q, blank = false) => {
      if (q.height > 0 && (blank || q.width > 0)) bands.push([q.top, q.bottom]);
    };
    for (const k of nodes) {
      if (k.nodeType === 3) {
        const preserved = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(getComputedStyle(k.parentElement).whiteSpace);
        for (const q of rectsOf(k)) add(q, preserved);
      } else if (k.nodeType === 1) {
        const st = getComputedStyle(k);
        if (!inFlow(st)) continue;
        if (k.tagName === 'BR') for (const q of k.getClientRects()) add(q, true);
        else if (st.display === 'contents' || (st.display === 'inline' && !REPLACED.test(k.tagName)))
          bands.push(...bandsOf(k.childNodes));
        else if (/^inline/.test(st.display)) add(k.getBoundingClientRect());
      }
    }
    return bands;
  };
  const blockOf = (el) => {
    let block = el;
    while (block.parentElement && getComputedStyle(block).display === 'inline') block = block.parentElement;
    return block;
  };
  /** Whether `el` is in an inline-block on a line that a -webkit-line-clamp around it takes away. */
  const clampedAway = (el) => {
    let block = blockOf(el);
    while (block.parentElement && /^inline-/.test(getComputedStyle(block).display)) {
      const around = blockOf(block.parentElement);
      const { top, bottom } = block.getBoundingClientRect();
      const clamps = getComputedStyle(around).webkitLineClamp !== 'none';
      if (clamps && (top + bottom) / 2 >= around.getBoundingClientRect().bottom) return true;
      block = around;
    }
    return false;
  };
  /** The bands of the lines a clipping block (a -webkit-line-clamp, .sr-only) leaves visible. */
  const drawn = (el, nodes) => {
    const block = blockOf(el);
    const { bottom } = block.getBoundingClientRect();
    const clips = getComputedStyle(block).overflowY !== 'visible';
    return bandsOf(nodes).filter(([t, b]) => !(clips && (t + b) / 2 >= bottom));
  };
  /** Text beside flex or grid items or beside blocks is not in a paragraph of `el`: each run is an
   *  anonymous box with lines of its own (native: the `#k` children). */
  const anonymousRuns = (el, st) => {
    const split = (k) => {
      const ks = getComputedStyle(k);
      return inFlow(ks) && !/^(inline|contents)/.test(ks.display);
    };
    if (!/flex|grid/.test(st.display) && ![...el.children].some(split)) return null;
    const runs = [];
    let run = [];
    const end = () => {
      if (run.some((k) => k.textContent.trim())) runs.push(run);
      run = [];
    };
    for (const k of el.childNodes) {
      if (k.nodeType === 3) run.push(k);
      else if (k.nodeType === 1) end();
    }
    end();
    return runs;
  };
  // What a text field shows. Its text is in no DOM range, so a textarea is laid out again in a box
  // of the same width with the same text style, outside the page's stylesheets.
  const FIELD_TYPES = /^(text|search|email|password|tel|url|number)$/;
  const TEXT_STYLE = [
    ...['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-kerning'],
    ...['font-feature-settings', 'font-variation-settings', 'font-optical-sizing', 'font-synthesis', 'line-height'],
    ...['letter-spacing', 'word-spacing', 'text-transform', 'text-indent', 'text-rendering', 'text-align'],
    ...['white-space', 'word-break', 'overflow-wrap', 'line-break', 'hyphens', 'tab-size', 'direction', 'unicode-bidi'],
  ];
  const fieldOf = (el) => {
    const multiline = el.tagName === 'TEXTAREA';
    if (!multiline && !(el.tagName === 'INPUT' && FIELD_TYPES.test(el.type))) return null;
    const text = el.value || el.placeholder || '';
    const shows = el.value ? 'value' : text ? 'placeholder' : 'none';
    if (!text || !multiline) return { shows, text, bands: text ? [[0, 1]] : null };
    const st = getComputedStyle(el, shows === 'placeholder' ? '::placeholder' : undefined);
    const own = getComputedStyle(el);
    const host = document.createElement('div');
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; visibility: hidden;';
    const box = document.createElement('div');
    for (const p of TEXT_STYLE) box.style.setProperty(p, st.getPropertyValue(p));
    // clientWidth leaves out a scrollbar that takes room, as the field's own lines do.
    box.style.width = el.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight) + 'px';
    // A field shows the empty line after a final line break; a box needs something on it.
    box.textContent = /\n$/.test(text) ? text + '\u200b' : text;
    host.attachShadow({ mode: 'open' }).append(box);
    document.documentElement.append(host);
    try {
      return {
        shows,
        text,
        bands: rectsOf(box)
          .filter((q) => q.height > 0)
          .map((q) => [q.top, q.bottom]),
      };
    } finally {
      host.remove();
    }
  };
  // What a box draws, for the text anti-aliasing allowance under it (layer-paint.ts): `[]` only
  // when it paints nothing. Any alpha above 0 is paint, however faint.
  const COLOUR = /(?:rgba?|lab|lch|oklab|oklch|color)\([^)]*\)/g;
  const visible = (c) => c !== 'transparent' && !/[,/]\s*0%?\s*\)$/.test(c.replace(/^rgb\([^/]*\)$/, 'opaque'));
  const drawnLine = (width, style, color) => parseFloat(width) > 0 && !/^(none|hidden)$/.test(style) && visible(color);
  /** The width and offset of the outline. `auto` (the focus ring) is computed as 1px and drawn 3 CSS px wide:
   *  focus-ring-probe.ts, a 32 px box in Chromium 159.0.8154.6, the `edge` lines at 1x (1 white, 2 blue px). */
  const outlineOf = (cs) => {
    if (!drawnLine(cs.outlineWidth, cs.outlineStyle, cs.outlineColor)) return null;
    const width = parseFloat(cs.outlineWidth);
    return [cs.outlineStyle === 'auto' ? Math.max(3, width) : width, parseFloat(cs.outlineOffset)];
  };
  const paintsOf = (el) => {
    const cs = getComputedStyle(el);
    const kinds = [];
    if (/^(IMG|SVG|CANVAS|VIDEO)$/i.test(el.tagName)) kinds.push('content');
    if (visible(cs.backgroundColor)) kinds.push('background');
    if (cs.backgroundImage !== 'none') kinds.push('image');
    if (
      cs.borderImageSource !== 'none' ||
      ['Top', 'Right', 'Bottom', 'Left'].some((s) =>
        drawnLine(cs[`border${s}Width`], cs[`border${s}Style`], cs[`border${s}Color`]),
      )
    )
      kinds.push('border');
    if (outlineOf(cs)) kinds.push('outline');
    if (!cs.boxShadow || (cs.boxShadow.match(COLOUR) ?? []).some(visible)) kinds.push('box-shadow');
    if (cs.filter !== 'none') kinds.push('filter');
    if (cs.backdropFilter !== 'none') kinds.push('backdrop-filter');
    return kinds;
  };
  // The rest of what a box can draw: controls, glyphs, and what no element of the dump stands for.
  const allPaintsOf = (el) => {
    const cs = getComputedStyle(el);
    const kinds = paintsOf(el);
    if (/^(IFRAME|OBJECT|EMBED|INPUT|TEXTAREA|SELECT|PROGRESS|METER)$/i.test(el.tagName)) kinds.push('content');
    if ([...el.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()))
      kinds.push(cs.textShadow === 'none' ? 'text' : 'text-shadow');
    const generated = ['::before', '::after'].some((which) => {
      const ps = getComputedStyle(el, which);
      return ps.display !== 'none' && !/^(none|normal)$/.test(ps.content);
    });
    if (generated) kinds.push('pseudo-element');
    if (cs.display === 'list-item' && !(cs.listStyleType === 'none' && cs.listStyleImage === 'none'))
      kinds.push('marker');
    if (el.matches(':popover-open, dialog:modal')) {
      const bs = getComputedStyle(el, '::backdrop');
      if (visible(bs.backgroundColor) || bs.backgroundImage !== 'none' || bs.backdropFilter !== 'none')
        kinds.push('backdrop');
    }
    return kinds;
  };
  const out = [];
  // The dump path of every element, for the `layers` found before the walk reaches them.
  const pathOf = new Map();
  const layered = [];
  // Translucent boxes the top layer puts over an element: the ::backdrop of every open popover
  // (or modal dialog) above the element's own layer. Its glyphs are the text colour with those
  // composited over it; compare.ts judges them with that colour (`overlays`). The DOM has no
  // top layer order: document order of the open ones stands for it.
  const layers = [...document.querySelectorAll(':popover-open, dialog:modal')];
  const backdrops = layers.map((l) => hex(getComputedStyle(l, '::backdrop').backgroundColor));
  const overlaysOf = (el) => {
    let own = -1;
    for (let e = el; e && own < 0; e = e.parentElement) own = layers.indexOf(e);
    return backdrops.filter((b, k) => k > own && b.length === 9 && b.slice(7) !== '00');
  };
  // Under a CSS transform (its own or an ancestor's): Chromium paints the box where the
  // transform puts it, not snapped to device px (compare.ts compares these unsnapped).
  const active = (value) => !!value && value !== 'none';
  const transformed = (el) => {
    for (let e = el; e && e !== root; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (active(cs.transform) || active(cs.translate) || active(cs.rotate) || active(cs.scale)) return true;
    }
    return false;
  };
  // The colour of a layer whose own box does nothing but dim `under` (layer-paint.ts `dims`), else null: one
  // plain translucent colour on a box with square corners, which nothing up to the parent they share fades,
  // filters, blends, clips or moves. (A parent that holds the point is the layer itself, and paints more.)
  const dimmingOf = (layer, under) => {
    const cs = getComputedStyle(layer),
      color = hex(cs.backgroundColor);
    const square = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].every(
      (corner) => !(parseFloat(cs[`border${corner}Radius`]) > 0),
    );
    if (allPaintsOf(layer).join() !== 'background' || !/^#.{6}(?!00|ff)..$/.test(color) || !square) return null;
    if (transformed(layer)) return null;
    for (let e = layer; e && !e.contains(under); e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.opacity !== '1' || s.mixBlendMode !== 'normal' || [s.filter, s.clipPath, s.maskImage].some(active))
        return null;
    }
    return color;
  };
  // The child that dims `under` for a layer that draws nothing itself (React Native's Modal): of the layer's
  // size, and with nothing that the layer draws beneath it. Elements the hit test does not find are a no.
  const dimmingChildOf = (layer, under) => {
    const at = layer.getBoundingClientRect();
    const sides = ['left', 'top', 'right', 'bottom'];
    if (allPaintsOf(layer).length || parseFloat(getComputedStyle(layer).borderRadius) > 0) return null;
    const child = [...layer.children].find((k) => {
      const r = k.getBoundingClientRect();
      return dimmingOf(k, under) && sides.every((s) => Math.abs(r[s] - at[s]) <= 0.5);
    });
    if (!child) return null;
    const over = [...layer.querySelectorAll('*')].every((el) => {
      if (el === child || !allPaintsOf(el).length) return true;
      const r = el.getBoundingClientRect();
      const hits = document.elementsFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return hits.includes(el) && hits.indexOf(el) < hits.indexOf(child);
    });
    return over ? child : null;
  };
  // `clip`: the part of the document the element's overflow ancestors leave visible (their
  // padding boxes intersected), when it cuts the element: a row scrolled out of a list is laid
  // out but not drawn, so compare.ts does not judge pixels by it.
  const cut = (a, b) => {
    const x = Math.max(a[0], b[0]),
      y = Math.max(a[1], b[1]);
    return [
      x,
      y,
      Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x),
      Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y),
    ];
  };
  /** What places the element in its parent and its children in it (alignment.ts). */
  const layoutOf = (el, cs) => {
    const styles = el.computedStyleMap?.();
    const autoMargins = ['left', 'top', 'right', 'bottom'].filter(
      (side) => String(styles?.get('margin-' + side)) === 'auto',
    );
    const looseItems =
      [...el.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()) ||
      ['::before', '::after'].some((which) => {
        const ps = getComputedStyle(el, which);
        const none = ps.display === 'none' || /^(none|normal)$/.test(ps.content);
        return !none && !/^(absolute|fixed)$/.test(ps.position);
      });
    return {
      display: cs.display,
      position: cs.position,
      float: cs.float,
      direction: cs.direction,
      flexDirection: cs.flexDirection,
      flexWrap: cs.flexWrap,
      justifyContent: cs.justifyContent,
      alignItems: cs.alignItems,
      alignSelf: cs.alignSelf,
      ...(autoMargins.length ? { autoMargins } : {}),
      ...(looseItems ? { looseItems } : {}),
    };
  };
  function walkChildren(children, parentEl, path, sel, clip, startIndex = 0, inheritedTransform = false) {
    let i = startIndex;
    for (const c of children) {
      if (SKIP.has(c.tagName.toUpperCase()) || isRadixBubbleInput(c)) continue;
      // Content Chromium does not render but still lays out (the body of a closed <details> is
      // content-visibility: hidden) has no view on native: report no box for it.
      const shown = c.checkVisibility();
      const r = shown ? c.getBoundingClientRect() : { left: -sx, top: -sy, width: 0, height: 0 };
      const p = path ? path + '/' + i : String(i);
      i++;
      pathOf.set(c, p);
      const tag = c.tagName.toLowerCase();
      const nth = [...parentEl.children].indexOf(c) + 1;
      // Scoped-style hash classes (tsrx-<hash>) are left out: they change with the source.
      const names =
        typeof c.className === 'string'
          ? c.className
              .trim()
              .split(/\s+/)
              .filter((k) => k && !/^tsrx-/.test(k))
          : [];
      const cls = names.length ? '.' + names.join('.') : '';
      const s =
        (sel ? sel + ' > ' : parentEl === root ? '#root > ' : 'body > ') +
        tag +
        (c.id ? '#' + c.id : '') +
        cls +
        `:nth-child(${nth})`;
      const cs = getComputedStyle(c);
      // An element in the top layer (an open popover, a modal dialog) or fixed to the viewport
      // (no transformed ancestor making a containing block) is not clipped by the overflow
      // boxes it sits in: the clip starts over for it and its subtree.
      const escapes = c.matches(':popover-open, :modal') || (cs.position === 'fixed' && !transformed(parentEl));
      const cclip = escapes ? null : clip;
      const text = c.children.length ? '' : (c.textContent ?? '').trim();
      const n: Record<string, any> = {
        path: p,
        tag,
        ...(tag === 'input' ? { inputType: c.type } : {}),
        sel: s,
        rect: [r.left + sx, r.top + sy, r.width, r.height],
        text,
        color: hex(cs.color),
        background: hex(cs.backgroundColor),
        paints: allPaintsOf(c),
        fontSize: parseFloat(cs.fontSize),
        fontWeight: Number(cs.fontWeight),
        lineHeight: cs.lineHeight,
        display: cs.display,
        layout: layoutOf(c, cs),
        smoothing: cs.getPropertyValue('-webkit-font-smoothing') || 'auto',
      };
      // Not for `transparent`: the letters are then the background that a `background-clip: text` leaves.
      const textFill = cs.getPropertyValue('-webkit-text-fill-color');
      if (textFill !== cs.color && !hex(textFill).endsWith('00')) n.textFill = textFill;
      const outline = outlineOf(cs);
      if (outline) n.outline = outline;
      const field = fieldOf(c);
      if (field) {
        n.field = { shows: field.shows, text: field.text };
        // The placeholder's own color, with its opacity in the alpha: `color` above is the value's.
        if (field.shows === 'placeholder') {
          const ps = getComputedStyle(c, '::placeholder');
          const solid = hex(ps.color);
          n.field.color = solid.slice(0, 7) + h(parseInt(solid.slice(7), 16) * Number(ps.opacity));
        }
        n.bands = field.bands;
      } else if (text) n.bands = drawn(c, c.childNodes);
      else n.bands = null;
      // Glyphs in colours other than the element's: generated text (`::before` / `::after` with a
      // `color` of its own) and text shadows. compare.ts judges each glyph pixel by the colour
      // that explains Chromium's pixel there.
      const pseudo = [];
      // Letters that no text of the page has: what a field or a select shows, generated text.
      if (/^(input|textarea|select)$/.test(tag)) n.otherLetters = true;
      for (const which of ['::before', '::after']) {
        const ps = getComputedStyle(c, which);
        if (ps.display === 'none' || !ps.content || /^(none|normal|""|'')$/.test(ps.content)) continue;
        n.otherLetters = true;
        if (hex(ps.color) !== n.color) pseudo.push(hex(ps.color));
      }
      if (pseudo.length) n.pseudoColors = pseudo;
      const shadows =
        cs.textShadow === 'none' ? [] : [...cs.textShadow.matchAll(/rgba?\([^)]+\)/g)].map((m) => hex(m[0]));
      if (shadows.length) n.textShadowColors = shadows;
      if (cs.textShadow !== 'none') n.textShadow = cs.textShadow;
      const overlays = layers.length ? overlaysOf(c) : [];
      if (cclip) {
        const v = cut(n.rect, cclip);
        if (v.some((q, k) => Math.abs(q - n.rect[k]) > 0.01)) n.clip = cclip;
      }
      n.clipRect = cclip;
      if (shown && !c.checkVisibility({ opacityProperty: true, visibilityProperty: true })) n.unseen = true;
      const matrix = new DOMMatrixReadOnly(active(cs.transform) ? cs.transform : undefined);
      n.transform = matrix.is2D
        ? [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]
        : Array.from(matrix.toFloat64Array());
      // Individual properties are absent from cs.transform. Native omits identities, while
      // even an explicit identity affects CSS paint snapping and fixed containing blocks.
      const individual =
        (active(cs.translate) && !/^0(px|%)( 0(px|%))*$/.test(cs.translate)) ||
        (active(cs.rotate) && !/(^| )0deg$/.test(cs.rotate)) ||
        (active(cs.scale) && cs.scale !== '1');
      n.hasTransform = !matrix.isIdentity || individual || (!escapes && inheritedTransform);
      if (transformed(c)) n.transformed = true;
      // Chromium draws an image here (compare.ts image allowance): a <video> showing its poster
      // is one too (the core draws it through the <img> content image path, bake_document::media).
      if (tag === 'img' || (tag === 'video' && c.poster && c.readyState < 2) || /url\(/.test(cs.backgroundImage))
        n.image = true;
      // Text directly in an element that also has element children (`<p>a <b>b</b></p>`): its
      // glyphs are judged with the element's colour (compare.ts textAA).
      if (!text && c.children.length) {
        const own = [...c.childNodes]
          .filter((k) => k.nodeType === 3)
          .map((k) => k.textContent)
          .join('')
          .trim();
        if (own) {
          n.ownText = own;
          const runs = anonymousRuns(c, cs);
          if (runs) n.anonymousBands = runs.map((run) => drawn(c, run));
          else n.bands = drawn(c, c.childNodes);
        }
      }
      // Where the letters and their shadows stand when they leave the box of the element (`height: 0`).
      const around = [...c.childNodes].filter((k) => k.nodeType === 3 && k.textContent.trim()).flatMap(rectsOf);
      if (n.otherLetters)
        around.push({
          left: r.left,
          top: r.top,
          right: r.left + c.scrollWidth,
          bottom: r.top + c.scrollHeight,
        } as DOMRect);
      if (n.textShadow)
        for (const q of [r, ...around])
          for (const [, x, y, blur] of cs.textShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/g))
            around.push({
              left: q.left + +x - +blur,
              top: q.top + +y - +blur,
              right: q.right + +x + +blur,
              bottom: q.bottom + +y + +blur,
            } as DOMRect);
      const [l, t] = [Math.min(r.left, ...around.map((q) => q.left)), Math.min(r.top, ...around.map((q) => q.top))];
      const lettersRect = [
        ...[l + sx, t + sy],
        ...[
          Math.max(r.right, ...around.map((q) => q.right)) - l,
          Math.max(r.bottom, ...around.map((q) => q.bottom)) - t,
        ],
      ];
      if (lettersRect.some((v, k) => Math.abs(v - n.rect[k]) > 0.01)) n.lettersRect = lettersRect;
      // A clamp can leave an inline box on no line at all: it has text and no line count.
      if (shown && n.bands && ((cs.display === 'inline' && !n.bands.length) || clampedAway(c))) n.noLine = true;
      // `layers`: boxes over this text node's visible part (a fixed footer over a row
      // that scrolled under it). Sampled with hit testing on a grid over the node's box in the
      // viewport: where the topmost element is not this node, one of its ancestors or one of its
      // descendants, the outermost box of that element that does not contain the node covers it.
      // compare.ts gives the pixels the layer paints to it, not to this node (layer-paint.ts).
      if (n.text || n.ownText) {
        const vx0 = Math.max(r.left, shownBox.x),
          vy0 = Math.max(r.top, shownBox.y),
          vx1 = Math.min(r.right, shownBox.x + shownBox.width),
          vy1 = Math.min(r.bottom, shownBox.y + shownBox.height);
        const seen = new Map();
        const scrimSeen = new Set();
        if (vx1 - vx0 > 1 && vy1 - vy0 > 1) {
          // A text element inside a `pointer-events: none` HUD layer (e.g. WebGPU `.glass`
          // overlay over `<canvas>`) is still visibly painted on top of elements behind it.
          // Temporarily allow pointer hits on `c` while sampling `elementFromPoint` so layers
          // painted *behind* `c` are never mistaken for ones painted *above* it.
          const liftSelfPE = cs.pointerEvents === 'none';
          const prevSelfPE = liftSelfPE ? c.style.getPropertyValue('pointer-events') : '';
          const prevSelfPEPriority = liftSelfPE ? c.style.getPropertyPriority('pointer-events') : '';
          if (liftSelfPE) c.style.setProperty('pointer-events', 'auto', 'important');
          try {
            const C = 8,
              R = 6;
            for (let iy = 0; iy < R; iy++)
              for (let ix = 0; ix < C; ix++) {
                const px = vx0 + ((vx1 - vx0) * (ix + 0.5)) / C,
                  py = vy0 + ((vy1 - vy0) * (iy + 0.5)) / R;
                const e = document.elementFromPoint(px, py);
                if (!e || e === c || c.contains(e) || e.contains(c)) continue;
                let top = e,
                  paints = false;
                const paintsHere = (x) => paintsOf(x).length > 0;
                paints = paintsHere(top);
                // Up to the outermost box that does not contain the node and whose own box holds the
                // point: a dropdown hanging out of its header covers the text with the dropdown's box,
                // not the header's (which does not reach the text).
                const holds = (x) => {
                  const q = x.getBoundingClientRect();
                  return px >= q.left && px < q.right && py >= q.top && py < q.bottom;
                };
                while (top.parentElement && !top.parentElement.contains(c) && holds(top.parentElement)) {
                  top = top.parentElement;
                  paints = paints || paintsHere(top);
                }
                // A box that hit testing finds but that paints nothing (a transparent overlay) hides
                // nothing here; it is recorded for what the native side may paint there.
                if (!paints) {
                  if (!seen.has(top)) seen.set(top, false);
                  continue;
                }
                // A solid-color translucent backdrop/scrim element (e.g. Radix Dialog overlay or RN
                // Modal backdrop) dims the text underneath rather than occluding it with opaque paint:
                // treat it as a translucent overlay (like ::backdrop) so textAA composites the scrim
                // color over the text instead of revoking text AA ownership.
                const ecs = getComputedStyle(e);
                const eBg = hex(ecs.backgroundColor);
                // Only over the whole visible text: beside a scrim's edge the glyphs are not dimmed.
                const over = e.getBoundingClientRect();
                const covers = over.left <= vx0 && over.top <= vy0 && over.right >= vx1 && over.bottom >= vy1;
                const isTranslucentScrim =
                  e === top &&
                  covers &&
                  !/^(IMG|SVG|CANVAS|VIDEO)$/i.test(e.tagName) &&
                  !/url\(|gradient\(/.test(ecs.backgroundImage) &&
                  eBg.length === 9 &&
                  eBg.slice(7) !== '00' &&
                  eBg.slice(7) !== 'ff' &&
                  !(e.children.length === 0 && (e.textContent ?? '').trim());
                if (isTranslucentScrim) {
                  if (!scrimSeen.has(e)) {
                    scrimSeen.add(e);
                    overlays.push(eBg);
                  }
                  continue;
                }
                if (e !== top && covers && !scrimSeen.has(e) && dimmingChildOf(top, c) === e) {
                  scrimSeen.add(e);
                  overlays.push(eBg);
                }
                seen.set(top, true);
              }
          } finally {
            if (liftSelfPE) {
              if (prevSelfPE) c.style.setProperty('pointer-events', prevSelfPE, prevSelfPEPriority);
              else c.style.removeProperty('pointer-events');
            }
          }
        }
        if (seen.size) layered.push([n, seen, c]);
      }
      if (overlays.length) n.overlays = overlays;
      out.push(n);
      let inner = cclip;
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const pad = [r.left + sx + c.clientLeft, r.top + sy + c.clientTop, c.clientWidth, c.clientHeight];
        inner = cclip ? cut(pad, cclip) : pad;
      }
      walkChildren(c.children, c, p, s, inner, 0, n.hasTransform);
    }
    return i;
  }
  // Modal overlays (e.g. Radix DismissableLayer on DropdownMenu/Select/Dialog) set
  // `document.body.style.pointerEvents = 'none'` so background layers cannot receive clicks.
  // That does not make opaque layers transparent, so temporarily lift body's inline
  // `pointer-events: none` while sampling `document.elementFromPoint` for `layers`
  // (restored immediately in `finally`), so full-screen opaque sections still occlude
  // background text behind them.
  const bodyPE = document.body.style.getPropertyValue('pointer-events');
  const bodyPEPriority = document.body.style.getPropertyPriority('pointer-events');
  if (bodyPE === 'none') document.body.style.removeProperty('pointer-events');
  // A scrim that lets taps through (`pointer-events: none`, a Modal with passThrough) still dims
  // the text under it, but hit testing never finds it: let it be hit while the layers are sampled.
  const passThrough = [...document.body.querySelectorAll<HTMLElement>('*')]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return cs.pointerEvents === 'none' && /^#.{6}(?!00|ff)..$/.test(hex(cs.backgroundColor));
    })
    .map((el) => ({
      el,
      value: el.style.getPropertyValue('pointer-events'),
      priority: el.style.getPropertyPriority('pointer-events'),
    }));
  for (const { el } of passThrough) el.style.setProperty('pointer-events', 'auto', 'important');
  try {
    const rootCount = walkChildren(root.children, root, '', '', null, 0);
    // React/Radix portals append to `document.body` outside `#root`, while native renders portals
    // after `#root`'s children in the same tree. Walk body portal siblings (skipping web-only
    // 0x0 Radix focus-guard sentinels) right after `#root` so portal structure, rects, fonts, and
    // text AA are compared 1:1.
    const bodyPortals = [...document.body.children].filter(
      (c) => c !== root && !SKIP.has(c.tagName.toUpperCase()) && !c.hasAttribute('data-radix-focus-guard'),
    );
    walkChildren(bodyPortals, document.body, '', '', null, rootCount);
    for (const [n, seen, c] of layered)
      n.layers = [...seen].map(([top, paints]) => {
        const q = top.getBoundingClientRect();
        const child = paints ? dimmingChildOf(top, c) : null;
        const dims = paints && dimmingOf(child ?? top, c);
        return {
          path: pathOf.get(top) ?? null,
          rect: [q.left + sx, q.top + sy, q.width, q.height],
          paints,
          ...(dims ? { dims } : {}),
          ...(child ? { dimsPath: pathOf.get(child) } : {}),
        };
      });
  } finally {
    for (const { el, value, priority } of passThrough) {
      if (value) el.style.setProperty('pointer-events', value, priority);
      else el.style.removeProperty('pointer-events');
    }
    if (bodyPE === 'none') document.body.style.setProperty('pointer-events', bodyPE, bodyPEPriority);
  }
  // Inside a window, `vh` measures the window, where the host measures the root: which elements use it.
  const viewportUnits = [];
  if (embedded) {
    const unit = /\d(?:[dsl]?v(?:h|b|min|max))\b/;
    const selectors = [];
    const collect = (rules) => {
      for (const rule of rules) {
        if (rule.style && unit.test(rule.style.cssText)) selectors.push(rule.selectorText);
        if (rule.cssRules?.length) collect(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) collect(sheet.cssRules);
    for (const [el, path] of pathOf)
      if (unit.test(el.getAttribute('style') ?? '') || selectors.some((s) => s && el.matches(s)))
        viewportUnits.push(path);
  }
  const de = document.documentElement;
  // `scroll`: the page's own scroll offset; the viewport capture starts there (compare.ts
  // moves the document-space rects by it to find a node's pixels).
  return {
    viewport: [shownBox.width, shownBox.height],
    scale: devicePixelRatio,
    nodes: out,
    document: [Math.max(de.scrollWidth, innerWidth) - shownBox.x, Math.max(de.scrollHeight, innerHeight) - shownBox.y],
    scroll: [sx + shownBox.x, sy + shownBox.y],
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    ...(embedded ? { viewportUnits } : {}),
  };
};

/**
 * @param {object} o  webDir, width, height, scale, scheme, json, png, pngNoText?, injectCSS?, browser,
 *                   innerScroll? ({ data-testid: [x, y] }: scrolled after the first settle, then
 *                   measured once the page settled again)
 */
// Every <img> the viewport shows (a lazy one below or above it is not loaded), loaded and decoded,
// at most 5 s.
const IMAGES_READY = () =>
  Promise.race([
    Promise.all(
      [...document.images]
        .filter((i) => {
          if (i.loading !== 'lazy') return true;
          const r = i.getBoundingClientRect();
          return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
        })
        .map((i) => i.decode().catch(() => {})),
    ),
    new Promise((r) => setTimeout(r, 5000)),
  ]);

/**
 * Chromium rasterizes a tile as soon as it can; a photo that arrives or finishes decoding after
 * that is drawn in a later raster of part of the tile. Which of the two happened varies from
 * launch to launch, and the result does too: the anti-aliased edge of the rounded clip around a
 * photo (`.tile { border-radius; overflow: hidden }` in examples/norrow) differs by 1-4 levels
 * between the two, on every photo in the viewport (the photo's own pixels are identical). Waiting
 * for the decode does not help: the tile is already rasterized by then. So before the capture
 * every element's paint is invalidated once (a transparent outline: no layout, no pixels) and
 * then restored, and with `--disable-partial-raster` in `CHROMIUM_ARGS` every invalidated tile
 * is rasterized from scratch instead of racing between partial-tile reuse and full rasterization
 * (which otherwise varied rounded-border AA edges by 1/255 across launches, e.g. shadcn-account).
 */
const FULL_REPAINT_CSS = '*, *::before, *::after { outline: 1px solid transparent !important; }';
const REPAINT_ALL = async (css) => {
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  await frames();
  style.remove();
  await frames();
};

/** The page at `root` ([x, y, width, height]) of a window: in the flow, so a fixed layer still fills the window. */
const embeddedCSS = ([x, y, width]: number[]) =>
  `body { display: flow-root !important; } #root { margin: ${y}px 0 0 ${x}px !important; width: ${width}px !important; }`;

interface SnapOptions {
  /** `window`: [width, height], `root`: [x, y, width, height]. Null: the page is all there is. */
  rootInWindow?: { window: number[]; root: number[] } | null;
  /** False: no text is noted as blurred. For a page whose pixels no host is compared with. */
  blurredText?: boolean;
  [option: string]: any;
}
interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** With `o.rootInWindow`, Chromium's viewport is the whole window, with the page at `root`; captured and
 *  measured is the page's part of it. */
export async function chromiumSnap(o: SnapOptions) {
  const server = await serve(o.webDir);
  const browser = o.browser ?? (await chromium.launch({ args: chromiumArgs(o.scale) }));
  const around = o.rootInWindow;
  try {
    const context = await browser.newContext({
      viewport: around ? { width: around.window[0], height: around.window[1] } : { width: o.width, height: o.height },
      deviceScaleFactor: o.scale,
      colorScheme: o.scheme,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'UTC',
      // `hover: none` and `pointer: coarse`, as the hosts of iOS and Android answer.
      hasTouch: isMobile(o.target),
    });
    // The native target this page is compared with, for a variant whose app differs by target.
    if (o.target) await context.addInitScript((target) => (globalThis.__parity5Target = target), o.target);
    const page = await context.newPage();
    // Playwright takes a clip or none, but not null.
    const clip = around ? { x: around.root[0], y: around.root[1], width: o.width, height: o.height } : undefined;
    // In place before the page's first script, which may measure.
    if (around)
      await context.addInitScript(
        ([root, css]) => {
          (globalThis as any).__parity5Root = root;
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css as string);
          document.adoptedStyleSheets = [sheet];
        },
        [clip, embeddedCSS(around.root)] as const,
      );
    const shot = (path) => viewportShot(page, path, clip);
    const result = await snapPage(o, page, server.url + 'index.html', `chromium ${browser.version()}`, shot);
    await context.close();
    return result;
  } finally {
    if (!o.browser) await browser.close();
    await server.close();
  }
}

/**
 * The viewport at device scale. Playwright's screenshot captures a blank page when the root
 * scroller's overflow is on the left (a right-to-left document wider than the viewport: its
 * scroll origin is negative), so such a page is captured with CDP's `Page.captureScreenshot`,
 * which shows what the viewport shows.
 */
async function viewportShot(page, path, clip?: Clip) {
  const leftOverflow = await page.evaluate(
    () =>
      getComputedStyle(document.documentElement).direction === 'rtl' &&
      document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  if (!leftOverflow) return page.screenshot({ path, clip, animations: 'disabled', caret: 'hide', scale: 'device' });
  if (clip) throw new Error('a right-to-left page wider than its root is not captured inside a window');
  const cdp = await page.context().newCDPSession(page);
  try {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path, Buffer.from(data, 'base64'));
  } finally {
    await cdp.detach();
  }
}

/**
 * chromiumSnap's page part on a page another runner opened (the Android reference WebView,
 * android.e2e.ts): load `url`, settle, measure, fonts, captures, the dump. `shot(path)` captures
 * the viewport (default: Playwright's screenshot at device scale).
 */
export async function snapPage(o, page, url, engine, shot = (path) => viewportShot(page, path)) {
  {
    const context = page.context();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('root')?.children.length > 0, null, { timeout: 15000 });
    if (o.injectCSS) await page.addStyleTag({ content: o.injectCSS });
    // A loading overlay can have stable geometry. Wait for the initial HUD before measuring or tapping.
    if (o.readyText) await page.getByText(o.readyText, { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    // Script that measured the layout before the test face loaded measures again (List
    // reads its own top once: with the fallback face's line heights it rendered 21 rows instead
    // of 20 at 392×784 in some runs, a reference that changed from run to run).
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    const settle = async () => {
      let prev = '',
        stable = 0;
      for (let i = 0; i < 60 && stable < 2; i++) {
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const cur = JSON.stringify(await page.evaluate(MEASURE));
        stable = cur === prev ? stable + 1 : 0;
        prev = cur;
      }
      if (stable < 2) throw new Error('web layout did not settle');
      return prev;
    };
    let prev = await settle();
    if (o.actions?.length) {
      const locateTarget = (target) => {
        if (target.startsWith('text:')) {
          const label = target.slice(5);
          return page
            .getByRole('button', { name: label, exact: true })
            .or(page.getByRole('tab', { name: label, exact: true }))
            .or(page.getByRole('combobox', { name: label, exact: true }))
            .or(page.getByText(label, { exact: true }))
            .first();
        }
        return page.locator(`[data-testid="${target}"], #${target}`).first();
      };
      for (const a of o.actions) {
        if (a.tap) {
          const [sx0, sy0] = await page.evaluate(() => [window.scrollX, window.scrollY]);
          await locateTarget(a.tap).click({ timeout: 10000 });
          // Move Playwright's pointer off the clicked target so stale `:hover` styles (e.g.
          // `hover:text-foreground` on TabsTrigger) do not linger after a tap.
          await page.mouse.move(0, 0);
          await page.evaluate(
            ([x, y]) => {
              if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
            },
            [sx0, sy0],
          );
        } else if (a.focus) {
          await locateTarget(a.focus).focus({ timeout: 10000 });
        } else if (a.fill) {
          await locateTarget(a.fill).fill(a.value ?? '', { timeout: 10000 });
        } else if (a.key) {
          await page.keyboard.press(a.key);
        }
        prev = await settle();
      }
    }
    if (o.innerScroll) {
      const missing = await page.evaluate(
        (spec: Record<string, [number, number]>) =>
          Object.entries(spec)
            .filter(([id, [x, y]]) => {
              if (id === 'root') {
                // the page itself (sticky / fixed)
                window.scrollTo(x, y);
                return false;
              }
              const el = document.querySelector(`[data-testid="${id}"]`);
              if (!el) return true;
              el.scrollLeft = x;
              el.scrollTop = y;
              return false;
            })
            .map(([id]) => id),
        o.innerScroll,
      );
      if (missing.length) throw new Error(`innerScroll: no element with data-testid ${missing.join(', ')}`);
      prev = await settle();
    }
    const m = JSON.parse(prev);
    countLines(m.nodes);
    if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
    // Which face Chromium really used for each text element (CDP platform fonts): a fallback
    // invalidates the comparison.
    const cdp = await context.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const byPath = new Map<string, any>(m.nodes.map((n) => [n.path, n]));
    const rootEl = (function find(n) {
      if (n.attributes?.includes('id') && n.attributes[n.attributes.indexOf('id') + 1] === 'root') return n;
      for (const c of n.children ?? []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    })(root);
    const hasCdpAttr = (n, name) => {
      const a = n.attributes ?? [];
      for (let k = 0; k < a.length; k += 2) if (a[k] === name) return true;
      return false;
    };
    const bodyEl = (function findBody(n) {
      if (n.nodeName === 'BODY') return n;
      for (const c of n.children ?? []) {
        const f = findBody(c);
        if (f) return f;
      }
      return null;
    })(root);
    const SKIP = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE']);
    const cdpAttr = (node, name) => {
      const attrs = node.attributes ?? [];
      for (let k = 0; k < attrs.length; k += 2) if (attrs[k] === name) return attrs[k + 1];
      return null;
    };
    const isCdpRadixBubbleInput = (c) =>
      c.nodeName === 'INPUT' &&
      (cdpAttr(c, 'type') === 'checkbox' || cdpAttr(c, 'type') === 'radio') &&
      cdpAttr(c, 'aria-hidden') === 'true' &&
      cdpAttr(c, 'tabindex') === '-1';
    const todo = [];
    const nodeIds = new Map();
    function walkCdp(children, path, startIndex = 0) {
      let i = startIndex;
      for (const c of children) {
        if (c.nodeType !== 1 || SKIP.has(c.nodeName) || isCdpRadixBubbleInput(c)) continue;
        const p = path ? path + '/' + i : String(i);
        i++;
        nodeIds.set(byPath.get(p), c.nodeId);
        if (byPath.get(p)?.text) todo.push([p, c.nodeId]);
        walkCdp(c.children ?? [], p, 0);
      }
      return i;
    }
    const cdpRootCount = walkCdp(rootEl.children ?? [], '', 0);
    if (bodyEl) {
      const portalNodes = (bodyEl.children ?? []).filter(
        (c) => c.nodeType === 1 && c !== rootEl && !SKIP.has(c.nodeName) && !hasCdpAttr(c, 'data-radix-focus-guard'),
      );
      walkCdp(portalNodes, '', cdpRootCount);
    }
    for (const [p, nodeId] of todo) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      byPath.get(p).fonts = fonts.map((f) => f.familyName);
    }
    await page.evaluate(IMAGES_READY);
    await page.evaluate(REPAINT_ALL, FULL_REPAINT_CSS);
    await shot(o.png);
    // The same screen without glyphs (fill transparent; borders, SVG and currentColor unchanged):
    // the background under every text pixel, for the text anti-aliasing allowance (compare.ts).
    if (o.pngNoText) {
      const withStyle = async (content: string, path: string) => {
        const style = await page.addStyleTag({ content });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await shot(path);
        await style.evaluate((el) => el.remove());
      };
      await withStyle(NO_TEXT_CSS, o.pngNoText);
      const sheets = o.blurredText !== false && (await page.evaluate(BLUR_SHEETS));
      if (sheets) {
        const path = `${o.pngNoText}.blur.png`;
        const look = async (css: string) => {
          await withStyle(css, path);
          return PNG.sync.read(await readFile(path));
        };
        const mark = (n, value: string) =>
          cdp.send('DOM.setAttributeValue', { nodeId: nodeIds.get(n), name: 'data-parity5-ink', value });
        const [screen, noText] = [PNG.sync.read(await readFile(o.png)), PNG.sync.read(await readFile(o.pngNoText))];
        await noteBlurredText(m, sheets, screen, noText, look, mark);
        await rm(path, { force: true });
        await page.evaluate(END_BLUR_SHEETS);
      }
    }
    const result = {
      source: 'web',
      engine,
      viewport: m.viewport,
      scale: m.scale,
      scheme: o.scheme,
      document: m.document,
      scroll: m.scroll,
      bodyBackground: m.bodyBackground,
      ...(m.viewportUnits ? { viewportUnits: m.viewportUnits } : {}),
      nodes: m.nodes,
    };
    await writeFile(o.json, JSON.stringify(result, null, 2));
    return result;
  }
}
