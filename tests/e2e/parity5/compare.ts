// parity5 comparison: one native dump (iOS / macOS in-app LayoutDump) against the Chromium
// reference, node by node, then pixels. Pure JS (pngjs), deterministic.
//
// Structure (per element path, the DOM's element-child indices under #root):
//   shape     the same element exists on both sides (tag); a missing / extra / different element
//             shifts the paths of its later siblings, so the first one is the root cause
//   rect      x, y, width, height within RECT_TOLERANCE (0.5 CSS px). A node whose size and
//             position *relative to its parent* match is only carried along by an ancestor: it
//             is counted as a cascade, not reported as a cause.
//   paint     color, background-color (±COLOR_TOLERANCE per channel), font-size, font-weight,
//             line count (text)
//   font      every text node must use the test face on both sides (a fallback makes the cell
//             invalid, not just different)
// Pixels: the parity classifier (tests/parity/lib/compare.ts: per-pixel channel threshold,
// global + 32 px tile ratios) over the viewport, with platform UI masked; every differing pixel is
// attributed to the deepest node that contains it, so a pixel failure also names nodes.
// Only glyph pixels get an allowance (TEXT_AA, `textAA`); every other pixel is exact within the
// channel threshold (no neighbour or blur tolerance: a 1 px box shift fails at 1x too).
import { insideArticle } from './article-box.ts';
import { explainControlBoxes, isRectDifference, notDisplayed } from './control-boxes.ts';
import {
  type MeasuredNode,
  drawnLineDifferences,
  linesNotCompared,
  weightsNotCompared,
  textCoverage,
  finite,
  unmeasuredField,
  validateTree,
  validateGeometry,
  vector,
} from './measurements.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { comparePixels, DEFAULTS } from '../../parity/lib/compare.ts';
import { layerCuts } from './layer-paint.ts';
import { clipMasks, withoutMargin } from './mask-clip.ts';
import { INNER_BUTTON } from '../../../packages/core/src/inner-button.js';
import { NATIVE_CONTAINER, containerMasks, withNativeContainers } from './native-container.ts';
import { shownPage, visibleParts } from './page-view.ts';

/** How far around its letters a text on a box that blurs keeps its anti-aliasing allowance, in CSS px (textAA). */
export const LETTER_ROOM = 2;

export const RECT_TOLERANCE = 0.5;
export const COLOR_TOLERANCE = 2;
export const FONT_FAMILY = 'Bake Parity Sans';
/** Measured noise floor: see the report (Chromium vs Chromium, and the same native dump twice). */
export const PIXEL_TOLERANCES = {
  ...DEFAULTS,
  channelThreshold: 12,
  neighborRadius: 1,
  blurRadius: 1,
  tileSize: 32,
  maxDiffRatio: 0.001,
  maxTileDiffRatio: 0.04,
  edges: 'none',
};
/**
 * Glyph anti-aliasing allowance, per platform and `-webkit-font-smoothing`. Each
 * platform rasterizes glyphs with its own engine (CoreText, DirectWrite, Minikin/HWUI) and
 * Chromium with Skia, so the same glyph at the same position gets different coverage at its
 * edges. Nothing else differs, so the allowance is narrow:
 *   where     only pixels of glyph ink: Chromium's capture minus the same page without glyphs
 *             (`chromium-notext.png`, `-webkit-text-fill-color: transparent`), dilated by `inkRadius`
 *             device px, inside a text node whose box matches Chromium's, and not where a box blurs
 *             the glyphs (`blurred` in the web dump)
 *   colour    every such native pixel is a mix of the background under it (from the no-text
 *             capture, moved by the native background's own offset there when it differs by a
 *             level or a few) and the node's colour: per-channel coverage within [-0.15, 1.15] and
 *             spread ≤ `maxSpread` (a different text colour fails). The colours CSS gives the
 *             node's glyphs count as its colour too: generated text's (`::before` / `::after`)
 *             and text shadows'; each pixel is judged by the one that explains Chromium's pixel
 *   amount    per node, native ink / Chromium ink within `inkRatio[smoothing]`
 *   position  per node, the ink centroid within `maxShift` [along the line, across it] CSS px of
 *             Chromium's (a 1 px shift fails at 1x, where a ±1 px neighbour rule would accept it)
 * A node outside any bound gets no allowance and is reported. `provisional`: bounds taken from
 * the README measurements, not from a run of this comparator on that platform.
 *
 * mac (1x, 2026-11-26, 65 cells, 1896 text nodes, after the font smoothing change): ink native/Chromium
 * `antialiased` p1 0.976 / p50 1.001 / p99 1.032, `auto` p1 0.938 / p50 1.025 / p99 1.11 (CoreText
 * smoothing vs Skia's masks of it). Centroid across the line at whole-px boxes p90 0.085, p99 0.35
 * (every node above 0.15 is a real difference: an inline box placed lower, a box at .5 px);
 * along the line p50 0.15 / p90 0.28 / p99 0.47 (glyph positions: Skia's 1/4 px subpixel steps
 * vs CoreText). Boxes at fractional positions are drawn where layout puts them, Chromium snaps
 * them to whole px: 0.5–0.6 across, reported, not allowed.
 * ios (3x, iPhone 17 Pro, 22 cells, 568 text nodes): ink `antialiased` p1 0.976 / p50 1.000 /
 * p99 1.003; across the line at whole-px boxes p90 0.084, along it p90 0.12 (1 device px = 0.33).
 * `auto` text was 0.80–0.87 (iOS has no font smoothing): the bound is not widened for it; the iOS
 * reference renders without smoothing instead (cell.ts `REFERENCE_CSS`).
 * android (2x, 8 cells of the 2026-11-26 run re-judged here with rejudge.ts, 252 text nodes):
 * ink `antialiased` p1 0.93 / p50 1.00 / p99 1.10, along the line p99 0.33. `auto` text is
 * 0.81–0.87 (no font smoothing on Android, as on iOS): the bound is not widened for it.
 * Provisional until the Android leg runs with this comparator.
 * windows (1x, 2026-11-26, 92 cells, 2652 text nodes, lane AO: glyphs drawn as Skia's DirectWrite
 * masks, bake-text-windows mask.rs; ascent / descent rounded): ink of the 2531 nodes in position
 * p0.1 0.933 / p1 0.981 / p50 1.001 / p99 1.046; across the line p50 0.000 / p90 0.10, along it
 * p50 0.046 / p90 0.13. Outside [0.95, 1.05], all real: text under `opacity` (1.07–1.08, the
 * host's DirectComposition opacity; the same colours drawn with the colour's alpha are 1.00 in
 * ink-probe.ts), a text colour that differs per channel, a native field's placeholder.
 * Re-measured 2026-11-27 (172 cells, 2775 text nodes) after digit-only runs are shaped as Latin
 * (they sat 0.3-0.5 CSS px high, the font's Latin `locl` digits): ink p1 0.980 / p50 1.001 /
 * p99 1.036; across the line p90 0.011 / p99 0.154, along p90 0.128 / p99 0.439. Bounds unchanged.
 */
export const TEXT_AA = {
  mac: {
    inkRatio: { auto: [0.92, 1.12], antialiased: [0.95, 1.05], none: [0.95, 1.05] },
    maxShift: [0.5, 0.25],
    maxSpread: 0.3,
    inkRadius: 1,
  },
  ios: {
    inkRatio: { auto: [0.95, 1.05], antialiased: [0.95, 1.05], none: [0.95, 1.05] },
    maxShift: [0.34, 0.25],
    maxSpread: 0.3,
    inkRadius: 2,
  },
  windows: {
    inkRatio: { auto: [0.95, 1.05], antialiased: [0.95, 1.05], none: [0.95, 1.05] },
    maxShift: [0.5, 0.25],
    maxSpread: 0.3,
    inkRadius: 1,
  },
  android: {
    provisional: true,
    inkRatio: { auto: [0.92, 1.11], antialiased: [0.92, 1.11], none: [0.92, 1.11] },
    maxShift: [0.4, 0.25],
    maxSpread: 0.3,
    inkRadius: 2,
  },
};
/** Native roles that draw text (glyph pixels): their text nodes and inline children. */
const TEXT_ROLES = new Set(['text', 'styledButton', 'button', 'flow']);
/** Below this fg/bg contrast (max channel) a pixel's coverage cannot be read: no allowance. */
const MIN_CONTRAST = 24;
/** Text whose glyph colour is under this many levels from its background is judged as pixels only. */
const LOW_CONTRAST = 2 * MIN_CONTRAST;

/** Roles drawn by the OS, not by CSS/GPUI, across targets: their subtree is not compared across
 *  platforms, their box is (geometry) and its pixels are masked. `nativeView`: a spec'd native
 *  view (bake-<name>, docs/design/native-views.md). `'header'` is OS-drawn only on iOS and Android
 *  (UINavigationBar / Toolbar); on macOS and Windows it is plain elements styled by core's `ui.css`, as
 *  on the web, so use `platformRolesFor(platform)` to include `'header'` only where the OS draws it. */
export const PLATFORM_ROLES = new Set(['swiftUI', 'control', 'nativeView']);
export const OS_HEADER_PLATFORMS = new Set(['ios', 'android']);
export function platformRolesFor(platform?: string | null) {
  const p = platform ? String(platform).toLowerCase() : '';
  return OS_HEADER_PLATFORMS.has(p) ? new Set([...PLATFORM_ROLES, 'header']) : PLATFORM_ROLES;
}
/** Roles whose web descendants are inline content of one native view (text runs, SVG, labels). */
// `flow`: an inline formatting context draws its inline elements as line fragments, so
// they have no node of their own; its atomic inlines are nodes and are compared.
const BASE_LEAF_ROLES = ['text', 'styledButton', 'button', 'svg', 'input', 'flow'];

const parent = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const hexRGBA = (h) => [1, 3, 5, 7].map((i) => parseInt(h.slice(i, i + 2), 16));
function colorDelta(a, b) {
  if (!a || !b) return 0;
  const x = hexRGBA(a),
    y = hexRGBA(b);
  // Fully transparent colours are equal whatever their RGB.
  if (x[3] === 0 && y[3] === 0) return 0;
  return Math.max(...x.map((v, i) => Math.abs(v - y[i])));
}
/** The part of a web node's rect its overflow ancestors leave visible (web.ts `clip`). */
export function visibleRect(w) {
  if (!w.clip) return w.rect;
  const [a, b] = [w.rect, w.clip];
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1]);
  return [
    x,
    y,
    Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x),
    Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y),
  ];
}

/** `visibleRect` in the viewport capture: document space moved by the page's scroll offset
 *  (`scroll` in the web dump; a page scrolled to 420 shows document y 420 at the top). */
export function viewportRect(w, web) {
  const v = visibleRect(w),
    [sx, sy] = web?.scroll ?? [0, 0];
  return [v[0] - sx, v[1] - sy, v[2], v[3]];
}
const fmt = (r) => `[${r.map((v) => +(+v).toFixed(2)).join(', ')}]`;

/** Chromium's paint snapping of a document-space edge at `scale` device px per CSS px:
 *  LayoutUnit (1/64 device px), then round half up (`ToPixelSnappedRect`). */
export const snapEdge = (v, scale) => finite(Math.floor(Math.round(v * scale * 64) / 64 + 0.5) / scale, 'rect edge');

// Native host aliases (core/src/signal/tags.js) and their React/Octane web elements.
// Octane emits plain div/span, including nested Text. The selector is diagnostic
// except for Pressable, whose native View also backs ordinary, non-button boxes.
const WEB_TAG = new Map([
  ['bake-container', 'div'],
  ['bake-text', 'span'],
  ['bake-image', 'img'],
  ['bake-scroll', 'div'],
  ['bake-list', 'div'],
  ['bake-spinner', 'span'],
  ['bake-modal', 'div'],
  ['bake-webview', 'iframe'],
  ['bake-header', 'header'],
  ['bake-tabbar', 'nav'],
]);
/** Shared UI drawn with CSS: HTML's own elements on the web, plain ones on native, by class. Only the element is
 *  accepted: box, paint and lines are compared, and a11y.ts compares the role. */
const SHARED_UI_TAGS = [
  ['bake-container', 'header', 'bake-ui-header'],
  ['bake-container', 'button', 'bake-ui-header-item'],
  ['bake-text', 'div', 'bake-ui-header-title'],
  ['bake-text', 'div', 'bake-ui-header-subtitle'],
  ['bake-container', 'nav', 'bake-ui-tabbar'],
  ['bake-text', 'div', 'bake-ui-text'],
  ['bake-container', 'button', 'bake-ui-button'],
];
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

/** The Markdown view: `bake-text` for a paragraph and for code in it, inside an <article> only. */
const ARTICLE_TAGS = [
  ['bake-text', 'p'],
  ['bake-text', 'code'],
];

function sameElement(n, w, inArticle) {
  if (n.tag === w.tag) return true;
  if (n.tag === 'bake-container' && w.tag === 'article') return true;
  if (inArticle && ARTICLE_TAGS.some(([native, web]) => n.tag === native && w.tag === web)) return true;
  const classes = (w.sel?.split(' > ').at(-1) ?? '').replace(/:.*/, '').split('.').slice(1);
  if (SHARED_UI_TAGS.some(([native, web, name]) => n.tag === native && w.tag === web && classes.includes(name)))
    return true;
  if (n.tag === 'bake-container' && (w.tag === 'button' || w.tag === INNER_BUTTON))
    return classes.includes('bake-pressable');
  if (n.tag === 'bake-textinput')
    return w.tag === 'textarea' || (w.tag === 'input' && TEXT_INPUT_TYPES.has(w.inputType ?? 'text'));
  if (n.tag === 'bake-switch') return w.tag === 'input' && w.inputType === 'checkbox';
  if (n.tag === 'bake-slider') return w.tag === 'input' && w.inputType === 'range';
  return WEB_TAG.has(n.tag) && WEB_TAG.get(n.tag) === w.tag;
}

/**
 * @param native  in-app dump ({ nodes, document, ... }): where the views are on screen
 * @param web     Chromium dump
 * @param o       { scale, rectTolerance }. With `scale` (device px per CSS px), Chromium's rects
 *                are compared where Chromium paints them: `getBoundingClientRect` snapped to
 *                device px (pixel snapping; the hosts' views are snapped the same way by the
 *                core, `ops::snap_specs`). Unsnapped, a correctly snapped view would differ by up
 *                to a device px in width at 1x, and a layout 0.1 px off that paints 1 px off
 *                would pass.
 * @returns { ok, shape, rects, paint, fonts, causes, cascades, compared }
 */
export function compareTrees(native, web, o: Record<string, any> = {}) {
  validateTree(native, 'native');
  validateTree(web, 'web');
  native = { ...native, nodes: withNativeContainers(native.nodes) };
  const tol = o.rectTolerance ?? RECT_TOLERANCE;
  const scale = o.scale ?? native.scale;
  finite(tol, 'rectTolerance');
  if (scale != null) finite(scale, 'scale');
  const shown = shownPage(native, web);
  const roles = platformRolesFor(o.platform ?? native?.source);
  const leafRoles = new Set([...BASE_LEAF_ROLES, ...roles]);
  // Before the rounding below, which can move a centered box half a pixel to one side.
  const laidOut = new Map<string, any>(web.nodes.map((n) => [n.path, n]));
  if (scale) {
    const snap = (r) => {
      const x = snapEdge(r[0], scale),
        y = snapEdge(r[1], scale);
      return [x, y, snapEdge(r[0] + r[2], scale) - x, snapEdge(r[1] + r[3], scale) - y];
    };
    // A transformed box is painted where the transform puts it, unsnapped (Chromium snaps the
    // layout box, not a transform's fractional translation: `translateX(100%)` of a box 119.33 px
    // wide paints anti-aliased edges at x + 119.33).
    web = { ...web, nodes: web.nodes.map((n) => (n.rect && !n.transformed ? { ...n, rect: snap(n.rect) } : n)) };
  }
  const webBy = new Map<string, MeasuredNode>(web.nodes.map((n) => [n.path, n]));
  const natBy = new Map<string, any>(native.nodes.map((n) => [n.path, n]));
  // Native text runs beside elements, by the box that holds them.
  const anonymousText = new Map<string, MeasuredNode[]>();
  for (const n of native.nodes as MeasuredNode[]) {
    if (!/\/#\d+$/.test(n.path)) continue;
    const box = parent(n.path);
    anonymousText.set(box, [...(anonymousText.get(box) ?? []), n]);
  }
  const notCompared: string[] = [];
  /** Placeholders whose colour the native dump does not have: no pass of that check, no failure of the cell. */
  const placeholdersNotCompared: string[] = [];
  const shape = [],
    rects = [],
    paint = [],
    fonts = [];
  let compared = 0,
    cascades = 0;
  const skipUnder = (p, by) => {
    for (let q = parent(p); q; q = parent(q)) if (roles.has(by.get(q)?.role)) return true;
    return false;
  };
  /** The nearest earlier element sibling present on both sides. */
  const prevSibling = (path) => {
    const p = parent(path),
      i = Number(path.slice(p ? p.length + 1 : 0));
    for (let k = i - 1; k >= 0; k--) {
      const q = p ? `${p}/${k}` : String(k);
      const a = natBy.get(q),
        b = webBy.get(q);
      if (a && b && b.rect[3] > 0) return { n: a, w: b };
    }
    return null;
  };
  for (const n of native.nodes) {
    if (n.path.includes('#')) continue; // anonymous text block: no element on the web
    if (skipUnder(n.path, natBy)) continue;
    const w = webBy.get(n.path);
    if (!w) {
      shape.push({ path: n.path, kind: 'extra on native', native: n.tag, web: null, nativeRect: n.rect });
      continue;
    }
    // Platform UI is a different element on each side by design (swiftui-host vs the web's HTML
    // approximation): only its box is compared.
    const platform = roles.has(n.role) || n.role === NATIVE_CONTAINER;
    if (!sameElement(n, w, insideArticle(n.path, webBy)) && !platform) {
      shape.push({ path: n.path, sel: w.sel, kind: 'different element', native: n.tag, web: w.tag });
      continue;
    }
    compared++;
    // Geometry.
    const props = ['x', 'y', 'width', 'height'].filter(
      (_, i) => finite(Math.abs(n.rect[i] - w.rect[i]), n.path + '.rect[' + i + ']') > tol,
    );
    if (props.length) {
      const pn = natBy.get(parent(n.path)),
        pw = webBy.get(parent(n.path));
      const rel = (r, p) => (p ? [r[0] - p.rect[0], r[1] - p.rect[1], r[2], r[3]] : r);
      const relN = rel(n.rect, pn),
        relW = rel(w.rect, pw);
      const sized = Math.abs(relN[2] - relW[2]) <= tol && Math.abs(relN[3] - relW[3]) <= tol;
      const moved = [relN[0] - relW[0], relN[1] - relW[1]];
      // Carried by the previous sibling: same size, moved exactly as far as that sibling's
      // bottom edge (block flow) or right edge (row flow) moved.
      let bySibling = false;
      const prev = prevSibling(n.path);
      if (sized && prev) {
        const a = rel(prev.n.rect, pn),
          b = rel(prev.w.rect, pw);
        const bottom = a[1] + a[3] - (b[1] + b[3]),
          right = a[0] + a[2] - (b[0] + b[2]);
        const near = (d, k) => Math.abs(d) <= tol || Math.abs(d - k) <= tol;
        bySibling =
          (Math.abs(moved[1] - bottom) <= tol && near(moved[0], a[0] - b[0])) ||
          (Math.abs(moved[0] - right) <= tol && near(moved[1], a[1] - b[1]));
      }
      const own = !bySibling && (!sized || Math.abs(moved[0]) > tol || Math.abs(moved[1]) > tol);
      if (own) {
        rects.push({
          path: n.path,
          sel: w.sel,
          tag: n.tag,
          role: n.role,
          text: (w.text || n.text || '').slice(0, 40),
          props,
          positionOnly: sized,
          lineHeight: [n.lineHeight ?? null, w.lineHeight ?? null],
          lines: [n.lines ?? null, w.lines ?? null],
          native: n.rect,
          web: w.rect,
          delta: Math.max(...[0, 1, 2, 3].map((i) => Math.abs(n.rect[i] - w.rect[i]))),
          platform,
        });
      } else cascades++;
    } else if (!platform && Array.isArray(n.visibleRect) && n.visibleRect.length >= 4) {
      // Real host clipping (e.g. iOS UIView clipsToBounds): catch views clipped smaller than
      // Chromium's visible box even when their unclipped layout rect matches (#392).
      // Both cut at the edge of the screen: a host reports what its window shows.
      const { native: nVis, web: wVis } = visibleParts(n.visibleRect, visibleRect(w), shown);
      const visProps = ['visibleX', 'visibleY', 'visibleWidth', 'visibleHeight'].filter(
        (_, i) => finite(Math.abs(nVis[i] - wVis[i]), n.path + '.visibleRect[' + i + ']') > tol,
      );
      if (visProps.length && wVis[2] > tol && wVis[3] > tol) {
        rects.push({
          path: n.path,
          sel: w.sel,
          tag: n.tag,
          role: n.role,
          text: (w.text || n.text || '').slice(0, 40),
          props: visProps,
          positionOnly: false,
          clipped: true,
          lineHeight: [n.lineHeight ?? null, w.lineHeight ?? null],
          lines: [n.lines ?? null, w.lines ?? null],
          native: nVis,
          web: wVis,
          delta: Math.max(...[0, 1, 2, 3].map((i) => Math.abs(nVis[i] - wVis[i]))),
          platform: false,
        });
      }
    }
    if (platform) continue;
    // Paint.
    const pd = [];
    if (n.color && colorDelta(n.color, w.color) > COLOR_TOLERANCE && (n.text || w.text))
      pd.push(['color', n.color, w.color]);
    if (n.background && colorDelta(n.background, w.background) > COLOR_TOLERANCE)
      pd.push(['background-color', n.background, w.background]);
    if (n.fontSize != null && (n.text || w.text) && Math.abs(n.fontSize - w.fontSize) > 0.01)
      pd.push(['font-size', n.fontSize, w.fontSize]);
    if (n.fontWeight != null && (n.text || w.text) && n.fontWeight !== w.fontWeight)
      pd.push(['font-weight', n.fontWeight, w.fontWeight]);
    // Text beside inline children (`<p>a <b>b</b></p>`): two absent counts are not an agreement.
    const uncounted = w.ownText && n.lines === undefined && w.lines === undefined;
    if (uncounted || unmeasuredField(n) || unmeasuredField(w)) notCompared.push(n.path + '.lines');
    else if ((n.lines ?? null) !== (w.lines ?? null)) {
      // Old captures omitted lines for both non-text boxes and unmeasured labels.
      // Never infer agreement or a screen difference from a one-sided omission.
      if (n.lines === undefined || w.lines === undefined) notCompared.push(n.path + '.lines');
      else pd.push(['line count', n.lines, w.lines]);
    }
    if (w.anonymousLines) {
      const runs = (anonymousText.get(n.path) ?? []).map((r) => r.lines);
      if (runs.join() !== w.anonymousLines.join())
        pd.push(['line count of text runs', runs.join(), w.anonymousLines.join()]);
    }
    if (n.field && w.field) {
      if (n.field.shows !== w.field.shows) pd.push(['field shows', n.field.shows, w.field.shows]);
      if (n.field.text !== w.field.text) pd.push(['field text', n.field.text, w.field.text]);
      // The mask over a field hides its pixels, so a wrong placeholder colour shows only here.
      if (w.field.color && !n.placeholderColor) placeholdersNotCompared.push(n.path);
      else if (w.field.color && colorDelta(n.placeholderColor, w.field.color) > COLOR_TOLERANCE)
        pd.push(['placeholder color', n.placeholderColor, w.field.color]);
    } else if (n.field || w.field || n.role === 'input') notCompared.push(n.path + '.field');
    for (const [prop, nv, wv] of pd)
      paint.push({
        path: n.path,
        sel: w.sel,
        tag: n.tag,
        text: (w.text || n.text || '').slice(0, 40),
        prop,
        native: nv,
        web: wv,
      });
    // Font.
    // A variant's own @font-face families (`fonts`) are expected faces too.
    const expected = (f) => f === FONT_FAMILY || (o.fonts ?? []).includes(f);
    // A native text node that draws with several faces reports them all (Android: "Bake Parity
    // Hebrew, Bake Parity Sans", in first-use order): each must be expected.
    if (n.font && !n.font.split(', ').every(expected))
      fonts.push({ path: n.path, sel: w.sel, side: 'native', font: n.font });
    if (w.fonts && w.fonts.some((f) => !expected(f)))
      fonts.push({ path: n.path, sel: w.sel, side: 'web', font: w.fonts.join(', ') });
  }
  // Every native text, also a run without an element on the web.
  for (const { node: n, drawn, core } of drawnLineDifferences(native.nodes))
    paint.push({
      path: n.path,
      sel: webBy.get(n.path)?.sel,
      tag: n.tag,
      text: (n.text || n.field?.text || '').slice(0, 40),
      prop: 'drawn lines',
      native: `${drawn} drawn`,
      web: `${core} laid out by the core`,
    });
  const { missing, ...coverage } = textCoverage(native.nodes, web);
  for (const path of missing) {
    const n = natBy.get(path);
    paint.push({
      path,
      sel: webBy.get(path)?.sel,
      tag: n.tag,
      text: (n.text || n.field?.text || '').slice(0, 40),
      prop: 'text not drawn',
      native: n.notDrawn,
      web: 'visible',
    });
  }
  // Web elements with a box that native does not draw (and that are not inline content of a
  // native text / button / SVG node or under platform UI).
  for (const w of web.nodes) {
    if (natBy.has(w.path) || !(w.rect[2] > 0 && w.rect[3] > 0)) continue;
    let p = w.path,
      owner = null;
    while (p && !owner) {
      p = parent(p);
      owner = p ? natBy.get(p) : null;
    }
    if (owner && leafRoles.has(owner.role)) continue;
    if (skipUnder(w.path, natBy)) continue;
    shape.push({ path: w.path, sel: w.sel, kind: 'missing on native', native: null, web: w.tag, webRect: w.rect });
  }
  // A missing / extra subtree is one difference at its top node (with its size), not one per node.
  const top = [];
  for (const x of shape) {
    const owner = top.find(
      (t) => t.kind === x.kind && x.kind !== 'different element' && x.path.startsWith(t.path + '/'),
    );
    if (owner) owner.subtree = (owner.subtree ?? 1) + 1;
    else top.push(x);
  }
  shape.length = 0;
  shape.push(...top);
  const docDelta = finite(Math.abs((native.document?.[1] ?? 0) - (web.document?.[1] ?? 0)), 'documentDelta');
  // Boxes that Chromium does not display (`display: none`, also on an ancestor), or a control without
  // any size there. One with an area is a difference, whatever it is. An empty one has no place.
  const hidden = notDisplayed(web.nodes);
  const notShown = native.nodes
    .filter((n) => n.rect[2] > 0 && n.rect[3] > 0)
    .filter((n) => {
      const w = webBy.get(n.path)?.rect;
      return hidden(n.path) || (roles.has(n.role) && w && !w[2] && !w[3]);
    })
    .map((n) => ({ path: n.path, sel: webBy.get(n.path)?.sel, tag: n.tag, role: n.role, native: n.rect }));
  // The other way round: any size of a control is right, but not none.
  const notOnNative = native.nodes
    .filter((n) => roles.has(n.role) && !(n.rect[2] > 0 && n.rect[3] > 0))
    .map((n) => ({ n, w: webBy.get(n.path) as any }))
    .filter(({ w }) => w && w.rect[2] > 0 && w.rect[3] > 0)
    .map(({ n, w }) => ({ path: n.path, sel: w.sel, tag: n.tag, role: n.role, native: n.rect, web: w.rect }));
  for (const r of rects) if (r.platform && hidden(r.path) && !(r.native[2] > 0 && r.native[3] > 0)) r.emptyBox = true;
  const webChildren = new Map<string, any[]>();
  for (const w of laidOut.values()) webChildren.set(parent(w.path), [...(webChildren.get(parent(w.path)) ?? []), w]);
  explainControlBoxes(
    rects,
    {
      box: (path) => {
        const n = natBy.get(path)?.rect,
          w = webBy.get(path)?.rect;
        return n && w ? { native: n, web: w } : null;
      },
      web: (path) => laidOut.get(path) ?? null,
      children: (path) => webChildren.get(path) ?? [],
    },
    tol,
  );
  // Page content inside platform UI (BakeView portals in a SwiftUI screen): its subtree is not
  // compared with Chromium, but it must be there and laid out. Without this a SwiftUI screen
  // compares one node (the host's box) and an empty page passes (promo app: an empty
  // tab shell whose CSS page never appeared).
  const platformContent = { hosts: 0, nodes: 0, drawn: 0, offscreen: 0 };
  for (const host of native.nodes.filter((n) => n.tag === 'swiftui-bakeview')) {
    // Not in the window (the content of a closed sheet): nothing to show.
    if (host.onScreen === false || host.inWindow === false) {
      platformContent.offscreen++;
      continue;
    }
    platformContent.hosts++;
    // Where the view is on screen (`rect`), else the core's frame (`layout`).
    const box = (n) => n.rect ?? n.layout ?? [0, 0, 0, 0];
    const content = native.nodes.filter((n) => n.path.startsWith(host.path + '/') && !roles.has(n.role));
    const drawn = content.filter((n) => box(n)[2] > 0 && box(n)[3] > 0 && n.onScreen !== false);
    platformContent.nodes += content.length;
    platformContent.drawn += drawn.length;
    if (!(box(host)[2] > 0 && box(host)[3] > 0) || !drawn.length) {
      shape.push({
        path: host.path,
        kind:
          `BakeView page inside platform UI is empty (${content.length} node(s), ${drawn.length} laid out, ` +
          `box ${fmt(box(host))})`,
        native: host.tag,
        web: null,
      });
    }
  }
  const order = (a, b) => a.contains - b.contains || a.path.localeCompare(b.path, 'en', { numeric: true });
  rects.sort(order);
  const different = !!(
    shape.length ||
    notShown.length ||
    notOnNative.length ||
    rects.some(isRectDifference) ||
    paint.length ||
    fonts.length
  );
  return {
    ok: !different && !notCompared.length,
    different,
    compared,
    cascades,
    notCompared,
    linesNotCompared: linesNotCompared(native.nodes, o.platform ?? native.source),
    placeholdersNotCompared,
    weightsNotCompared: weightsNotCompared(native.nodes, web.nodes, roles),
    textCoverage: coverage,
    documentDelta: docDelta,
    shape,
    notShown,
    notOnNative,
    emptyBoxes: rects.filter((r) => r.emptyBox).map((r) => r.path),
    openPlaces: rects.filter((r) => r.openPlace).map((r) => `${r.path} ${r.openPlace.join(', ')}`),
    rects,
    paint,
    fonts,
    platformContent,
  };
}

/** Video posters and canvas frames are app pixels even when a native view presents them. */
const coreDrawn = (n) => n.role === 'nativeView' && (n.tag === 'video' || n.tag === 'canvas');

/**
 * The system's scroll edge effect (iOS 26+ only): once the page is scrolled under a navigation
 * bar, the system shades the top of the scroll view just below the bar. Measured on an iPhone 17
 * Pro (iOS 26.4, sticky-case fixed-inside-an-inner-scroller scrolled): 15/255 darker at the bar's
 * edge, under the 12/255 channel threshold after 4 pt, gone by 30 pt. Only the 4 pt band where
 * the shade exceeds the 12/255 pixel threshold is masked, and strictly on iOS 26+ (not iOS < 26,
 * Android, macOS, Windows, or Web) scrolled under a bar (not edge to edge).
 */
export const SCROLL_EDGE_PT = 4;
export function scrollEdgeMask(dump, scroll, width, platform = 'ios') {
  if (platform !== 'ios') return [];
  if (dump?.platform && dump.platform !== 'ios') return [];
  if (dump?.tree?.source && dump.tree.source !== 'ios') return [];
  const osMajor = Number(String(dump?.os ?? '').split('.')[0]);
  if (!Number.isFinite(osMajor) || osMajor < 26) return [];
  const bar = dump?.navigationBar?.frame;
  if (!bar || dump.edgeToEdge || !((dump.contentOffset?.[1] ?? 0) > 0)) return [];
  // The band starts at the bar's bottom edge, in the layout viewport (its top is that edge unless
  // something sits between them).
  const below = Math.max(0, bar[1] + bar[3] - (dump.viewportInWindow?.[1] ?? bar[1] + bar[3]));
  return [{ id: 'scroll edge effect', rect: [scroll?.[0] ?? 0, (scroll?.[1] ?? 0) + below, width, SCROLL_EDGE_PT] }];
}

/** A native text field (role input: UITextField / UITextView, NSTextField, EditText, the Windows
 *  host's edit control): the platform draws it, its value and placeholder, by design not as
 *  Chromium draws an <input>. Its pixels are masked inside its own rect, like a control's; its
 *  box stays in the structure comparison (it must be where Chromium has it). */
const nativeField = (n) => n.role === 'input';

/** Masks (CSS px rects) for nodes drawn by the OS/platform. `'header'` is masked only on iOS and
 *  Android (where the OS draws the bar); on macOS and Windows core's `ui.css` styles it, as on the web.
 *  With `web`, a mask covers only what Chromium shows of its element: a field scrolled half out of
 *  its list does not hide the text below the list. `extra` masks stay as they are. */
export function platformMasks(native, extra = [], platform = undefined, web = undefined) {
  validateGeometry(native, 'native');
  for (const mask of extra) vector(mask.rect, 'mask.rect');
  const roles = platformRolesFor(platform ?? native?.source);
  const nodes = withNativeContainers(native.nodes as MeasuredNode[]);
  return [
    ...clipMasks(
      [
        ...nodes
          .filter((n) => (roles.has(n.role) || nativeField(n)) && !coreDrawn(n) && n.rect[2] > 0 && n.rect[3] > 0)
          .map((n) => ({ path: n.path, id: `${n.role} ${n.path}`, rect: n.rect })),
        ...containerMasks(nodes),
      ],
      web,
    ),
    ...extra,
  ];
}

/**
 * The glyph pixels a native capture may differ in (TEXT_AA). `native` / `web`: the dumps,
 * `cfg`: TEXT_AA[platform] (null: measure only, allow nothing). `opts.byPlatformControl`: paths
 * whose box differs from Chromium's only by a platform control's size (compareTrees marks them,
 * every component of the change being 0 or exactly a nearby control's change): their glyphs are
 * judged as usual (ink, position, colour) although the box differs; nodes judged so carry
 * `platformControl`. Any other box difference still takes the node out of the allowance.
 * @returns { allow(x, y), nodes: [{ path, sel, text, smoothing, ink, inkRatio, shift: [dx, dy], colour, ok, why, platformControl? } or { path, sel, text, cut: true, ok: true, why } for one cut by the viewport], failures }
 */
export function textAA(nativePNG, webPNG, noTextPNG, scale, native, web, cfg, opts: Record<string, any> = {}) {
  validateGeometry(native, 'native');
  validateGeometry(web, 'web');
  finite(scale, 'scale');
  native = { ...native, nodes: withNativeContainers(native.nodes) };
  const byControl = opts.byPlatformControl ?? new Set();
  const A = readPNG(nativePNG),
    B = readPNG(webPNG),
    G = readPNG(noTextPNG);
  const W = Math.min(A.width, B.width, G.width),
    H = Math.min(A.height, B.height, G.height);
  const natBy = new Map<string, any>(native.nodes.map((n) => [n.path, n]));
  const roles = platformRolesFor(opts.platform ?? native?.source);
  const underPlatform = (p) => {
    for (let q = parent(p); q; q = parent(q)) if (roles.has(natBy.get(q)?.role)) return true;
    return false;
  };
  // Text nodes: leaf web elements with text, drawn by a native text view (their own node, or the
  // flow / text node whose inline content they are), with the same box as Chromium's.
  const nodes = [];
  for (const w of web.nodes) {
    // `ownText`: text directly in an element with element children; its descendants' boxes are
    // smaller, so they keep their own pixels and the element gets the rest.
    if (!(w.text || w.ownText) || !(w.rect[2] > 0 && w.rect[3] > 0) || underPlatform(w.path)) continue;
    let n = natBy.get(w.path);
    if (n && !TEXT_ROLES.has(n.role)) {
      // A box whose text is an anonymous block (a flex / grid item without an element): the
      // native text view is its `#` child.
      n = native.nodes.find((x) => x.path.startsWith(w.path + '/#') && TEXT_ROLES.has(x.role)) ?? null;
      if (!n) continue;
    } else if (n) {
      // Against where Chromium paints the box (snapped to device px, as in compareTrees).
      const x = snapEdge(w.rect[0], scale),
        y = snapEdge(w.rect[1], scale);
      const painted = w.transformed
        ? w.rect
        : [x, y, snapEdge(w.rect[0] + w.rect[2], scale) - x, snapEdge(w.rect[1] + w.rect[3], scale) - y];
      if (
        Math.max(...[0, 1, 2, 3].map((i) => Math.abs(n.rect[i] - painted[i]))) > RECT_TOLERANCE &&
        !byControl.has(w.path)
      )
        continue;
    } else {
      let q = w.path;
      do {
        q = parent(q);
        n = q ? natBy.get(q) : null;
      } while (q && !n);
      if (!n || !TEXT_ROLES.has(n.role)) continue;
    }
    const fg = hexRGBA(w.color);
    if (fg[3] === 0) continue;
    // The colours glyph pixels of this node may be a mix of (web.ts): the element's colour over
    // the background, generated text's own colour, a text shadow's colour over the background,
    // and the element's colour over a shadow (a sharp shadow just beside the glyph). Each ink
    // pixel is judged by the first pair that explains Chromium's pixel there.
    const shadows = (w.textShadowColors ?? []).map(hexRGBA).filter((c) => c[3] > 0);
    const pairs = [
      { fg },
      ...(w.pseudoColors ?? [])
        .map(hexRGBA)
        .filter((c) => c[3] > 0)
        .map((c) => ({ fg: c })),
      ...shadows.map((c) => ({ fg: c })),
      ...shadows.map((c) => ({ fg, under: c })),
    ];
    // Under translucent top layer boxes (::backdrop or dialog/modal scrims, web.ts `overlays`):
    // the background capture already has them; the glyphs are each ink color with the translucent
    // overlays composited over it (supporting both opaque and semi-transparent text colors).
    if (w.overlays?.length) {
      const ovs = w.overlays.map(hexRGBA).filter((o) => o[3] > 0);
      if (ovs.length) {
        const over = (f, o) => {
          const af = f[3] / 255;
          const ao = o[3] / 255;
          const outA = ao + af * (1 - ao);
          if (outA <= 0) return [0, 0, 0, 0];
          return [0, 1, 2].map((c) => (o[c] * ao + f[c] * af * (1 - ao)) / outA).concat(Math.round(outA * 255));
        };
        const composited = pairs.map((p) => ({
          ...p,
          fg: ovs.reduce(over, p.fg),
          ...(p.under ? { under: ovs.reduce(over, p.under) } : {}),
        }));
        pairs.unshift(...composited);
      }
    }
    const pad = Math.ceil(scale); // glyphs may overhang their box (italics, large text)
    // Only the visible part: a text node scrolled out of its list owns no pixels (and glyphs
    // overhanging a clipped box are clipped with it).
    const v = viewportRect(w, web),
      edge = w.clip ? 0 : pad;
    if (!(v[2] > 0 && v[3] > 0)) continue;
    const fx0 = Math.floor(v[0] * scale) - edge,
      fy0 = Math.floor(v[1] * scale) - edge;
    const fx1 = Math.ceil((v[0] + v[2]) * scale) + edge,
      fy1 = Math.ceil((v[1] + v[3]) * scale) + edge;
    const x0 = Math.max(0, fx0),
      y0 = Math.max(0, fy0),
      x1 = Math.min(W, fx1),
      y1 = Math.min(H, fy1);
    if (x1 <= x0 || y1 <= y0) continue;
    // Under half of the box on screen (cut by the viewport's edge): what shows is mostly glyph
    // edges, whose ink and position say nothing about the text (judged as plain pixels).
    const cut = (x1 - x0) * 2 < fx1 - fx0 || (y1 - y0) * 2 < fy1 - fy0;
    // `own`: the box without the overhang margin.
    const own = [
      x0 + (x0 > 0 ? edge : 0),
      y0 + (y0 > 0 ? edge : 0),
      x1 - (x1 < W ? edge : 0),
      y1 - (y1 < H ? edge : 0),
    ];
    // The edges the viewport cuts the box at (`cut` is refined below by where the glyphs are).
    const edges = { top: fy0 < 0, bottom: fy1 > H, left: fx0 < 0, right: fx1 > W };
    nodes.push({ w, fg, pairs, box: [x0, y0, x1, y1], own, cut, edges, area: (x1 - x0) * (y1 - y0) });
  }
  // Each pixel belongs to the smallest text box containing it, and a pixel inside a node's own
  // box (without the overhang margin) to the smallest of those: a margin claims only what no
  // box holds. A fixed pad over a list would otherwise take the edges of the rows' glyphs that
  // show beside it, far from its own glyphs (sticky's "Edge": ink moved 1.14 px on rows' AA).
  const owner = new Int32Array(W * H).fill(-1);
  const order = nodes.map((_, k) => k).sort((p, q) => nodes[q].area - nodes[p].area);
  // A box painted over a text node (`layers` in the web dump: a fixed footer over a row that
  // scrolled under it) keeps its pixels in both passes: the row's ink is only what is visible of
  // the row, not the footer's own glyphs (they are the footer's text node's).
  // Dumps saved before `layers` have `occluders`: the outermost boxes, cut whole.
  const [sx, sy] = web.scroll ?? [0, 0];
  const occluders = nodes.map((n) =>
    (n.w.layers?.flatMap((l) => layerCuts(l, web.nodes, native.nodes, n.w)) ?? n.w.occluders ?? []).map((r) => [
      Math.floor((r[0] - sx) * scale),
      Math.floor((r[1] - sy) * scale),
      Math.ceil((r[0] + r[2] - sx) * scale),
      Math.ceil((r[1] + r[3] - sy) * scale),
    ]),
  );
  const claim = (k, [x0, y0, x1, y1]) => {
    if (!(x1 > x0)) return;
    for (let y = y0; y < y1; y++) {
      const cuts = occluders[k]
        .filter((o) => y >= o[1] && y < o[3])
        .map((o) => [Math.max(x0, o[0]), Math.min(x1, o[2])])
        .filter((c) => c[1] > c[0])
        .sort((p, q) => p[0] - q[0]);
      let x = x0;
      for (const [c0, c1] of cuts) {
        if (c0 > x) owner.fill(k, y * W + x, y * W + c0);
        x = Math.max(x, c1);
      }
      if (x < x1) owner.fill(k, y * W + x, y * W + x1);
    }
  };
  for (const k of order) claim(k, nodes[k].box);
  for (const k of order) claim(k, nodes[k].own);
  // What the platform draws (a native field's value, a control: platformMasks, left out of the
  // pixel layer) is no text node's ink: a field inside a <label> is not the label's glyphs.
  for (const m of platformMasks(native, [], opts.platform, web)) {
    const [mx, my, mw, mh] = m.rect;
    const x0 = Math.max(0, Math.floor((mx - sx) * scale)),
      x1 = Math.min(W, Math.ceil((mx - sx + mw) * scale));
    const y0 = Math.max(0, Math.floor((my - sy) * scale)),
      y1 = Math.min(H, Math.ceil((my - sy + mh) * scale));
    if (x1 > x0) for (let y = y0; y < y1; y++) owner.fill(-1, y * W + x0, y * W + x1);
  }
  // Glyph ink: where Chromium's capture differs from the same page without glyphs, dilated.
  const R = cfg?.inkRadius ?? 1;
  const ink = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (owner[y * W + x] < 0) continue;
      const i = (y * B.width + x) * 4,
        j = (y * G.width + x) * 4;
      if (
        Math.max(
          Math.abs(B.data[i] - G.data[j]),
          Math.abs(B.data[i + 1] - G.data[j + 1]),
          Math.abs(B.data[i + 2] - G.data[j + 2]),
        ) > 2
      ) {
        for (let dy = -R; dy <= R; dy++)
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx,
              yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < W && yy < H && owner[yy * W + xx] === owner[y * W + x]) ink[yy * W + xx] = 1;
          }
      }
    }
  // A box cut by the viewport whose glyphs all show (a tall block with its line at the top, a
  // 900 px spacer under a 844 px viewport): no glyph ink on the edge the viewport cuts it at, so
  // its ink and position are judged as for any text; only glyphs the edge cuts are left out.
  nodes.forEach((n, k) => {
    if (!n.cut) return;
    const [x0, y0, x1, y1] = n.box,
      e = n.edges;
    const touches = (x, y) => ink[y * W + x] && owner[y * W + x] === k;
    let cutGlyph = false;
    for (let x = x0; x < x1 && !cutGlyph; x++) cutGlyph = (e.top && touches(x, y0)) || (e.bottom && touches(x, y1 - 1));
    for (let y = y0; y < y1 && !cutGlyph; y++) cutGlyph = (e.left && touches(x0, y)) || (e.right && touches(x1 - 1, y));
    if (!cutGlyph) n.cut = false;
  });
  // Coverage of `img` at a pixel: per channel, (img - bg) / (fg - bg) over the channels with
  // contrast; `bg` is the no-glyph capture, or `under` drawn over it (a shadow below the glyph).
  const coverage = (img, x, y, fg, under = null, off = null) => {
    const i = (y * img.width + x) * 4,
      j = (y * G.width + x) * 4;
    let lo = Infinity,
      hi = -Infinity,
      sum = 0,
      n = 0,
      contrast = 0;
    for (let c = 0; c < 3; c++) {
      const g = G.data[j + c] + (off ? off[c] : 0),
        bg = under ? g + ((under[c] - g) * under[3]) / 255 : g,
        f = bg + ((fg[c] - bg) * fg[3]) / 255,
        d = f - bg;
      contrast = Math.max(contrast, Math.abs(d));
      if (Math.abs(d) < MIN_CONTRAST) continue;
      const a = (img.data[i + c] - bg) / d;
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
      sum += a;
      n++;
    }
    return n ? { a: sum / n, lo, hi, contrast } : null;
  };
  const maxSpread = cfg?.maxSpread ?? 0.3;
  const onSegment = (c) => c && c.lo >= -0.15 && c.hi <= 1.15 && c.hi - c.lo <= maxSpread;
  // The colour pair of node `k` that explains Chromium's pixel (the element's colour when none does).
  const pairAt = (k, x, y) =>
    nodes[k].pairs.find((p) => onSegment(coverage(B, x, y, p.fg, p.under))) ?? nodes[k].pairs[0];
  const explains = (k, x, y) => nodes[k].pairs.some((p) => onSegment(coverage(B, x, y, p.fg, p.under)));
  // Where text boxes overlap (a line's descenders hang into the box of the line below), an ink
  // pixel belongs to the node whose colour explains Chromium's pixel, not just to the smallest
  // box: a dark name's "g" inside a grey caption's box is the name's glyph.
  for (const k of order.slice().reverse()) {
    const [x0, y0, x1, y1] = nodes[k].box;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const idx = y * W + x,
          o = owner[idx];
        if (!ink[idx] || o === k) continue;
        if (!explains(o, x, y) && explains(k, x, y)) owner[idx] = k;
      }
  }
  // The native background under a node's glyphs, where it differs from Chromium's by a level or
  // three (a translucent background blended with other rounding; within the 12/255 pixel rule):
  // per channel, the median of native - Chromium over the node's pixels away from glyphs (comparing
  // against Chromium rather than the no-glyph capture keeps blurred text under `backdrop-filter`
  // reflexive: Chromium's own low-level blur tail is not subtracted from native).
  // Native coverage is read against it, so faint text (under `opacity`) is not given or denied ink
  // by the background's rounding.
  const bgOff = nodes.map((_, k) => {
    const [x0, y0, x1, y1] = nodes[k].box,
      d = [[], [], []];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const idx = y * W + x;
        if (ink[idx] || owner[idx] !== k) continue;
        const i = (y * A.width + x) * 4,
          j = (y * B.width + x) * 4;
        for (let c = 0; c < 3; c++) d[c].push(A.data[i + c] - B.data[j + c]);
      }
    if (d[0].length < 16) return null;
    const med = (v) => {
      v.sort((p, q) => p - q);
      return v[v.length >> 1];
    };
    const off = d.map(med);
    return off.every((v) => v === 0) || off.some((v) => Math.abs(v) > PIXEL_TOLERANCES.channelThreshold) ? null : off;
  });
  const stats = nodes.map(() => ({ inkN: 0, inkW: 0, xn: 0, yn: 0, xw: 0, yw: 0, px: 0, offSegment: 0, contrast: 0 }));
  const okPx = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!ink[idx]) continue;
      const k = owner[idx],
        s = stats[k];
      const p = pairAt(k, x, y);
      const cn = coverage(A, x, y, p.fg, p.under, bgOff[k]),
        cw = coverage(B, x, y, p.fg, p.under);
      if (!cn || !cw) continue;
      const an = Math.max(0, Math.min(1, cn.a)),
        aw = Math.max(0, Math.min(1, cw.a));
      s.contrast = Math.max(s.contrast, cw.contrast);
      s.inkN += an;
      s.inkW += aw;
      s.xn += an * x;
      s.yn += an * y;
      s.xw += aw * x;
      s.yw += aw * y;
      if (an > 0.25 || aw > 0.25) {
        s.px++;
        if (!onSegment(cn)) s.offSegment++;
      }
      if (onSegment(cn)) okPx[idx] = 1;
    }
  const out = [],
    failures = [];
  const disallow = (k) => {
    for (let y = nodes[k].box[1]; y < nodes[k].box[3]; y++)
      for (let x = nodes[k].box[0]; x < nodes[k].box[2]; x++) if (owner[y * W + x] === k) okPx[y * W + x] = 0;
  };
  nodes.forEach(({ w, cut }, k) => {
    const s = stats[k];
    // (Almost) no glyph ink with contrast: nothing to judge, so no allowance either.
    if (s.inkW < 4) {
      disallow(k);
      return;
    }
    // Cut by the viewport's edge (under half on screen): its exact ink ratio and centroid are not
    // judged (what shows is mostly glyph edges), but native MUST still draw real ink in the text
    // colour (at least max(1 px, 25% of Chromium's visible ink) and valid colour mix) — otherwise
    // missing or invisible text would be silently forgiven as textAA.
    if (cut) {
      const inkRatio = s.inkN / s.inkW;
      const colour = s.px ? s.offSegment / s.px : 0;
      const minNativeInk = Math.max(1, s.inkW * 0.25);
      const why = [];
      if (cfg) {
        if (!(s.inkN >= minNativeInk))
          why.push(
            `cut text missing ink: native ${s.inkN.toFixed(1)} vs Chromium ${s.inkW.toFixed(1)} ` +
              `(×${inkRatio.toFixed(3)} < 0.25)`,
          );
        if (colour > 0.05)
          why.push(`${(colour * 100).toFixed(0)}% of glyph pixels are not a mix of the text colour and the background`);
      }
      const node = {
        path: w.path,
        sel: w.sel,
        text: (w.text || w.ownText).slice(0, 40),
        cut: true,
        ink: +s.inkW.toFixed(1),
        nativeInk: +s.inkN.toFixed(1),
        inkRatio: +inkRatio.toFixed(4),
        colour: +colour.toFixed(3),
        ok: !!cfg && !why.length,
        why,
      };
      out.push(node);
      if (cfg && why.length) failures.push(node);
      if (!node.ok) disallow(k);
      return;
    }
    // Faint text (light on light, under `opacity`: under LOW_CONTRAST levels between the glyph
    // colour and its background): a level of rounding is several percent of a pixel's coverage,
    // so its ink and position are noise (dark st-in "z 10, opacity", #f4eee8 on #d7f5dd at 0.95:
    // 27 levels, ink ×1.06, moved 0.44 px with no pixel over the 12/255 rule). Not judged on ink,
    // no allowance: its pixels are judged as any other pixel.
    if (s.contrast < LOW_CONTRAST) {
      disallow(k);
      out.push({
        path: w.path,
        sel: w.sel,
        text: (w.text || w.ownText).slice(0, 40),
        lowContrast: +s.contrast.toFixed(0),
        ok: true,
        why: [],
      });
      return;
    }
    const smoothing = { 'subpixel-antialiased': 'auto' }[w.smoothing] ?? w.smoothing ?? 'auto';
    const inkRatio = s.inkN / s.inkW;
    const shift =
      s.inkN > 0
        ? [(s.xn / s.inkN - s.xw / s.inkW) / scale, (s.yn / s.inkN - s.yw / s.inkW) / scale]
        : [Infinity, Infinity];
    const colour = s.px ? s.offSegment / s.px : 0;
    const why = [];
    if (cfg) {
      const band = cfg.inkRatio[smoothing] ?? cfg.inkRatio.auto;
      // `cfg.inkOverride` (path -> ink ratio): the ink measured against another reference raster
      // (the Android WebView, cell.ts); position and colour stay this reference's.
      const over = cfg.inkOverride?.get(w.path);
      const ink = over ?? inkRatio;
      if (!(ink >= band[0] && ink <= band[1]))
        why.push(
          `ink ×${ink.toFixed(3)} outside [${band.join(', ')}] (${smoothing}${over !== undefined ? `, against ${cfg.inkLabel}` : ''})`,
        );
      if (!(Math.abs(shift[0]) <= cfg.maxShift[0] && Math.abs(shift[1]) <= cfg.maxShift[1]))
        why.push(`ink moved ${shift.map((v) => v.toFixed(2)).join(', ')} CSS px (> ${cfg.maxShift.join(', ')})`);
      if (colour > 0.05)
        why.push(`${(colour * 100).toFixed(0)}% of glyph pixels are not a mix of the text colour and the background`);
    }
    const node: Record<string, any> = {
      path: w.path,
      sel: w.sel,
      text: (w.text || w.ownText).slice(0, 40),
      smoothing,
      ink: +s.inkW.toFixed(1),
      inkRatio: +inkRatio.toFixed(4),
      ...(cfg?.inkOverride?.has(w.path) ? { inkRatioReference: +cfg.inkOverride.get(w.path).toFixed(4) } : {}),
      shift: shift.map((v) => +v.toFixed(3)),
      colour: +colour.toFixed(3),
      ok: !!cfg && !why.length,
      why,
    };
    if (byControl.has(w.path)) node.platformControl = true;
    out.push(node);
    if (cfg && why.length) failures.push(node);
    if (!node.ok) disallow(k);
  });
  // On the pixels of a text that a box blurs (web.ts `blurred`), no anti-aliasing is allowed, except for the `letters` of
  // a text on that box, and LETTER_ROOM around them for a host that draws them a little beside. Letters that are not judged
  // here (generated text, the value of a field) are blurred as well; where the platform draws the field, its mask
  // (platformMasks) still hides them. The checks above stay: the pixels alone do not show letters that a strong
  // blur leaves only a few levels from their background.
  const noted = (key: 'blurred' | 'letters', by = 0) => {
    const at = new Uint8Array(okPx.length);
    for (const w of web.nodes) {
      if (!w[key]) continue;
      const [left, top, width, bytes] = w[key];
      for (const [i, set] of inflateSync(Buffer.from(bytes, 'base64')).entries()) {
        if (!set) continue;
        const [x, y] = [left + (i % width), top + Math.floor(i / width)];
        for (let py = Math.max(0, y - by); py <= Math.min(H - 1, y + by); py++)
          at.fill(1, py * W + Math.max(0, x - by), py * W + Math.min(W, x + by + 1));
      }
    }
    return at;
  };
  if (web.nodes.some((w) => w.blurred)) {
    const blurred = noted('blurred');
    const over = noted('letters', Math.ceil(LETTER_ROOM * scale));
    for (let i = 0; i < okPx.length; i++) {
      if (!okPx[i] || !blurred[i] || over[i]) continue;
      const { w } = nodes[owner[i]];
      if (w.blurred || w.letters) okPx[i] = 0;
    }
  }
  return { allow: (x, y) => x < W && y < H && okPx[y * W + x] === 1, nodes: out, failures };
}

const readPNG = (f) => PNG.sync.read(readFileSync(f));

/** Whether the reference backgrounds agree below an element's WebView glyphs. The existing
 * background threshold applies there. The full pixel comparison still judges borders and fill. */
export function sameGlyphBackground(desktopNoText, webviewNoText, webview, scale, web) {
  const A = readPNG(desktopNoText),
    B = readPNG(webviewNoText),
    ink = readPNG(webview);
  const width = Math.min(A.width, B.width, ink.width),
    height = Math.min(A.height, B.height, ink.height);
  const rects = new Map<string, any>(web.nodes.map((n) => [n.path, n.rect]));
  const [sx, sy] = web.scroll ?? [0, 0];
  const delta = (a, b, x, y) => {
    const i = (y * a.width + x) * 4,
      j = (y * b.width + x) * 4;
    return Math.max(
      Math.abs(a.data[i] - b.data[j]),
      Math.abs(a.data[i + 1] - b.data[j + 1]),
      Math.abs(a.data[i + 2] - b.data[j + 2]),
    );
  };
  return (path) => {
    const r = rects.get(path);
    if (!r) return false;
    const [x, y, w, h] = r;
    const x0 = Math.max(0, Math.floor((x - sx) * scale)),
      y0 = Math.max(0, Math.floor((y - sy) * scale));
    const x1 = Math.min(width, Math.ceil((x - sx + w) * scale)),
      y1 = Math.min(height, Math.ceil((y - sy + h) * scale));
    let glyphs = 0,
      bad = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        if (delta(ink, B, x, y) <= 2) continue;
        glyphs++;
        if (delta(A, B, x, y) > 8) bad++;
      }
    return glyphs > 0 && bad / glyphs <= 0.02;
  };
}

/** Platform masks (native document rects) moved into the viewport capture by the page's scroll. */
export function shiftMasks(masks, scroll) {
  if (!masks || !scroll || (!scroll[0] && !scroll[1])) return masks;
  return masks.map((m) => ({ ...m, rect: [m.rect[0] - scroll[0], m.rect[1] - scroll[1], m.rect[2], m.rect[3]] }));
}

/**
 * Pixels: viewport PNG (native) vs viewport PNG (Chromium), same CSS size and scale. Document
 * rects are read in the viewport capture by `viewportRect` (the page's scroll offset); masks come
 * from native document rects and are moved the same way (`shiftMasks`).
 */
export function comparePixelsAttributed(
  nativePNG,
  webPNG,
  diffPNG,
  scale,
  native,
  web,
  masks,
  tol = PIXEL_TOLERANCES,
  text = null,
  opts: Record<string, any> = {},
): Record<string, any> {
  finite(scale, 'scale');
  for (const mask of masks) vector(mask.rect, 'mask.rect');
  // `comparePixels` adds 2 device px around a mask. An `exact` side ends where it says.
  masks = (shiftMasks(masks, web?.scroll) ?? []).map((m) => withoutMargin(m, 2 / scale));
  const p = comparePixels(
    nativePNG,
    webPNG,
    diffPNG,
    scale,
    { ...tol, ...(text ? { textAllow: text.allow } : {}), imageAllow: imageAllowance(web, scale) },
    masks,
  );
  if (!(p.pixels > 0)) {
    if (opts?.platformUI === 'swiftUI') {
      // Everything is SwiftUI platform UI: nothing left to compare across platforms;
      // platformChecks enforces a per-device baseline instead.
      return { ...p, ok: true, fullyMasked: true, diffRatio: 0, nodesHit: [], unattributed: 0 };
    }
    return {
      ...p,
      ok: false,
      fullyMasked: true,
      reason: 'viewport fully masked without platformUI baseline',
      diffRatio: 0,
      nodesHit: [],
      unattributed: 0,
    };
  }
  // Attribute red (differing) pixels of the diff image to the deepest node containing them.
  const img = PNG.sync.read(readFileSync(diffPNG));
  // Visible parts only: a node scrolled out of its container does not own what is drawn there.
  const nodes = (web?.nodes ?? [])
    .map((n) => ({ n, v: viewportRect(n, web) }))
    .filter(({ v }) => v[2] > 0 && v[3] > 0)
    .map(({ n, v }) => ({
      n,
      depth: n.path.split('/').length,
      x0: v[0] * scale,
      y0: v[1] * scale,
      x1: (v[0] + v[2]) * scale,
      y1: (v[1] + v[3]) * scale,
    }))
    .sort((a, b) => b.depth - a.depth);
  const counts = new Map();
  let unattributed = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (!(img.data[i] === 230 && img.data[i + 1] === 0 && img.data[i + 2] === 40)) continue;
      const hit = nodes.find((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1);
      if (!hit) {
        unattributed++;
        continue;
      }
      counts.set(hit.n.path, (counts.get(hit.n.path) ?? 0) + 1);
    }
  }
  const byPath = new Map<string, any>((web?.nodes ?? []).map((n) => [n.path, n]));
  const nodesHit = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([path, px]) => ({ path, sel: byPath.get(path)?.sel, text: (byPath.get(path)?.text ?? '').slice(0, 40), px }));
  const textFailures = text?.failures ?? [];
  return {
    ...p,
    ok: p.ok && !textFailures.length,
    nodesHit,
    unattributed,
    text: text && { nodes: text.nodes, failures: textFailures },
  };
}

/**
 * Platform controls keep their platform size (the principle: platform UI as the platform draws it,
 * everything else the same), so a control taller than Chromium's moves the content after it. The
 * structure layer accepts those boxes (`byPlatformControl`); this lets the pixel layer judge their
 * drawing where it is: the native capture and dump are mapped into Chromium's layout, node by
 * node, before the pixel and text comparison.
 *
 * Applied only when a platform control's box differs in size and the structure layer found
 * nothing else (`tr.ok`): then every box that differs does so because of a control, and its
 * pixels are taken from where native drew it. Per device pixel of Chromium's capture, the deepest
 * node containing it gives the native pixel: the same offset in the node's native box when the two
 * boxes have the same size; for a box a control resized, its edges (borders, corners) map edge to
 * edge and its middle follows its children (`map` below). Pixels outside every moved box map to
 * themselves; a pixel whose native counterpart is outside the capture takes Chromium's (`webPNG`).
 * @returns null when not applied, else { png (path of the mapped native capture), tree (the native
 *   dump with the moved boxes where the mapped capture shows them), masks (the controls' native
 *   boxes, moved with their parents), nodes (boxes that moved or were resized),
 *   controls (controls whose size differs) }
 */
export function controlShift(nativePNG, native, web, tr, scale, outPNG, webPNG = null) {
  if (!native || !web || !tr?.ok) return null;
  validateGeometry(native, 'native');
  validateGeometry(web, 'web');
  finite(scale, 'scale');
  const sized = tr.rects.filter((r) => r.platform && (r.native[2] !== r.web[2] || r.native[3] !== r.web[3]));
  if (!sized.length) return null;
  const nat = new Map<string, any>(native.nodes.map((n) => [n.path, n]));
  const [sx, sy] = web.scroll ?? [0, 0];
  const dev = (r) => [(r[0] - sx) * scale, (r[1] - sy) * scale, r[2] * scale, r[3] * scale];
  // Boxes that moved or were resized, with their native counterpart (deepest first).
  const pairs = [];
  for (const w of web.nodes) {
    const n = nat.get(w.path);
    if (!n || !(w.rect[2] > 0 && w.rect[3] > 0) || !(n.rect[2] > 0 && n.rect[3] > 0)) continue;
    pairs.push({
      path: w.path,
      depth: w.path.split('/').length,
      w: dev(w.rect),
      n: dev(n.rect),
      moved: w.rect.some((v, i) => Math.abs(v - n.rect[i]) * scale >= 1),
    });
  }
  // A pixel takes the mapping of the deepest box containing it; a box that did not move inside one
  // that did still maps to itself, so every box counts, but only pixels under a moved box differ.
  const moved = pairs.filter((p) => p.moved);
  if (!moved.length) return null;
  for (const p of pairs) p.remap = p.moved || moved.some((m) => m.path.startsWith(p.path + '/'));
  const remapped = pairs.filter((p) => p.remap);
  const relevant = pairs
    .filter((p) => p.remap || remapped.some((m) => p.path.startsWith(m.path + '/')))
    .sort((a, b) => b.depth - a.depth);
  const src = PNG.sync.read(readFileSync(nativePNG));
  const ref = webPNG ? PNG.sync.read(readFileSync(webPNG)) : null;
  const out = new PNG({ width: src.width, height: src.height });
  src.data.copy(out.data);
  // Per moved box and axis, a piecewise map from Chromium's coordinate to native's, anchored at the
  // box's edges and its children's edges: a gap between two children keeps the offset of the child
  // before it (flow content after a taller control moves by the control's change, the gaps with
  // it), and the box's own edges (borders, padding, corners) map edge to edge. A box without
  // children maps its two edges (a translation, or for a resized box its start / end halves).
  const parentOf = (path) => path.split('/').slice(0, -1).join('/');
  const kids = new Map();
  for (const p of pairs) {
    const k = parentOf(p.path);
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k).push(p);
  }
  const anchorsOf = (p, i) => {
    const edges = [
      [p.w[i], p.n[i]],
      [p.w[i] + p.w[i + 2], p.n[i] + p.n[i + 2]],
    ];
    for (const c of kids.get(p.path) ?? []) edges.push([c.w[i], c.n[i]], [c.w[i] + c.w[i + 2], c.n[i] + c.n[i + 2]]);
    edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    // Kept monotonic (children side by side give the same span twice).
    const out = [];
    for (const e of edges) {
      const last = out[out.length - 1];
      if (last && (e[0] - last[0] < 0.5 || e[1] < last[1])) continue;
      out.push(e);
    }
    return out;
  };
  // Whole device px: a box the core snapped (418) where Chromium has 417.5 is not moved; only a
  // control's change (whole px) is.
  // Against where Chromium paints the edge (snapped to device px, as compareTrees and textAA).
  const off = (e) => {
    const d = e[1] - Math.floor(Math.round(e[0] * 64) / 64 + 0.5);
    return Math.abs(d) < 1 ? 0 : Math.round(d);
  };
  const map = (a, t) => {
    // A box without children (a label a wider switch narrowed): moved with its start, as its
    // text runs from the start (mapping its end too would draw its last glyphs twice).
    if (a.length === 2) return t + off(a[0]);
    let k = 0;
    while (k < a.length - 2 && t >= a[k + 1][0]) k++;
    const w0 = a[k][0],
      w1 = a[k + 1][0];
    const n0 = w0 + off(a[k]),
      n1 = w1 + off(a[k + 1]);
    // When an interior gap shrank on native (e.g. justify-content: space-between next to a wider
    // right-aligned control), a constant offset `t + off(a[k])` would overshoot `n1` and bleed
    // into the shifted child's pixels. Map proportionally within the shrunk interval `[n0, n1)` so
    // gap pixels stay strictly inside the gap.
    if (n1 - n0 < w1 - w0 && w1 > w0) {
      if (n1 <= n0) return Math.max(a[0][1], n1 - 1);
      const frac = Math.min(Math.max((t - w0) / (w1 - w0), 0), 1 - 1e-6);
      return n0 + Math.floor(frac * (n1 - n0));
    }
    // Between two anchors the offset of the first one (a gap after a child moves with it);
    // the box's end region keeps the end's offset.
    if (k === a.length - 2 && t >= w1 - (w1 - w0) / 2 && a.length > 2) return t + off(a[k + 1]);
    return t + off(a[k]);
  };
  const dominantRgb = (img, includeIndex) => {
    const counts = new Map();
    const sumR = new Map();
    const sumG = new Map();
    const sumB = new Map();
    let bestKey = -1,
      bestCount = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const idx = y * img.width + x;
        if (!includeIndex(idx)) continue;
        const i = idx * 4;
        const r = img.data[i],
          g = img.data[i + 1],
          b = img.data[i + 2];
        const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        sumR.set(key, (sumR.get(key) ?? 0) + r);
        sumG.set(key, (sumG.get(key) ?? 0) + g);
        sumB.set(key, (sumB.get(key) ?? 0) + b);
        if (next > bestCount) {
          bestCount = next;
          bestKey = key;
        }
      }
    }
    if (bestKey < 0 || bestCount === 0) return null;
    return [
      Math.round(sumR.get(bestKey) / bestCount),
      Math.round(sumG.get(bestKey) / bestCount),
      Math.round(sumB.get(bestKey) / bestCount),
    ];
  };
  for (const p of relevant) if (p.remap) p.ax = [anchorsOf(p, 0), anchorsOf(p, 1)];
  const copiedMask = new Uint8Array(out.width * out.height);
  const copiedIndices = [];
  const copiedRows = new Set();
  let minCopiedY = Infinity,
    maxCopiedY = -1;
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const p = relevant.find((b) => x >= b.w[0] && x < b.w[0] + b.w[2] && y >= b.w[1] && y < b.w[1] + b.w[3]);
      if (!p || !p.remap) continue;
      const nx = Math.round(map(p.ax[0], x));
      const ny = Math.round(map(p.ax[1], y));
      const idx = y * out.width + x;
      const i = idx * 4;
      // Native drew it outside its capture (pushed below the viewport by a taller control):
      // record the copied region and verify below that it holds only empty background padding,
      // never real non-background content.
      if (nx < 0 || ny < 0 || nx >= src.width || ny >= src.height) {
        copiedMask[idx] = 1;
        copiedIndices.push(idx);
        copiedRows.add(y);
        if (y < minCopiedY) minCopiedY = y;
        if (y > maxCopiedY) maxCopiedY = y;
        if (!ref) out.data.fill(0, i, i + 4);
        continue;
      }
      const j = (ny * src.width + nx) * 4;
      for (let c = 0; c < 4; c++) out.data[i + c] = src.data[j + c];
    }
  }
  const copiedPixels = ref ? copiedIndices.length : 0;
  const copiedHeight = ref ? +(copiedRows.size / scale).toFixed(3) : 0;
  const copiedBand =
    ref && copiedRows.size > 0 ? [+(minCopiedY / scale).toFixed(3), +((maxCopiedY + 1) / scale).toFixed(3)] : null;
  let copiedContentPixels = 0;
  if (ref && copiedIndices.length > 0) {
    const uncopiedBg = dominantRgb(ref, (idx) => copiedMask[idx] === 0);
    const copiedBg = dominantRgb(ref, (idx) => copiedMask[idx] === 1);
    const rgbDelta = (i, bg) =>
      Math.max(Math.abs(ref.data[i] - bg[0]), Math.abs(ref.data[i + 1] - bg[1]), Math.abs(ref.data[i + 2] - bg[2]));
    if (!uncopiedBg || !copiedBg) {
      copiedContentPixels = copiedIndices.length;
    } else {
      for (const idx of copiedIndices) {
        const i = idx * 4;
        if (
          rgbDelta(i, uncopiedBg) > PIXEL_TOLERANCES.channelThreshold ||
          rgbDelta(i, copiedBg) > PIXEL_TOLERANCES.channelThreshold
        ) {
          copiedContentPixels++;
        }
      }
    }
    if (copiedContentPixels === 0) {
      // Pure background padding only: safe to copy Chromium's background.
      for (const idx of copiedIndices) {
        const i = idx * 4;
        for (let c = 0; c < 4; c++) out.data[i + c] = ref.data[i + c];
      }
    } else {
      // Fail closed: do NOT copy Chromium's real content pixels into the aligned native PNG.
      const fill = uncopiedBg ?? [0, 0, 0];
      for (const idx of copiedIndices) {
        const i = idx * 4;
        out.data[i] = fill[0];
        out.data[i + 1] = fill[1];
        out.data[i + 2] = fill[2];
        out.data[i + 3] = 255;
      }
    }
  }
  writeFileSync(outPNG, PNG.sync.write(out));
  const webRect = new Map(web.nodes.map((n) => [n.path, n.rect]));
  // The dump in the mapped capture's coordinates: a moved box keeps its own native rect, less the
  // whole device px it was moved by (so its sub-pixel place, which the text allowance reads, stays
  // the native one); every other box is where native drew it.
  const shifted = new Map(
    relevant
      .filter((p) => p.moved)
      .map((p) => [p.path, [off([p.w[0], p.n[0]]) / scale, off([p.w[1], p.n[1]]) / scale]]),
  );
  const tree = {
    ...native,
    nodes: native.nodes.map((n) => {
      const o = shifted.get(n.path);
      return o ? { ...n, rect: [n.rect[0] - o[0], n.rect[1] - o[1], n.rect[2], n.rect[3]] } : n;
    }),
  };
  // A control drawn at its platform size covers more (or other) pixels than Chromium's box: its
  // mask is the union of Chromium's box and the native box moved with its parent (CSS px,
  // document coordinates, as platformMasks).
  const nativeSize = sized
    .map((r) => {
      const n = nat.get(r.path)?.rect,
        w = webRect.get(r.path),
        pn = nat.get(parentOf(r.path))?.rect,
        pw = webRect.get(parentOf(r.path));
      if (!n || !w) return null;
      const [ox, oy] = pn && pw ? [pn[0] - pw[0], pn[1] - pw[1]] : [0, 0];
      const x0 = Math.min(w[0], n[0] - ox),
        y0 = Math.min(w[1], n[1] - oy);
      const x1 = Math.max(w[0] + w[2], n[0] - ox + n[2]),
        y1 = Math.max(w[1] + w[3], n[1] - oy + n[3]);
      return { path: r.path, id: `control (native size) ${r.path}`, rect: [x0, y0, x1 - x0, y1 - y0] };
    })
    .filter(Boolean);
  const masks = clipMasks(nativeSize, web);
  const ok = copiedContentPixels === 0;
  const reason = ok
    ? null
    : `controlShift copied ${copiedHeight} CSS px (${copiedPixels} px) from Chromium containing ${copiedContentPixels} non-background content pixel(s)`;
  return {
    png: outPNG,
    tree,
    masks,
    nodes: moved.length,
    controls: sized.length,
    copiedHeight,
    copiedPixels,
    copiedContentPixels,
    copiedBand,
    ok,
    ...(reason ? { reason } : {}),
  };
}

/** The image allowance: device pixels inside the box of an element Chromium draws an
 *  image in (`<img>`, a `<video>`'s poster, `background-image: url()`; `image` in the web
 *  dump). Null without any. */
export function imageAllowance(web, scale) {
  const boxes = (web?.nodes ?? [])
    .filter((n) => n.image && n.rect[2] > 0 && n.rect[3] > 0)
    .map((n) => {
      const [sx, sy] = web.scroll ?? [0, 0],
        r = [n.rect[0] - sx, n.rect[1] - sy, n.rect[2], n.rect[3]];
      return [r[0] * scale, r[1] * scale, (r[0] + r[2]) * scale, (r[1] + r[3]) * scale];
    });
  if (!boxes.length) return null;
  return (x, y) => boxes.some((b) => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]);
}

/** Snapshot frame vs hydrated screen of the same native host (a flicker at hydration): exact
 *  (2/255 per channel, no anti-aliasing allowance, as tests/e2e/flicker), attributed to nodes.
 *  Per-tile limit is 0.4% of a 32 px tile (1/10 of PIXEL_TOLERANCES.maxTileDiffRatio, matching
 *  the 1/10 global ratio 0.0001 vs 0.001) so a localized hydration flicker cannot hide inside a
 *  large viewport's global pixel budget. */
export const FLICKER_TOLERANCES = {
  ...DEFAULTS,
  channelThreshold: 2,
  neighborRadius: 0,
  blurRadius: 0,
  edges: 'none',
  maxDiffRatio: 0.0001,
  tileSize: 32,
  maxTileDiffRatio: 0.004,
};
export function compareFlicker(snapshotPNG, hydratedPNG, diffPNG, scale, web) {
  const p = comparePixelsAttributed(snapshotPNG, hydratedPNG, diffPNG, scale, null, web, [], FLICKER_TOLERANCES);
  return {
    ok: p.ok,
    diffPixels: p.diffPixels,
    diffRatio: p.diffRatio,
    worstTile: p.worstTile,
    nodesHit: p.nodesHit,
  };
}

export function describe(r) {
  const out = (r.notCompared ?? []).map((field) => 'not compared, measure again: ' + field);
  for (const s of r.shape.slice(0, 5))
    out.push(`shape ${s.path} ${s.sel ?? ''}: ${s.kind} (native ${s.native ?? '—'}, web ${s.web ?? '—'})`);
  for (const x of r.notShown.slice(0, 5))
    out.push(`Chromium shows no such box: ${x.sel ?? x.path} (${x.tag}, ${x.role}): native ${fmt(x.native)}`);
  for (const x of r.notOnNative.slice(0, 5))
    out.push(
      `native shows no such control: ${x.sel ?? x.path} (${x.tag}, ${x.role}): native ${fmt(x.native)} chromium ${fmt(x.web)}`,
    );
  for (const x of r.rects.filter(isRectDifference).slice(0, 8))
    out.push(
      `rect ${x.sel ?? x.path} ${x.props.join('/')}: native ${fmt(x.native)} chromium ${fmt(x.web)}` +
        `${x.contains ? ' (contains a differing node)' : ''}${x.misplaced ? ' (platform control in the wrong place)' : ''}`,
    );
  for (const x of r.paint.slice(0, 8))
    out.push(`paint ${x.sel ?? x.path} ${x.prop}: native ${x.native} chromium ${x.web}`);
  for (const x of r.fonts.slice(0, 3))
    out.push(`font ${x.sel ?? x.path} (${x.side}): ${x.font} instead of ${FONT_FAMILY}`);
  return out;
}

// --selftest: the comparator alone, on synthetic dumps.
if (process.argv[1]?.endsWith('compare.ts') && process.argv.includes('--selftest')) {
  const node = (path, tag, rect, extra = {}) => ({
    path,
    tag,
    rect,
    role: 'box',
    color: '#000000ff',
    background: '#00000000',
    fontSize: 16,
    fontWeight: 400,
    lines: 'text' in extra && extra.text ? 1 : null,
    ...extra,
  });
  const web = {
    document: [100, 100],
    nodes: [
      node('0', 'div', [0, 0, 100, 100], { sel: 'div.a' }),
      node('0/0', 'p', [10, 10, 80, 20], { sel: 'p.b', text: 'x', lines: 1 }),
      node('0/1', 'p', [10, 30, 80, 20], { sel: 'p.c', text: 'y', lines: 1 }),
    ],
  };
  const same = structuredClone(web);
  const pad = structuredClone(web);
  pad.nodes[1].rect = [11, 10, 79, 20];
  pad.nodes[2].rect = [10, 30, 80, 20];
  const shift = structuredClone(web);
  shift.nodes[0].rect = [0, 5, 100, 100];
  shift.nodes[1].rect = [10, 15, 80, 20];
  shift.nodes[2].rect = [10, 35, 80, 20];
  const dark = structuredClone(web);
  dark.nodes[2].color = '#ff0000ff';
  const wrap = structuredClone(web);
  wrap.nodes[1].rect = [10, 10, 80, 40];
  wrap.nodes[1].lines = 2;
  wrap.nodes[2].rect = [10, 50, 80, 20];
  // Both renderers can emit class-less spans for nested Text.
  const textWeb = (parentSel) => ({
    document: [100, 100],
    nodes: [
      node('0', 'span', [0, 0, 100, 20], { sel: parentSel }),
      node('0/0', 'span', [10, 0, 30, 20], { sel: parentSel + ' > span', text: 'x' }),
    ],
  });
  const textNative = {
    document: [100, 100],
    nodes: [node('0', 'bake-text', [0, 0, 100, 20]), node('0/0', 'bake-text', [10, 0, 30, 20], { text: 'x' })],
  };
  const checks = [
    ['nested Text: bake-text is the web inline span', compareTrees(textNative, textWeb('span.bake-text')).ok === true],
    [
      'a class-less span under a View matches Text but rejects Image',
      (() => {
        const w = {
          document: [100, 100],
          nodes: [
            node('0', 'div', [0, 0, 100, 20], { sel: 'div.bake-view' }),
            node('0/0', 'span', [10, 0, 30, 20], { sel: 'div.bake-view > span', text: 'x' }),
          ],
        };
        const n = structuredClone(textNative);
        n.nodes[0].tag = 'bake-container';
        if (!compareTrees(n, w).ok) return false;
        n.nodes[1].tag = 'bake-image';
        const r = compareTrees(n, w);
        return r.shape.length === 1 && r.shape[0].path === '0/0' && r.shape[0].kind === 'different element';
      })(),
    ],
    ['identical', compareTrees(same, web).ok === true],
    [
      '1px padding → one cause at p.b',
      (() => {
        const r = compareTrees(pad, web);
        return !r.ok && r.rects.length === 1 && r.rects[0].sel === 'p.b';
      })(),
    ],
    [
      'ancestor shift → one cause, two cascades',
      (() => {
        const r = compareTrees(shift, web);
        return r.rects.length === 1 && r.rects[0].sel === 'div.a' && r.cascades === 2;
      })(),
    ],
    [
      'colour → paint at p.c',
      (() => {
        const r = compareTrees(dark, web);
        return r.paint.length === 1 && r.paint[0].sel === 'p.c' && r.paint[0].prop === 'color';
      })(),
    ],
    [
      'line break → rect + line count at p.b, p.c carried by its sibling',
      (() => {
        const r = compareTrees(wrap, web);
        return (
          r.rects[0]?.sel === 'p.b' &&
          !r.rects.some((x) => x.sel === 'p.c') &&
          r.paint.some((x) => x.prop === 'line count')
        );
      })(),
    ],
  ];
  // A label next to a platform switch: shrunk by the switch's extra width is by design, one more
  // pixel is not.
  const sw = (lw) => ({
    document: [100, 100],
    nodes: [
      node('0', 'label', [0, 0, 100, 20], { sel: 'label' }),
      node('0/0', 'span', [0, 0, lw, 20], { sel: 'span.l', text: 't', lines: 1 }),
      node('0/1', 'input', [lw, 0, 100 - lw, 20], { sel: 'input', role: 'control' }),
    ],
  });
  const webSw = sw(87);
  // Pixel snapping: a view painted where Chromium paints it (snapped to device px) matches
  // Chromium's unsnapped rect; one device px further does not.
  const webHalf = {
    document: [100, 100],
    nodes: [node('0', 'div', [0, 0, 100, 100]), node('0/0', 'p', [10.5, 10.4, 8.64, 20.5], { sel: 'p.h' })],
  };
  const natHalf = (r) => {
    const n = structuredClone(webHalf);
    n.nodes[1].rect = r;
    return n;
  };
  checks.push([
    'view snapped to device px at 1x (Chromium paints it there)',
    compareTrees(natHalf([11, 10, 8, 21]), webHalf, { scale: 1 }).ok === true,
  ]);
  checks.push([
    'view snapped at 3x',
    compareTrees(natHalf([10.666667, 10.333333, 8.333333, 20.666667]), webHalf, { scale: 3 }).ok === true,
  ]);
  checks.push([
    '1 device px off the snapped rect (reported)',
    compareTrees(natHalf([12, 10, 8, 21]), webHalf, { scale: 1 }).ok === false,
  ]);
  // A native view (bake-<name>, role nativeView): its box is a platform mask, its pixels are not compared.
  checks.push([
    'a native view box is masked',
    platformMasks({ nodes: [node('0', 'bake-video', [0, 0, 320, 180], { role: 'nativeView' })] })
      .map((m) => m.id)
      .join() === 'nativeView 0',
  ]);
  // A native text field (role input) is drawn by the platform: masked inside its own rect.
  checks.push([
    'a native text field is masked inside its rect',
    platformMasks({ nodes: [node('0', 'input', [10, 20, 200, 36], { role: 'input' })] })
      .map((m) => m.id + ' ' + m.rect.join(','))
      .join() === 'input 0 10,20,200,36',
  ]);
  checks.push([
    'a <video> box (its poster frame) is compared, not masked',
    platformMasks({ nodes: [node('0', 'video', [0, 0, 300, 150], { role: 'nativeView' })] }).length === 0,
  ]);
  checks.push([
    'a canvas frame participates in the pixel comparison',
    platformMasks({ nodes: [node('0', 'canvas', [16, 180, 358, 358], { role: 'nativeView' })] }).length === 0,
  ]);
  checks.push([
    'CSS-drawn modal/sheet nodes are never masked as platform UI',
    !PLATFORM_ROLES.has('sheet') &&
      platformMasks({
        nodes: [
          node('0', 'bake-modal', [0, 0, 390, 844], { role: 'box' }),
          node('1', 'dialog', [0, 0, 390, 844], { role: 'sheet' }),
        ],
      }).length === 0,
  ]);
  checks.push([
    'header role is masked only on iOS and Android, never on macOS or Windows GPUI',
    !PLATFORM_ROLES.has('header') &&
      platformMasks({ nodes: [node('0', 'bake-header', [0, 0, 390, 56], { role: 'header' })] }, [], 'macos').length ===
        0 &&
      platformMasks({ nodes: [node('0', 'bake-header', [0, 0, 390, 56], { role: 'header' })] }, [], 'windows')
        .length === 0 &&
      platformMasks({ nodes: [node('0', 'bake-header', [0, 0, 390, 56], { role: 'header' })] }, [], 'ios').length ===
        1 &&
      platformMasks({ nodes: [node('0', 'bake-header', [0, 0, 390, 56], { role: 'header' })] }, [], 'android')
        .length === 1,
  ]);
  const barDump = (y, os = '26.4') => ({
    os,
    navigationBar: { frame: [0, 62, 402, 54] },
    viewportInWindow: [0, 116, 402, 724],
    contentOffset: [0, y],
  });
  checks.push([
    'the scroll edge band under the bar is masked on scrolled iOS 26+ only (4 pt)',
    SCROLL_EDGE_PT === 4 &&
      scrollEdgeMask(barDump(126, '26.4'), [0, 126], 402, 'ios')[0]?.rect.join() === `0,126,402,${SCROLL_EDGE_PT}` &&
      scrollEdgeMask(barDump(126, '18.5'), [0, 126], 402, 'ios').length === 0 &&
      scrollEdgeMask(barDump(126, ''), [0, 126], 402, 'ios').length === 0 &&
      scrollEdgeMask(barDump(126, '26.4'), [0, 126], 402, 'android').length === 0 &&
      scrollEdgeMask(barDump(126, '26.4'), [0, 126], 402, 'mac').length === 0 &&
      scrollEdgeMask(barDump(126, '26.4'), [0, 126], 402, 'windows').length === 0 &&
      scrollEdgeMask(barDump(126, '26.4'), [0, 126], 402, 'web').length === 0 &&
      scrollEdgeMask(barDump(0), [0, 0], 402, 'ios').length === 0 &&
      scrollEdgeMask({ ...barDump(126), edgeToEdge: true }, [0, 126], 402, 'ios').length === 0 &&
      scrollEdgeMask({ os: '26.4', contentOffset: [0, 126] }, [0, 126], 402, 'ios').length === 0,
  ]);
  checks.push([
    'platform masks move with the page scroll',
    shiftMasks([{ id: 'm', rect: [4, 120, 10, 10] }], [0, 100])[0].rect.join() === '4,20,10,10' &&
      shiftMasks([{ id: 'm', rect: [4, 120, 10, 10] }], [0, 0])[0].rect[1] === 120,
  ]);
  // A box moved by a transform (translateX(100%) of a 119.33 px thumb): compared unsnapped, as
  // Chromium paints it; the untransformed position is reported.
  const webMoved = {
    document: [400, 100],
    nodes: [
      node('0', 'div', [0, 0, 400, 100]),
      node('0/0', 'div', [135.33, 51, 119.33, 2], { sel: 'div.thumb', transformed: true }),
    ],
  };
  const natMoved = (r) => {
    const n: any = structuredClone(webMoved);
    n.nodes[1].rect = r;
    delete n.nodes[1].transformed;
    return n;
  };
  checks.push([
    'transformed box at its unsnapped place',
    compareTrees(natMoved([135.33, 51, 119, 2]), webMoved, { scale: 1 }).ok === true,
  ]);
  checks.push([
    'transform not applied (reported)',
    compareTrees(natMoved([16, 51, 119, 2]), webMoved, { scale: 1 }).ok === false,
  ]);
  checks.push(['label beside a platform switch (by design)', compareTrees(sw(62), webSw).ok === true]);
  checks.push([
    '1 px more beside a platform switch (reported)',
    (() => {
      const n = sw(62);
      n.nodes[1].rect = [1, 0, 61, 20];
      return compareTrees(n, webSw).ok === false;
    })(),
  ]);
  // A label centered in a row that a taller platform select made taller (Material 40 dp vs
  // Chromium's 24 px): moving by half the row's growth is by design, 1 px more is not.
  const row = (rowH, ctlH, labelY) => ({
    document: [100, 100],
    nodes: [
      node('0', 'label', [0, 0, 100, rowH], { sel: 'label.row' }),
      node('0/0', 'span', [0, labelY, 40, 20], { sel: 'span.l', text: 't', lines: 1 }),
      node('0/1', 'select', [50, (rowH - ctlH) / 2, 50, ctlH], { sel: 'select', role: 'control' }),
    ],
  });
  const webRow = row(30, 24, 5);
  checks.push([
    'label centered in a row grown by a platform select (by design)',
    compareTrees(row(40, 40, 10), webRow).ok === true,
  ]);
  checks.push(['1 px more in that row (reported)', compareTrees(row(40, 40, 11), webRow).ok === false]);
  // A SwiftUI screen (one platform host) whose CSS page (BakeView) is empty must not pass.
  const sui = (content) => ({
    document: [100, 100],
    nodes: [
      node('0', 'swiftui-host', [0, 0, 100, 100], { sel: 'swiftui-host', role: 'swiftUI' }),
      node('0/0', 'swiftui-bakeview', [0, 40, 100, content.length ? 20 : 0], { role: 'swiftUI' }),
      ...content,
    ],
  });
  const webSui = { document: [100, 100], nodes: [node('0', 'div', [0, 0, 100, 100], { sel: 'div.host' })] };
  const card = (h) => [
    node('0/0/0', 'div', [0, 40, 100, h], { sel: 'div.card' }),
    node('0/0/0/0', 'p', [8, 42, 84, h ? 16 : 0], { sel: 'p.t', text: 'Card' }),
  ];
  checks.push([
    'SwiftUI screen with its BakeView page drawn',
    (() => {
      const r = compareTrees(sui(card(20)), webSui);
      return r.ok && r.platformContent.drawn === 2;
    })(),
  ]);
  checks.push([
    'SwiftUI screen whose BakeView page is 0×0 (reported)',
    compareTrees(sui(card(0)), webSui).ok === false,
  ]);
  checks.push(['SwiftUI screen with an empty BakeView (reported)', compareTrees(sui([]), webSui).ok === false]);
  checks.push([
    'an BakeView in a closed sheet (not in the window) is not checked',
    (() => {
      const t = sui([]);
      t.nodes[1].inWindow = false;
      const r = compareTrees(t, webSui);
      return r.ok && r.platformContent.offscreen === 1;
    })(),
  ]);
  checks.push(...pixelSelfTest());
  checks.push(...controlShiftSelfTest());
  for (const [name, ok] of checks) console.log(`${ok ? '✓' : '✗'} ${name}`);
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}

/**
 * The pixel layer on synthetic captures (1x and 3x): a text node (antialiased glyph strokes with
 * fractional edges) and a box beside it. Rasterizer differences in the glyphs pass; a moved or
 * recoloured glyph, thinner glyphs, a moved or recoloured box and a background change inside the
 * text box fail.
 */
function pixelSelfTest() {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-selftest-'));
  const checks = [];
  for (const scale of [1, 3]) {
    const W = 72 * scale,
      H = 32 * scale,
      bg = [244, 245, 247],
      ink = [28, 32, 39],
      boxColor = [48, 96, 192];
    const textRect = [6, 8, 40, 16],
      boxRect = [52, 6, 12.5, 20];
    // Glyph-like strokes (CSS px, fractional edges) inside the text box.
    const strokes = [
      [9.3, 10.2, 1.6, 11],
      [13.7, 10.2, 1.4, 11],
      [13.7, 15.1, 5.2, 1.3],
      [21.4, 10.2, 1.6, 11],
      [26.2, 12.6, 6.1, 1.5],
      [26.2, 12.6, 1.5, 8.6],
      [26.2, 19.7, 6.1, 1.5],
      [36.6, 10.2, 1.5, 11],
      [36.6, 10.2, 5.3, 1.4],
    ];
    const paint = ({
      dx = 0,
      color = ink,
      gamma = 1,
      gain = 1,
      box = boxRect,
      boxFill = boxColor,
      text = true,
      bgPatch = null,
      lead = null,
      bgLift = 0,
      scrim = null,
    } = {}) => {
      const img = new PNG({ width: W, height: H });
      const cov = (x, y, r) => {
        // area of device pixel (x, y) covered by CSS rect r
        const [x0, y0, w, h] = r.map((v) => v * scale);
        return (
          Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) *
          Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0))
        );
      };
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          let c = bg.map((v) => v + bgLift);
          if (bgPatch && cov(x, y, bgPatch) > 0) c = [230, 231, 233];
          const b = cov(x, y, box);
          c = c.map((v, k) => v + (boxFill[k] - v) * b);
          if (text) {
            // `lead`: the first two strokes (generated text, `::before`) in a colour of their own.
            for (const [part, col] of lead
              ? [
                  [strokes.slice(0, 2), lead],
                  [strokes.slice(2), color],
                ]
              : [[strokes, color]]) {
              let a = Math.min(
                1,
                part.reduce((t, s) => t + cov(x, y, [s[0] + dx, s[1], s[2], s[3]]), 0),
              );
              if (a > 0 && a < 1) a = a ** gamma;
              a = Math.min(1, a * gain);
              c = c.map((v, k) => v + (col[k] - v) * a);
            }
          }
          if (scrim) {
            const sa = scrim[3] / 255;
            c = c.map((v, k) => v + (scrim[k] - v) * sa);
          }
          const i = (y * W + x) * 4;
          img.data[i] = Math.round(c[0]);
          img.data[i + 1] = Math.round(c[1]);
          img.data[i + 2] = Math.round(c[2]);
          img.data[i + 3] = 255;
        }
      return img;
    };
    const file = (name, img) => {
      const f = join(dir, `${name}@${scale}.png`);
      writeFileSync(f, PNG.sync.write(img));
      return f;
    };
    const webPNG = file('web', paint()),
      noText = file('notext', paint({ text: false }));
    const style = { fontSize: 16, fontWeight: 400, color: '#000000ff', background: '#00000000' };
    const tree = {
      document: [72, 32],
      nodes: [
        { ...style, lines: 1, text: 'glyphs', color: '#1c2027ff', path: '0', tag: 'p', role: 'text', rect: textRect },
        { ...style, path: '1', tag: 'div', role: 'box', rect: boxRect },
      ],
    };
    const web = {
      document: [72, 32],
      nodes: [
        {
          ...style,
          lines: 1,
          path: '0',
          tag: 'p',
          sel: 'p.t',
          rect: textRect,
          text: 'glyphs',
          color: '#1c2027ff',
          smoothing: 'antialiased',
        },
        { ...style, path: '1', tag: 'div', sel: 'div.box', rect: boxRect, text: '', color: '#000000ff' },
      ],
    };
    const restyled = (name, area) => {
      const without = file(`${name}-notext`, paint({ text: false, bgPatch: area }));
      const withText = file(name, paint({ bgPatch: area }));
      return sameGlyphBackground(noText, without, withText, scale, web)('0');
    };
    checks.push([
      `@${scale}x reference border away from glyphs preserves the ink reference`,
      restyled('reference-border', [6, 22, 40, 2]),
    ]);
    checks.push([
      `@${scale}x altered background under glyphs rejects the ink reference`,
      !restyled('reference-fill', [6, 8, 40, 13]),
    ]);
    const judge = (name, opts, ref = { png: webPNG, noText, tree, web }) => {
      const n = file(name, paint(opts));
      const text = textAA(n, ref.png, ref.noText ?? noText, scale, ref.tree, ref.web, TEXT_AA.mac);
      return comparePixelsAttributed(
        n,
        ref.png,
        join(dir, `${name}-diff@${scale}.png`),
        scale,
        ref.tree,
        ref.web,
        [],
        PIXEL_TOLERANCES,
        text,
      );
    };
    // Generated text (`::before`) in its own colour: the web dump lists it (pseudoColors).
    const lead = [99, 102, 241];
    const pseudo = {
      png: file('web-pseudo', paint({ lead })),
      tree,
      web: { ...web, nodes: web.nodes.map((n) => (n.path === '0' ? { ...n, pseudoColors: ['#6366f1ff'] } : n)) },
    };
    // The page scrolled by 10 CSS px: document-space rects, the capture shows the viewport.
    const moved = (r) => [r[0], r[1] + 10, r[2], r[3]];
    const scrolled = {
      png: webPNG,
      tree: { ...tree, nodes: tree.nodes.map((n) => ({ ...n, rect: moved(n.rect) })) },
      web: { ...web, scroll: [0, 10], nodes: web.nodes.map((n) => ({ ...n, rect: moved(n.rect) })) },
    };
    const passWith = (name, opts, ref) =>
      checks.push([`@${scale}x ${name} (passes)`, judge(name, opts, ref).ok === true]);
    const failWith = (name, opts, ref) =>
      checks.push([`@${scale}x ${name} (fails)`, judge(name, opts, ref).ok === false]);
    const pass = (name, opts) => {
      const r = judge(name, opts);
      if (!r.ok && process.env.PARITY5_SELFTEST_DEBUG) console.log(name, r.text?.failures, r.diffPixels);
      checks.push([`@${scale}x ${name} (passes)`, r.ok === true]);
    };
    const fail = (name, opts) => checks.push([`@${scale}x ${name} (fails)`, judge(name, opts).ok === false]);
    pass('identical', {});
    pass('glyph edge coverage of another rasterizer', { gamma: 0.92 });
    fail('text 1 px to the right', { dx: 1 });
    fail('text colour #ff3b30', { color: [255, 59, 48] });
    fail('glyphs 25% thinner', { gain: 0.75, gamma: 1.2 });
    fail('box 1 px down (no text involved)', { box: [boxRect[0], boxRect[1] + 1, boxRect[2], boxRect[3]] });
    fail('box colour change', { boxFill: [60, 110, 200] });
    fail('background change inside the text box, away from glyphs', { bgPatch: [6, 22, 40, 2] });
    passWith('generated text in its own colour', { lead, gamma: 0.92 }, pseudo);
    failWith('generated text in the element colour', { gamma: 0.92 }, pseudo);
    passWith('page scrolled: text judged where the viewport shows it', { gamma: 0.92 }, scrolled);
    failWith('page scrolled: text 1 px to the right', { dx: 1 }, scrolled);
    pass('background 3 levels lighter under the glyphs (blend rounding)', { bgLift: 3, gamma: 0.92 });
    fail('glyphs 25% thinner on a background 3 levels lighter', { bgLift: 3, gain: 0.75, gamma: 1.2 });
    // Background text dimmed under a translucent dialog/modal scrim (web.ts `overlays`).
    const scrimRgba = [0, 0, 0, 128];
    const scrimmed = {
      png: file('web-scrim', paint({ scrim: scrimRgba })),
      noText: file('notext-scrim', paint({ text: false, scrim: scrimRgba })),
      tree,
      web: { ...web, nodes: web.nodes.map((n) => (n.path === '0' ? { ...n, overlays: ['#00000080'] } : n)) },
    };
    passWith('text under translucent scrim (dialog backdrop)', { gamma: 0.92, scrim: scrimRgba }, scrimmed);
    failWith('text 1 px right under translucent scrim', { dx: 1, scrim: scrimRgba }, scrimmed);
    failWith('text colour #ff3b30 under translucent scrim', { color: [255, 59, 48], scrim: scrimRgba }, scrimmed);
    // The same viewport captures of a page scrolled by 100 px: the dumps' rects are in document
    // space (100 px lower), the pixel layer moves them into the viewport.
    const down = (d) => ({
      ...d,
      nodes: d.nodes.map((x) => ({ ...x, rect: [x.rect[0], x.rect[1] + 100, x.rect[2], x.rect[3]] })),
    });
    const treeS = down(tree),
      webS = { ...down(web), document: [72, 132], scroll: [0, 100] };
    const judgeS = (name, opts) => {
      const n = file(name, paint(opts));
      const text = textAA(n, webPNG, noText, scale, treeS, webS, TEXT_AA.mac);
      return comparePixelsAttributed(
        n,
        webPNG,
        join(dir, `${name}-diff@${scale}.png`),
        scale,
        treeS,
        webS,
        [],
        PIXEL_TOLERANCES,
        text,
      );
    };
    // Platform controls: a native switch 4 px wider than Chromium's checkbox beside the text takes
    // 4 px from the text box. The glyphs are where Chromium has them, so they keep the text
    // allowance; a text box narrowed by any other amount does not.
    const judgeCtl = (name, textWidth) => {
      const ctlWeb = {
        ...style,
        path: '2',
        tag: 'input',
        sel: 'input',
        rect: [46, 10, 4, 4],
        text: '',
        color: '#000000ff',
      };
      const nat = {
        document: [72, 32],
        nodes: [
          { ...tree.nodes[0], rect: [textRect[0], textRect[1], textWidth, textRect[3]] },
          tree.nodes[1],
          { ...style, path: '2', tag: 'input', role: 'control', rect: [42, 10, 8, 4] },
        ],
      };
      const wb = { ...web, nodes: [...web.nodes, ctlWeb] };
      const tr = compareTrees(nat, wb, { scale });
      const byPlatformControl = new Set(tr.rects.filter((r) => r.byPlatformControl && !r.platform).map((r) => r.path));
      const n = file(name, paint({ gamma: 0.92 }));
      const text = textAA(n, webPNG, noText, scale, nat, wb, TEXT_AA.mac, { byPlatformControl });
      return {
        tr,
        px: comparePixelsAttributed(
          n,
          webPNG,
          join(dir, `${name}-diff@${scale}.png`),
          scale,
          nat,
          wb,
          platformMasks(nat),
          PIXEL_TOLERANCES,
          text,
        ),
        text,
      };
    };
    const ctlOK = judgeCtl('control-explains', textRect[2] - 4);
    checks.push([
      `@${scale}x text box narrowed by a platform control's exact amount keeps the text allowance (passes)`,
      ctlOK.tr.ok && ctlOK.px.ok && ctlOK.text.nodes.some((x) => x.platformControl),
    ]);
    const ctlBad = judgeCtl('control-does-not-explain', textRect[2] - 7);
    checks.push([
      `@${scale}x text box narrowed by another amount next to a platform control: structure fails, no text allowance`,
      !ctlBad.tr.ok && !ctlBad.text.nodes.some((x) => x.path === '0'),
    ]);
    // A tall pad (a fixed box with a short label at its top, sticky's "Edge") beside a row whose
    // text ends inside the pad's overhang margin, far below the label: those glyph edges are the
    // row's. The row's text 0.3 px to the right (another rasterizer's placement) moves no pixel
    // of the pad's label.
    {
      const padRect = [44, 0, 6, 32],
        rowRect = [6, 22, 37.6, 8];
      const strokesOf = (rowDx) => [
        [46, 1, 1.5, 4, 'pad'],
        [8, 24, 35.6 + rowDx, 1.6, 'row'],
      ];
      const draw = (rowDx, text = true) => {
        const img = new PNG({ width: W, height: H });
        const cov = (x, y, r) => {
          const [x0, y0, w, h] = r.map((v) => v * scale);
          return (
            Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) *
            Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0))
          );
        };
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let c = bg.slice();
            if (text) {
              const a = Math.min(
                1,
                strokesOf(rowDx).reduce((t, st) => t + cov(x, y, st.slice(0, 4)), 0),
              );
              c = c.map((v, k) => v + (ink[k] - v) * a);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.round(c[0]);
            img.data[i + 1] = Math.round(c[1]);
            img.data[i + 2] = Math.round(c[2]);
            img.data[i + 3] = 255;
          }
        return img;
      };
      const padTree = {
        document: [72, 32],
        nodes: [
          { path: '0', tag: 'p', role: 'text', rect: rowRect },
          { path: '1', tag: 'div', role: 'text', rect: padRect },
        ],
      };
      const padWeb = {
        document: [72, 32],
        nodes: [
          {
            path: '0',
            tag: 'p',
            sel: 'p.row',
            rect: rowRect,
            text: 'row',
            color: '#1c2027ff',
            smoothing: 'antialiased',
          },
          {
            path: '1',
            tag: 'div',
            sel: 'div.pad',
            rect: padRect,
            text: 'Edge',
            color: '#1c2027ff',
            smoothing: 'antialiased',
          },
        ],
      };
      const pw = file('pad-web', draw(0)),
        pn = file('pad-notext', draw(0, false)),
        pnat = file('pad-native', draw(0.3));
      const t = textAA(pnat, pw, pn, scale, padTree, padWeb, TEXT_AA.mac);
      const padNode = t.nodes.find((x) => x.path === '1');
      checks.push([
        `@${scale}x a pad's overhang margin does not take the glyph edges of a row beside it (passes)`,
        !!padNode && padNode.ok,
      ]);
    }
    // A <label> with its text and a native field inside it (shadcn's account form): the field's
    // value is drawn by the platform (a masked native field), 2 px higher and bolder; the label's
    // own glyphs are where Chromium has them.
    {
      const labelRect = [6, 2, 60, 28],
        fieldRect = [6, 14, 60, 14];
      const draw = (valueDy, valueW, text = true) => {
        const img = new PNG({ width: W, height: H });
        const cov = (x, y, r) => {
          const [x0, y0, w, h] = r.map((v) => v * scale);
          return (
            Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) *
            Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0))
          );
        };
        const strokes = [
          [8, 3, 1.5, 8],
          [11, 3, 6, 1.5],
          [10, 18 + valueDy, valueW, 6],
        ];
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let c = bg.slice();
            if (text) {
              const a = Math.min(
                1,
                strokes.reduce((t, st) => t + cov(x, y, st), 0),
              );
              c = c.map((v, k) => v + (ink[k] - v) * a);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.round(c[0]);
            img.data[i + 1] = Math.round(c[1]);
            img.data[i + 2] = Math.round(c[2]);
            img.data[i + 3] = 255;
          }
        return img;
      };
      const lt = {
        document: [72, 32],
        nodes: [
          { path: '0', tag: 'label', role: 'text', rect: labelRect },
          { path: '0/0', tag: 'input', role: 'input', rect: fieldRect },
        ],
      };
      const lw = {
        document: [72, 32],
        nodes: [
          {
            path: '0',
            tag: 'label',
            sel: 'label',
            rect: labelRect,
            text: 'Name',
            color: '#1c2027ff',
            smoothing: 'antialiased',
          },
          { path: '0/0', tag: 'input', sel: 'input', rect: fieldRect, text: '', color: '#1c2027ff' },
        ],
      };
      const t = textAA(
        file('label-native', draw(-2, 3)),
        file('label-web', draw(0, 2)),
        file('label-notext', draw(0, 2, false)),
        scale,
        lt,
        lw,
        TEXT_AA.mac,
      );
      const label = t.nodes.find((x) => x.path === '0');
      checks.push([
        `@${scale}x a native field's own value inside a <label> is not the label's ink (passes)`,
        !!label && label.ok,
      ]);
    }
    // A pill cut by the viewport's bottom edge, only the tops of its glyphs on screen (showcase's
    // last row): the few rows that show are all glyph edges, so its ink and its position are not
    // judged (another rasterizer's anti-aliasing there read as ×1.34 ink); its glyph pixels keep
    // the text allowance, so those edges pass as they would on a whole text.
    {
      const draw = (gamma, text = true) => {
        const img = new PNG({ width: W, height: H });
        const cov = (x, y, r) => {
          const [x0, y0, w, h] = r.map((v) => v * scale);
          return (
            Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) *
            Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0))
          );
        };
        const strokes = [
          [9.3, 28.3, 1.6, 10],
          [14.2, 28.3, 6.1, 1.5],
          [24.7, 28.6, 1.6, 10],
          [30.1, 28.7, 8.3, 1.4],
        ];
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let c = bg.slice();
            if (text) {
              let a = Math.min(
                1,
                strokes.reduce((t, st) => t + cov(x, y, st), 0),
              );
              if (a > 0 && a < 1) a = a ** gamma;
              c = c.map((v, k) => v + (ink[k] - v) * a);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.round(c[0]);
            img.data[i + 1] = Math.round(c[1]);
            img.data[i + 2] = Math.round(c[2]);
            img.data[i + 3] = 255;
          }
        return img;
      };
      const rect = [6, 26, 40, 16]; // 6 of its 16 px on screen
      const ct = { document: [72, 60], nodes: [{ path: '0', tag: 'p', role: 'text', rect }] };
      const cw = {
        document: [72, 60],
        nodes: [
          { path: '0', tag: 'p', sel: 'p.pill', rect, text: '-14.43%', color: '#1c2027ff', smoothing: 'antialiased' },
        ],
      };
      const nat = draw(0.6),
        web = draw(1);
      const t = textAA(
        file('cut-native', nat),
        file('cut-web', web),
        file('cut-notext', draw(1, false)),
        scale,
        ct,
        cw,
        TEXT_AA.mac,
      );
      const pill = t.nodes.find((x) => x.path === '0');
      // Every pixel the two renders differ at is a glyph edge with the text allowance.
      const differ = [...Array(W * H).keys()].filter((k) =>
        [0, 1, 2].some((c) => Math.abs(nat.data[k * 4 + c] - web.data[k * 4 + c]) > PIXEL_TOLERANCES.channelThreshold),
      );
      checks.push([
        `@${scale}x text cut by the viewport's edge, under half on screen: not judged on ink, its glyph edges keep the allowance (passes)`,
        !t.failures.some((x) => x.path === '0') &&
          pill?.cut === true &&
          differ.length > 0 &&
          differ.every((k) => t.allow(k % W, Math.floor(k / W))),
      ]);
      // A tall block whose box the viewport cuts but whose line shows whole (scroll's spacer, 900 px
      // under an 844 px viewport): judged as any text, its glyph edges allowed.
      const tall = [6, 26, 40, 160];
      const tt = { document: [72, 200], nodes: [{ path: '0', tag: 'p', role: 'text', rect: tall }] };
      const tw = {
        document: [72, 200],
        nodes: [
          {
            path: '0',
            tag: 'p',
            sel: 'div.spacer',
            rect: tall,
            text: 'The page scrolls',
            color: '#1c2027ff',
            smoothing: 'antialiased',
          },
        ],
      };
      // The pill's strokes 20 px higher: rows 8-19 of the 32 on screen, whole.
      const whole = (gamma, text = true) => {
        const img = new PNG({ width: W, height: H });
        const cov = (x, y, r) => {
          const [x0, y0, w, h] = r.map((v) => v * scale);
          return (
            Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) *
            Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0))
          );
        };
        const strokes = [
          [9.3, 8.3, 1.6, 10],
          [14.2, 8.3, 6.1, 1.5],
          [24.7, 8.6, 1.6, 10],
          [30.1, 8.7, 8.3, 1.4],
        ];
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let c = bg.slice();
            if (text) {
              let a = Math.min(
                1,
                strokes.reduce((t, st) => t + cov(x, y, st), 0),
              );
              if (a > 0 && a < 1) a = a ** gamma;
              c = c.map((v, k) => v + (ink[k] - v) * a);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.round(c[0]);
            img.data[i + 1] = Math.round(c[1]);
            img.data[i + 2] = Math.round(c[2]);
            img.data[i + 3] = 255;
          }
        return img;
      };
      const tallAt = { ...tt, nodes: [{ ...tt.nodes[0], rect: [6, 6, 40, 160] }] },
        tallWeb = { ...tw, nodes: [{ ...tw.nodes[0], rect: [6, 6, 40, 160] }] };
      const t2 = textAA(
        file('tall-native', whole(0.92)),
        file('tall-web', whole(1)),
        file('tall-notext', whole(1, false)),
        scale,
        tallAt,
        tallWeb,
        TEXT_AA.mac,
      );
      const block = t2.nodes.find((x) => x.path === '0');
      checks.push([
        `@${scale}x a tall box the viewport cuts with its line whole on screen: judged, glyph edges allowed (passes)`,
        !!block && !block.cut && block.ok && [...Array(W * H).keys()].some((k) => t2.allow(k % W, Math.floor(k / W))),
      ]);
    }
    // A fixed footer over a row that scrolled under it (tests/sticky): the row's box runs under
    // the footer, whose own glyphs (the same colour) sit in that part of the row's box. Those are
    // the footer's: the row is judged by what is visible of it, and a difference in the footer's
    // glyphs is the footer's, not the row's.
    const occl = (() => {
      // As on the sticky page, the footer's box is larger than the row's (382x56 over 350x44),
      // so without occluders the overlap was the row's (each pixel goes to the smallest box).
      const rowRect = [6, 2, 50, 20],
        footRect = [0, 12, 72, 20],
        rowStrokes = [
          [9, 4, 1.6, 6],
          [14, 4, 6, 1.5],
          [24, 4, 1.5, 6],
        ];
      const footStrokes = [
        [10, 14, 1.6, 6],
        [16, 14, 6, 1.5],
        [30, 14, 1.5, 6],
      ];
      const draw = ({ footDx = 0, glyphs = true } = {}) => {
        const img = new PNG({ width: W, height: H });
        const cov = (x, y, r) => {
          const [a, b, w, h] = r.map((v) => v * scale);
          return (
            Math.max(0, Math.min(x + 1, a + w) - Math.max(x, a)) * Math.max(0, Math.min(y + 1, b + h) - Math.max(y, b))
          );
        };
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let c = bg.slice();
            const f = cov(x, y, footRect);
            c = c.map((v, k) => v + ([255, 255, 255][k] - v) * f);
            if (glyphs) {
              // The row's glyphs only where the footer does not cover them.
              const a =
                Math.min(
                  1,
                  rowStrokes.reduce((t, st) => t + cov(x, y, st), 0),
                ) *
                (1 - f);
              c = c.map((v, k) => v + (ink[k] - v) * a);
              const b = Math.min(
                1,
                footStrokes.reduce((t, st) => t + cov(x, y, [st[0] + footDx, st[1], st[2], st[3]]), 0),
              );
              c = c.map((v, k) => v + (ink[k] - v) * b);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.round(c[0]);
            img.data[i + 1] = Math.round(c[1]);
            img.data[i + 2] = Math.round(c[2]);
            img.data[i + 3] = 255;
          }
        return img;
      };
      const webP = file('occl-web', draw()),
        noTextP = file('occl-notext', draw({ glyphs: false }));
      const tree = {
        document: [72, 32],
        nodes: [
          { path: '0', tag: 'p', role: 'text', rect: rowRect },
          { path: '1', tag: 'footer', role: 'text', rect: footRect },
        ],
      };
      const webD = (withOcc) => ({
        document: [72, 32],
        nodes: [
          {
            path: '0',
            tag: 'p',
            sel: 'div.row',
            rect: rowRect,
            text: 'Row B5',
            color: '#1c2027ff',
            smoothing: 'antialiased',
            ...(withOcc ? { occluders: [footRect] } : {}),
          },
          {
            path: '1',
            tag: 'footer',
            sel: 'footer.footer',
            rect: footRect,
            text: 'Fixed footer',
            color: '#1c2027ff',
            smoothing: 'antialiased',
          },
        ],
      });
      const nat = file('occl-native', draw({ footDx: 2 })); // the footer's glyphs 2 px to the right on native
      const run = (withOcc) => textAA(nat, webP, noTextP, scale, tree, webD(withOcc), TEXT_AA.mac).nodes;
      return { with: run(true), without: run(false) };
    })();
    const rowOf = (ns) => ns.find((x) => x.path === '0'),
      footOf = (ns) => ns.find((x) => x.path === '1');
    checks.push([
      `@${scale}x a row under a fixed footer is judged by its visible glyphs; the footer's difference stays the footer's`,
      rowOf(occl.with).ok === true && footOf(occl.with).ok === false,
    ]);
    checks.push([
      `@${scale}x without the occluder the footer's glyphs were the row's (the old verdict)`,
      rowOf(occl.without).ok === false,
    ]);
    checks.push([
      `@${scale}x page scrolled 100 px: glyph edges of another rasterizer (passes)`,
      judgeS('scrolled-gamma', { gamma: 0.92 }).ok === true,
    ]);
    checks.push([
      `@${scale}x page scrolled 100 px: text 1 px to the right (fails)`,
      judgeS('scrolled-dx', { dx: 1 }).ok === false,
    ]);
  }
  rmSync(dir, { recursive: true, force: true });
  return checks;
}

/**
 * controlShift on synthetic captures: a control 6 px taller than Chromium's pushes the box below
 * it down. Mapped, the box is judged where native drew it (passes); unmapped, the move is a pixel
 * difference; a box that differs for another reason (the structure layer did not explain it) keeps
 * the comparison unmapped; a box the core snapped by half a px is not moved.
 */
function controlShiftSelfTest() {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-shift-'));
  const W = 60,
    H = 60,
    bg = [250, 250, 250],
    blue = [48, 96, 192];
  const draw = (boxes) => {
    const img = new PNG({ width: W, height: H });
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let c = bg;
        for (const [r, col] of boxes) if (x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3]) c = col;
        const i = (y * W + x) * 4;
        img.data[i] = c[0];
        img.data[i + 1] = c[1];
        img.data[i + 2] = c[2];
        img.data[i + 3] = 255;
      }
    return img;
  };
  const file = (name, img) => {
    const f = join(dir, `${name}.png`);
    writeFileSync(f, PNG.sync.write(img));
    return f;
  };
  const webCtl = [5, 5, 20, 10],
    natCtl = [5, 5, 20, 16],
    webBox = [5, 20, 30, 10],
    natBox = [5, 26, 30, 10];
  const webPNG = file(
    'web',
    draw([
      [webCtl, [200, 200, 200]],
      [webBox, blue],
    ]),
  );
  const natPNG = file(
    'native',
    draw([
      [natCtl, [120, 120, 120]],
      [natBox, blue],
    ]),
  );
  const node = (path, rect, role = 'box') => ({ path, tag: 'div', role, rect });
  const web = { document: [W, H], nodes: [node('0', [0, 0, W, H]), node('0/0', webCtl), node('0/1', webBox)] };
  // The parent grows by the control's change, as a flow container does.
  const native = {
    document: [W, H + 6],
    nodes: [node('0', [0, 0, W, H + 6]), node('0/0', natCtl, 'control'), node('0/1', natBox)],
  };
  const tr = {
    ok: true,
    rects: [
      { path: '0/0', platform: true, native: natCtl, web: webCtl },
      { path: '0/1', byPlatformControl: true, native: natBox, web: webBox },
    ],
  };
  const judge = (png, tree, masks, name) =>
    comparePixelsAttributed(png, webPNG, join(dir, `${name}-diff.png`), 1, tree, web, platformMasks(tree, masks));
  const sh = controlShift(natPNG, native, web, tr, 1, join(dir, 'aligned.png'), webPNG);
  const checks = [];
  checks.push([
    'content a taller control moved is judged where native drew it',
    !!sh && judge(sh.png, sh.tree, sh.masks, 'aligned').ok,
  ]);
  checks.push([
    'the same move without the mapping is a pixel difference',
    judge(natPNG, native, [], 'raw').ok === false,
  ]);
  checks.push([
    'no mapping when the structure layer found another difference',
    controlShift(natPNG, native, web, { ...tr, ok: false }, 1, join(dir, 'x.png'), webPNG) === null,
  ]);
  const half = {
    ...native,
    nodes: native.nodes.map((n) => (n.path === '0/1' ? { ...n, rect: [5, 20.5, 30, 10] } : n)),
  };
  const halfTr = { ok: true, rects: [tr.rects[0]] };
  const hs = controlShift(natPNG, half, web, halfTr, 1, join(dir, 'half.png'), webPNG);
  checks.push([
    'a box the core snapped by half a px is not moved',
    !!hs && hs.tree.nodes.find((n) => n.path === '0/1').rect[1] === 20.5,
  ]);

  // Right-aligned control wider on native (justify-content: space-between row, as in rn-migration):
  // the empty gap between the left title and the right-aligned label+switch shrinks on native.
  // controlShift must keep gap samples inside the shrunk gap instead of bleeding into the shifted
  // label/switch pixels.
  const W2 = 120,
    H2 = 40,
    green = [34, 150, 72];
  const draw2 = (boxes) => {
    const img = new PNG({ width: W2, height: H2 });
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++) {
        let c = bg;
        for (const [r, col] of boxes) if (x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3]) c = col;
        const i = (y * W2 + x) * 4;
        img.data[i] = c[0];
        img.data[i + 1] = c[1];
        img.data[i + 2] = c[2];
        img.data[i + 3] = 255;
      }
    return img;
  };
  const sbWebPng = file(
    'sb-web',
    draw2([
      [[5, 10, 25, 10], blue],
      [[90, 15, 14, 10], green],
      [
        [108, 15, 7, 10],
        [200, 200, 200],
      ],
    ]),
  );
  const sbNatPng = file(
    'sb-nat',
    draw2([
      [[5, 10, 25, 10], blue],
      [[70, 15, 14, 10], green],
      [
        [88, 10, 27, 20],
        [120, 120, 120],
      ],
    ]),
  );
  const sbWeb = {
    document: [W2, H2],
    nodes: [
      node('0', [0, 0, W2, H2]),
      node('0/0', [5, 10, 25, 10]),
      node('0/1', [90, 15, 25, 10]),
      node('0/1/0', [90, 15, 14, 10]),
      node('0/1/1', [108, 15, 7, 10]),
    ],
  };
  const sbNat = {
    document: [W2, H2],
    nodes: [
      node('0', [0, 0, W2, H2]),
      node('0/0', [5, 10, 25, 10]),
      node('0/1', [70, 10, 45, 20]),
      node('0/1/0', [70, 15, 14, 10]),
      node('0/1/1', [88, 10, 27, 20], 'control'),
    ],
  };
  const sbTr = {
    ok: true,
    rects: [
      { path: '0/1', byPlatformControl: true, native: [70, 10, 45, 20], web: [90, 15, 25, 10] },
      { path: '0/1/0', byPlatformControl: true, native: [70, 15, 14, 10], web: [90, 15, 14, 10] },
      { path: '0/1/1', platform: true, native: [88, 10, 27, 20], web: [108, 15, 7, 10] },
    ],
  };
  const sbSh = controlShift(sbNatPng, sbNat, sbWeb, sbTr, 1, join(dir, 'sb-aligned.png'), sbWebPng);
  const sbRes = sbSh
    ? comparePixelsAttributed(
        sbSh.png,
        sbWebPng,
        join(dir, 'sb-diff.png'),
        1,
        sbSh.tree,
        sbWeb,
        platformMasks(sbSh.tree, sbSh.masks),
      )
    : null;
  checks.push(['space-between gap shrunk by wider right-aligned control leaves no ghost pixels', !!sbRes?.ok]);

  // A 100% masked viewport must fail closed unless platformUI is 'swiftUI'.
  const fullMask = [{ id: 'nativeView 0', rect: [0, 0, W, H] }];
  const maskedFail = comparePixelsAttributed(
    natPNG,
    webPNG,
    join(dir, 'full-mask-fail.png'),
    1,
    native,
    web,
    fullMask,
    PIXEL_TOLERANCES,
  );
  const maskedSwift = comparePixelsAttributed(
    natPNG,
    webPNG,
    join(dir, 'full-mask-swift.png'),
    1,
    native,
    web,
    fullMask,
    PIXEL_TOLERANCES,
    null,
    { platformUI: 'swiftUI' },
  );
  checks.push([
    'a fully masked viewport fails closed without platformUI swiftUI and passes only for swiftUI',
    maskedFail.ok === false &&
      maskedFail.fullyMasked === true &&
      typeof maskedFail.reason === 'string' &&
      maskedSwift.ok === true &&
      maskedSwift.fullyMasked === true,
  ]);

  rmSync(dir, { recursive: true, force: true });
  return checks;
}
