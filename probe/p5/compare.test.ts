import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { INNER_BUTTON } from '../../../packages/core/src/inner-button.js';
import { caughtBy, paintTree } from './cell.ts';
import {
  compareFlicker,
  comparePixelsAttributed,
  compareTrees,
  controlShift,
  FLICKER_TOLERANCES,
  PIXEL_TOLERANCES,
  PLATFORM_ROLES,
  platformMasks,
  platformRolesFor,
  SCROLL_EDGE_PT,
  scrollEdgeMask,
  TEXT_AA,
  textAA,
} from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { MUTATIONS } from './variants.ts';

const paint = { color: '#000000ff', background: '#00000000', fontSize: 16, fontWeight: 400 };
const box = { ...paint, path: '0', rect: [0, 0, 100, 20] };
const pair = (native: string, web: string, sel?: string, inputType?: string) =>
  compareTrees({ nodes: [{ ...box, tag: native }] }, { nodes: [{ ...box, tag: web, sel, inputType }] });

test.each([
  ['bake-container', 'div'],
  ['bake-text', 'span'],
  ['bake-image', 'img'],
  ['bake-scroll', 'div'],
  ['bake-list', 'div'],
  ['bake-textinput', 'input'],
  ['bake-textinput', 'textarea'],
  ['bake-spinner', 'span'],
  ['bake-modal', 'div'],
  ['bake-webview', 'iframe'],
])('%s matches Chromium %s without a renderer-specific class', (native, web) => {
  const result = pair(native, web);
  assert.equal(result.ok, true);
  assert.equal(result.compared, 1);
});

test.each([
  ['bake-image', 'span'],
  ['bake-text', 'div'],
  ['bake-container', 'span'],
  ['bake-scroll', 'img'],
  ['bake-textinput', 'div'],
  ['bake-custom', 'div'],
  ['bake-container', 'button'],
  ['div', 'bake-container'],
])('%s still rejects %s at the same path', (native, web) => {
  const result = pair(native, web);
  assert.equal(result.ok, false);
  assert.equal(result.shape[0].kind, 'different element');
});

test('only a Pressable button matches a native container', () => {
  assert.equal(pair('bake-container', 'button', 'button.bake-pressable.link:nth-child(1)').ok, true);
  assert.equal(pair('bake-container', 'button', 'div.bake-pressable > button.bake-pressable-other').ok, false);
});

// On the web a Pressable inside another one is no <button> (packages/core/src/inner-button.js).
test('a Pressable inside another one matches a native container and nothing else', () => {
  const inner = 'button.bake-pressable > bakenative-button.bake-pressable.size-4:nth-child(1)';
  assert.equal(pair('bake-container', INNER_BUTTON, inner).ok, true);
  for (const [native, web, sel] of [
    ['bake-text', INNER_BUTTON, inner],
    ['bake-image', INNER_BUTTON, inner],
    ['bake-container', INNER_BUTTON, 'button.bake-pressable > bakenative-button.other'],
    ['bake-container', 'bakenative-other', 'button.bake-pressable > bakenative-other.bake-pressable'],
  ])
    assert.equal(pair(native, web, sel).shape[0].kind, 'different element', `${native} against ${web} at ${sel}`);
});

test.each([
  ['bake-container', 'header', 'bake-ui-header'],
  ['bake-container', 'button', 'bake-ui-header-item'],
  ['bake-text', 'div', 'bake-ui-header-title'],
  ['bake-text', 'div', 'bake-ui-header-subtitle'],
  ['bake-container', 'nav', 'bake-ui-tabbar'],
  ['bake-text', 'div', 'bake-ui-text'],
  ['bake-container', 'button', 'bake-ui-button'],
])('shared UI: %s matches Chromium %s only with the class %s', (native, web, name) => {
  assert.equal(pair(native, web, `main > ${web}.${name}.other:nth-child(1)`).ok, true);
  assert.equal(pair(native, web, `main > ${web}.${name}-other:nth-child(1)`).ok, false);
  assert.equal(pair(native, web, `header.${name} > ${web}.other:nth-child(1)`).ok, false);
  assert.equal(pair('bake-image', web, `main > ${web}.${name}:nth-child(1)`).ok, false);
});

test.each([
  ['bake-text', 'div', 'bake-ui-text'],
  ['bake-container', 'button', 'bake-ui-button'],
])('shared UI: a wrong box, color or line count in %s beside %s.%s is found', (native, web, name) => {
  const shown = { ...box, text: 'Save', lines: 1 };
  const compare = (wrong: object) =>
    compareTrees(
      { nodes: [{ ...shown, tag: native, ...wrong }] },
      { nodes: [{ ...shown, tag: web, sel: `main > ${web}.${name}:nth-child(1)` }] },
    );
  assert.equal(compare({}).ok, true);
  for (const [wrong, layer, found] of [
    [{ rect: [0, 0, 100, 21] }, 'rects', ['height']],
    [{ rect: [1, 0, 100, 20] }, 'rects', ['x']],
    [{ color: '#ff0000ff' }, 'paint', 'color'],
    [{ background: '#ff0000ff' }, 'paint', 'background-color'],
    [{ lines: 2 }, 'paint', 'line count'],
  ] as const) {
    const result = compare(wrong);
    assert.equal(result.ok, false, JSON.stringify(wrong));
    assert.deepEqual(result.shape, []);
    assert.deepEqual(
      result[layer].map((x) => x.props ?? x.prop),
      [found],
    );
  }
});

test('input types distinguish switches, sliders and text fields', () => {
  assert.equal(pair('bake-switch', 'input', undefined, 'checkbox').ok, true);
  assert.equal(pair('bake-slider', 'input', undefined, 'range').ok, true);
  assert.equal(pair('bake-textinput', 'input', undefined, 'password').ok, true);
  assert.equal(pair('bake-switch', 'input', undefined, 'text').ok, false);
  assert.equal(pair('bake-slider', 'input', undefined, 'checkbox').ok, false);
  assert.equal(pair('bake-textinput', 'input', undefined, 'range').ok, false);
});

test('mapped tags keep the half-pixel boundary and exact raw geometry', () => {
  const web = { nodes: [{ ...box, tag: 'span' }] };
  const native = (x: number) => ({ nodes: [{ ...box, tag: 'bake-text', rect: [x, 0, 100, 20] }] });
  assert.equal(compareTrees(native(0.5), web).ok, true);
  const moved = compareTrees(native(0.501), web);
  assert.equal(moved.ok, false);
  assert.deepEqual(moved.rects[0].props, ['x']);
  assert.equal(exactGeometry(native(0.001).nodes, web.nodes, PLATFORM_ROLES).ok, false);
});

test('paint compares device edges while the layout check still rejects a snapped Todo box', () => {
  const rect = [162.609375, 61, 64.796875, 34];
  const web = { nodes: [{ ...box, tag: 'span', rect }] };
  const native = { nodes: [{ ...box, tag: 'bake-text', rect: [...rect] }] };
  const painted = paintTree(native, 1);
  assert.deepEqual(painted.nodes[0].rect, [163, 61, 64, 34]);
  assert.equal(compareTrees(painted, web, { scale: 1 }).ok, true);
  assert.equal(exactGeometry(native.nodes, web.nodes, PLATFORM_ROLES).ok, true);
  assert.equal(exactGeometry(painted.nodes, web.nodes, PLATFORM_ROLES).ok, false);
  native.nodes[0].rect[0] += 1;
  assert.equal(compareTrees(paintTree(native, 1), web, { scale: 1 }).ok, false);
});

test('the starter mutations reach the rect and paint checks on Octane Text', () => {
  const web = ['brand', 'brand-note', 'lede'].map((cls, i) => ({
    ...paint,
    path: String(i),
    tag: 'span',
    sel: '#root > span.' + cls,
    rect: [0, i * 20, 100, 20],
    lines: 1,
    color: '#000000ff',
    text: cls,
  }));
  const nodes = web.map((node) => ({ ...node, tag: 'bake-text', role: 'text' }));
  nodes[0].rect = [0, 0, 101, 20];
  nodes[1].color = '#ff3b30ff';
  nodes[2].lines = 2;
  const result = compareTrees({ nodes }, { nodes: web });
  assert.deepEqual(result.shape, []);
  for (const mutation of MUTATIONS['app-starter+mutated'].expect)
    assert.ok(caughtBy(mutation, result, { nodesHit: [] }), mutation.what);
});

function writeGrayPng(filePath: string, width: number, height: number, fill: (x: number, y: number) => number) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = fill(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = v;
      png.data[i + 1] = v;
      png.data[i + 2] = v;
      png.data[i + 3] = 255;
    }
  }
  writeFileSync(filePath, PNG.sync.write(png));
}

test('textAA bgOff stays reflexive when backdrop-filter blur leaves a 2-level tail around glyphs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-compare-'));
  try {
    const w = 64;
    const h = 32;
    const noText = join(dir, 'notext.png');
    const web = join(dir, 'web.png');
    const faint = join(dir, 'faint.png');
    // No-text scrim background is solid 229.
    writeGrayPng(noText, w, h, () => 229);
    // Blurred text: outer border has a -2 Gaussian tail (227, below the |B-G|>2 ink threshold),
    // while inner glyph pixels are 180.
    const blurred = (x: number, y: number) => (x >= 16 && x < 48 && y >= 10 && y < 22 ? 180 : 227);
    writeGrayPng(web, w, h, blurred);
    // A genuinely lighter native glyph (195 instead of 180) must still fail inkRatio.
    writeGrayPng(faint, w, h, (x, y) => (x >= 16 && x < 48 && y >= 10 && y < 22 ? 195 : 227));

    const dump = {
      viewport: [w, h],
      scroll: [0, 0],
      nodes: [
        {
          path: '0',
          sel: 'p',
          role: 'text',
          rect: [0, 0, w, h],
          text: 'Weekly summary',
          color: '#0a0a0aff',
          background: '#00000000',
          smoothing: 'antialiased',
          overlays: ['#0000001a'],
        },
      ],
    };

    const same = textAA(web, web, noText, 1, dump, dump, TEXT_AA.ios);
    assert.equal(same.failures.length, 0);
    assert.equal(same.nodes[0].ok, true);
    assert.equal(same.nodes[0].inkRatio, 1);

    const diff = textAA(faint, web, noText, 1, dump, dump, TEXT_AA.ios);
    assert.equal(diff.nodes[0].ok, false);
    assert.ok(diff.nodes[0].why.some((msg: string) => msg.includes('ink ×')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('textAA allows nothing where a box blurs the letters, and still judges the text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-blurred-'));
  try {
    const [web, noText, none] = ['web', 'notext', 'none'].map((name) => join(dir, `${name}.png`));
    // Two texts side by side at 2x, on a page that is scrolled both ways.
    const letters = (x: number, y: number) => y >= 6 && y < 34 && ((x >= 4 && x < 16) || (x >= 24 && x < 36));
    writeGrayPng(web, 40, 40, (x, y) => (letters(x, y) ? 0 : 255));
    for (const file of [noText, none]) writeGrayPng(file, 40, 40, () => 255);
    const text = { ...paint, tag: 'p', role: 'text', text: 'Text' };
    /** What web.ts notes, in device px: every pixel from `left` and `top` on, except for those in `hole`. */
    const pixels = (
      left: number,
      top: number,
      width: number,
      height: number,
      hole = (_x: number, _y: number) => false,
    ) => {
      const bytes = Uint8Array.from({ length: width * height }, (_, i) =>
        Number(!hole(left + (i % width), top + Math.floor(i / width))),
      );
      return [left, top, width, deflateSync(bytes).toString('base64')];
    };
    type Pixels = ReturnType<typeof pixels>;
    const page = (first: Record<string, Pixels>, second: Record<string, Pixels> = {}) => ({
      viewport: [20, 20],
      scroll: [5, 100],
      nodes: [
        { ...text, path: '0', rect: [6, 101, 8, 18], ...first },
        { ...text, path: '1', rect: [16, 101, 8, 18], ...second },
      ],
    });
    const allowed = (dump: ReturnType<typeof page>, native: string, host: object = dump) => {
      const aa = textAA(native, web, noText, 2, host, dump, TEXT_AA.mac);
      const at = {
        left: aa.allow(8, 10),
        blurred: aa.allow(12, 10),
        lastRow: aa.allow(12, 19),
        below: aa.allow(12, 20),
        other: aa.allow(28, 10),
      };
      return { ...at, failures: aa.failures.map((f) => f.path) };
    };
    const all = { left: true, blurred: true, lastRow: true, below: true, other: true, failures: [] };
    assert.deepEqual(allowed(page({}), web), all);
    // The upper half of the page from the middle of the first text on, and more at the right. It blurs the first text.
    const half = pixels(10, 0, 40, 20);
    assert.deepEqual(allowed(page({ blurred: half }), web), { ...all, blurred: false, lastRow: false });
    assert.deepEqual(allowed(page({ blurred: half }), none).failures, ['0', '1']);
    // What lies between two blurred places of a text keeps its allowance.
    const ends = pixels(4, 0, 12, 40, (_, y) => y >= 15 && y < 20);
    assert.deepEqual(allowed(page({ blurred: ends }), web), { ...all, left: false, blurred: false, below: false });
    // Each blurred text counts, not only the first.
    const both = page({ blurred: pixels(4, 19, 12, 1) }, { blurred: pixels(28, 10, 1, 1) });
    assert.deepEqual(allowed(both, web), { ...all, lastRow: false, other: false });
    // A text on the box keeps its letters and 2 CSS px around them, not the rest of its own box.
    const on = (letters: Pixels) => allowed(page({ blurred: pixels(0, 0, 40, 20) }, { letters }), web);
    assert.deepEqual(on(pixels(22, 2, 16, 36)), { ...all, left: false, blurred: false, lastRow: false });
    assert.deepEqual(on(pixels(16, 6, 1, 9)), { ...all, left: false, lastRow: false, other: false });
    assert.deepEqual(on(pixels(17, 6, 1, 9)), { ...all, left: false, blurred: false, lastRow: false, other: false });
    // A text that draws nothing keeps none.
    const unseen = { ...all, left: false, blurred: false, lastRow: false, other: false };
    assert.deepEqual(on(pixels(0, 0, 1, 1, () => true)), unseen);
    // A blurred text that is not judged here counts for the text over it: the host names it an input, not a text.
    const input = page({ blurred: pixels(0, 0, 40, 20) }, { letters: pixels(0, 0, 1, 1, () => true) });
    const host = { ...input, nodes: input.nodes.map((n, i) => (i ? n : { ...n, role: 'textbox' })) };
    assert.equal(allowed(input, web, host).other, false);
    const two = pixels(8, 10, 21, 1, (x) => x > 8 && x < 28);
    assert.deepEqual(on(two), { ...all, lastRow: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeRgbPng(
  filePath: string,
  width: number,
  height: number,
  bg: [number, number, number],
  rects: { rect: [number, number, number, number]; color: [number, number, number] }[] = [],
) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let c = bg;
      for (const r of rects) {
        const [rx, ry, rw, rh] = r.rect;
        if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) c = r.color;
      }
      const i = (y * width + x) * 4;
      png.data[i] = c[0];
      png.data[i + 1] = c[1];
      png.data[i + 2] = c[2];
      png.data[i + 3] = 255;
    }
  }
  writeFileSync(filePath, PNG.sync.write(png));
}

test('calibration 1: removing an open menu inside a modal/overlay fails on pixels', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-cal1-'));
  try {
    const w = 120;
    const h = 120;
    const webPng = join(dir, 'web.png');
    const nativePng = join(dir, 'native.png');
    writeRgbPng(
      webPng,
      w,
      h,
      [244, 245, 247],
      [
        { rect: [10, 10, 80, 60], color: [255, 255, 255] },
        { rect: [16, 18, 68, 16], color: [37, 99, 235] },
        { rect: [16, 40, 68, 16], color: [37, 99, 235] },
      ],
    );
    // Native removes the open menu completely.
    writeRgbPng(nativePng, w, h, [244, 245, 247]);

    const web = {
      document: [w, h],
      nodes: [
        { path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, w, h] },
        { path: '0/0', tag: 'div', sel: 'div.overlay', rect: [10, 10, 80, 60] },
        { path: '0/0/0', tag: 'div', sel: 'div.menu', rect: [16, 18, 68, 38] },
      ],
    };

    assert.equal(PLATFORM_ROLES.has('sheet'), false);
    for (const modalRole of ['sheet', 'box']) {
      const native = {
        document: [w, h],
        nodes: [
          { path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, w, h] },
          { path: '0/0', tag: 'bake-modal', role: modalRole, rect: [10, 10, 80, 60] },
          { path: '0/0/0', tag: 'bake-container', role: 'box', rect: [16, 18, 68, 38] },
        ],
      };
      const masks = platformMasks(native);
      assert.deepEqual(masks, []);
      const px = comparePixelsAttributed(
        nativePng,
        webPng,
        join(dir, `diff-${modalRole}.png`),
        1,
        native,
        web,
        masks,
        PIXEL_TOLERANCES,
      );
      assert.equal(px.ok, false, `open menu removed must fail pixels for role=${modalRole}`);
      assert.ok(px.diffPixels > 0);
      assert.ok(px.nodesHit.some((n: { path: string }) => n.path === '0/0/0'));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('calibration 2: dark popover with inverted colors fails on pixels', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-cal2-'));
  try {
    const w = 120;
    const h = 120;
    const webPng = join(dir, 'web.png');
    const nativePng = join(dir, 'native.png');
    // Chromium draws a dark-on-dark popover.
    writeRgbPng(
      webPng,
      w,
      h,
      [24, 24, 27],
      [
        { rect: [20, 30, 80, 50], color: [39, 39, 42] },
        { rect: [28, 46, 64, 16], color: [228, 228, 231] },
      ],
    );
    // Native draws a white-on-dark popover (inverted Canvas color, like app-overlay-dark-phone).
    writeRgbPng(
      nativePng,
      w,
      h,
      [24, 24, 27],
      [
        { rect: [20, 30, 80, 50], color: [255, 255, 255] },
        { rect: [28, 46, 64, 16], color: [24, 24, 27] },
      ],
    );

    const web = {
      document: [w, h],
      nodes: [
        { path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, w, h] },
        { path: '0/0', tag: 'div', sel: 'div.overlay', rect: [0, 0, w, h] },
        { path: '0/0/0', tag: 'div', sel: 'div.ov-center', rect: [20, 30, 80, 50] },
      ],
    };

    for (const modalRole of ['sheet', 'box']) {
      const native = {
        document: [w, h],
        nodes: [
          { path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, w, h] },
          { path: '0/0', tag: 'bake-modal', role: modalRole, rect: [0, 0, w, h] },
          { path: '0/0/0', tag: 'bake-container', role: 'box', rect: [20, 30, 80, 50] },
        ],
      };
      const masks = platformMasks(native);
      assert.deepEqual(masks, []);
      const px = comparePixelsAttributed(
        nativePng,
        webPng,
        join(dir, `diff-${modalRole}.png`),
        1,
        native,
        web,
        masks,
        PIXEL_TOLERANCES,
      );
      assert.equal(px.ok, false, `inverted dark popover must fail pixels for role=${modalRole}`);
      assert.ok(px.diffPixels > 0);
      assert.ok(px.nodesHit.some((n: { path: string }) => n.path === '0/0/0'));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('calibration 3: blank modal fails on both structure and pixels', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-cal3-'));
  try {
    const w = 120;
    const h = 120;
    const webPng = join(dir, 'web.png');
    const nativePng = join(dir, 'native.png');
    writeRgbPng(
      webPng,
      w,
      h,
      [220, 222, 226],
      [
        { rect: [16, 24, 88, 72], color: [255, 255, 255] },
        { rect: [24, 34, 72, 20], color: [17, 24, 39] },
      ],
    );
    // Native renders a completely blank modal surface.
    writeRgbPng(nativePng, w, h, [220, 222, 226]);

    const web = {
      document: [w, h],
      nodes: [
        { ...paint, path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, w, h] },
        { ...paint, path: '0/0', tag: 'div', sel: 'div.modal', rect: [0, 0, w, h] },
        { ...paint, path: '0/0/0', tag: 'div', sel: 'div.modal-card', rect: [16, 24, 88, 72] },
        {
          ...paint,
          path: '0/0/0/0',
          tag: 'span',
          sel: 'span.modal-title',
          rect: [24, 34, 72, 20],
          text: 'Invite',
          lines: 1,
        },
      ],
    };

    for (const modalRole of ['sheet', 'box']) {
      const native = {
        document: [w, h],
        nodes: [
          { ...paint, path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, w, h] },
          { ...paint, path: '0/0', tag: 'bake-modal', role: modalRole, rect: [0, 0, w, h] },
        ],
      };
      const tr = compareTrees(native, web);
      assert.equal(tr.ok, false, `blank modal must fail structure for role=${modalRole}`);
      assert.ok(
        tr.shape.some((s: { kind: string; path: string }) => s.kind === 'missing on native' && s.path === '0/0/0'),
      );

      const px = comparePixelsAttributed(
        nativePng,
        webPng,
        join(dir, `diff-${modalRole}.png`),
        1,
        native,
        web,
        platformMasks(native),
        PIXEL_TOLERANCES,
      );
      assert.equal(px.ok, false, `blank modal must fail pixels for role=${modalRole}`);
      assert.ok(px.diffPixels > 0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('calibration 4: fully masked cell fails closed unless platformUI is swiftUI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-cal4-'));
  try {
    const w = 64;
    const h = 64;
    const webPng = join(dir, 'web.png');
    const nativePng = join(dir, 'native.png');
    writeRgbPng(webPng, w, h, [30, 64, 175]);
    writeRgbPng(nativePng, w, h, [220, 38, 38]);

    const web = { document: [w, h], nodes: [{ path: '0', tag: 'div', sel: 'div.root', rect: [0, 0, w, h] }] };
    const native = {
      document: [w, h],
      nodes: [{ path: '0', tag: 'bake-custom', role: 'nativeView', rect: [0, 0, w, h] }],
    };
    const masks = platformMasks(native);
    assert.equal(masks.length, 1);

    const unbacked = comparePixelsAttributed(
      nativePng,
      webPng,
      join(dir, 'diff-none.png'),
      1,
      native,
      web,
      masks,
      PIXEL_TOLERANCES,
    );
    assert.equal(unbacked.ok, false);
    assert.equal(unbacked.fullyMasked, true);
    assert.match(unbacked.reason ?? '', /fully masked/i);

    const headerOnly = comparePixelsAttributed(
      nativePng,
      webPng,
      join(dir, 'diff-header.png'),
      1,
      native,
      web,
      masks,
      PIXEL_TOLERANCES,
      null,
      { platformUI: 'header' },
    );
    assert.equal(headerOnly.ok, false);
    assert.equal(headerOnly.fullyMasked, true);

    const swiftUI = comparePixelsAttributed(
      nativePng,
      webPng,
      join(dir, 'diff-swiftui.png'),
      1,
      native,
      web,
      masks,
      PIXEL_TOLERANCES,
      null,
      { platformUI: 'swiftUI' },
    );
    assert.equal(swiftUI.ok, true);
    assert.equal(swiftUI.fullyMasked, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 1: clipped iOS UIView visibleRect (#392) and hidden/off-window views fail compareTrees', () => {
  const web = {
    document: [390, 844],
    nodes: [
      { ...paint, path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, 390, 844] },
      { ...paint, path: '0/0', tag: 'div', sel: 'div.ov-menu', rect: [40, 241, 200, 66] },
    ],
  };

  // Menu layout box matches Chromium, but a clipsToBounds ancestor clipped its real visibleRect to 2px.
  const clippedNative = {
    document: [390, 844],
    nodes: [
      {
        ...paint,
        path: '0',
        tag: 'bake-container',
        role: 'box',
        rect: [0, 0, 390, 844],
        visibleRect: [0, 0, 390, 844],
      },
      {
        ...paint,
        path: '0/0',
        tag: 'bake-container',
        role: 'box',
        rect: [40, 241, 200, 66],
        visibleRect: [40, 241, 200, 2],
        clipped: true,
      },
    ],
  };
  const clippedResult = compareTrees(clippedNative, web);
  assert.equal(clippedResult.ok, false);
  assert.equal(clippedResult.rects.length, 1);
  assert.equal(clippedResult.rects[0].path, '0/0');
  assert.equal(clippedResult.rects[0].clipped, true);
  assert.deepEqual(clippedResult.rects[0].props, ['visibleHeight']);

  // Unclipped real view passes.
  const healthyNative = {
    document: [390, 844],
    nodes: [
      {
        ...paint,
        path: '0',
        tag: 'bake-container',
        role: 'box',
        rect: [0, 0, 390, 844],
        visibleRect: [0, 0, 390, 844],
      },
      {
        ...paint,
        path: '0/0',
        tag: 'bake-container',
        role: 'box',
        rect: [40, 241, 200, 66],
        visibleRect: [40, 241, 200, 66],
      },
    ],
  };
  assert.equal(compareTrees(healthyNative, web).ok, true);

  // Hidden / unattached UIView zeroed by iOS layout dump fails compareTrees.
  const hiddenNative = {
    document: [390, 844],
    nodes: [
      { ...paint, path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, 390, 844] },
      {
        ...paint,
        path: '0/0',
        tag: 'bake-container',
        role: 'box',
        rect: [0, 0, 0, 0],
        isHidden: true,
        onScreen: false,
      },
    ],
  };
  assert.equal(compareTrees(hiddenNative, web).ok, false);
});

test('PR B calibration 2: textAA cut nodes require native ink and never forgive missing text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-cut-'));
  try {
    const w = 72;
    const h = 32;
    const bg: [number, number, number] = [244, 245, 247];
    const ink: [number, number, number] = [28, 32, 39];
    const rect = [6, 26, 40, 16]; // 6 of 16 px on screen -> cut by bottom viewport edge
    const strokes: [number, number, number, number][] = [
      [9, 28, 3, 10],
      [15, 28, 6, 3],
      [25, 28, 3, 10],
      [31, 28, 8, 3],
    ];
    const render = (name: string, drawText: boolean, tint: [number, number, number] = ink) => {
      const p = join(dir, `${name}.png`);
      writeRgbPng(p, w, h, bg, drawText ? strokes.map((s) => ({ rect: s, color: tint })) : []);
      return p;
    };
    const webPng = render('web', true);
    const noTextPng = render('notext', false);
    const missingNativePng = render('missing-native', false);
    const presentNativePng = render('present-native', true, [38, 42, 49]);

    const tree = { document: [w, 60], nodes: [{ path: '0', tag: 'p', role: 'text', rect }] };
    const web = {
      document: [w, 60],
      nodes: [
        { path: '0', tag: 'p', sel: 'p.pill', rect, text: '-14.43%', color: '#1c2027ff', smoothing: 'antialiased' },
      ],
    };

    // Missing/invisible text on native must NOT be forgiven as textAA.
    const missingAA = textAA(missingNativePng, webPng, noTextPng, 1, tree, web, TEXT_AA.mac);
    assert.equal(missingAA.nodes.length, 1);
    assert.equal(missingAA.nodes[0].cut, true);
    assert.equal(missingAA.nodes[0].ok, false);
    assert.equal(missingAA.failures.length, 1);
    assert.match(missingAA.failures[0].why[0], /cut text missing ink/);
    const missingPx = comparePixelsAttributed(
      missingNativePng,
      webPng,
      join(dir, 'diff-missing.png'),
      1,
      tree,
      web,
      [],
      PIXEL_TOLERANCES,
      missingAA,
    );
    assert.equal(missingPx.ok, false);
    assert.ok(missingPx.diffPixels > 0);

    // Real cut glyphs drawn on native still pass textAA.
    const presentAA = textAA(presentNativePng, webPng, noTextPng, 1, tree, web, TEXT_AA.mac);
    assert.equal(presentAA.nodes[0].cut, true);
    assert.equal(presentAA.nodes[0].ok, true);
    assert.equal(presentAA.failures.length, 0);
    assert.ok(presentAA.nodes[0].nativeInk > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 3: scrollEdgeMask is strictly iOS 26+ and tightened to measured 4 pt height', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-scroll-edge-'));
  try {
    assert.equal(SCROLL_EDGE_PT, 4);
    const barDump = (os: string | undefined, extra: Record<string, unknown> = {}) => ({
      ...(os !== undefined ? { os } : {}),
      navigationBar: { frame: [0, 62, 402, 54] },
      viewportInWindow: [0, 116, 402, 724],
      contentOffset: [0, 126],
      ...extra,
    });

    // Strictly iOS 26+ only.
    assert.deepEqual(scrollEdgeMask(barDump('26.4'), [0, 126], 402, 'ios'), [
      { id: 'scroll edge effect', rect: [0, 126, 402, 4] },
    ]);
    assert.equal(scrollEdgeMask(barDump('26.0'), [0, 126], 402, 'ios').length, 1);
    assert.deepEqual(scrollEdgeMask(barDump('18.5'), [0, 126], 402, 'ios'), []);
    assert.deepEqual(scrollEdgeMask(barDump('25.9'), [0, 126], 402, 'ios'), []);
    assert.deepEqual(scrollEdgeMask(barDump(undefined), [0, 126], 402, 'ios'), []);
    for (const platform of ['android', 'mac', 'windows', 'web']) {
      assert.deepEqual(scrollEdgeMask(barDump('26.4'), [0, 126], 402, platform), [], `${platform} must not mask`);
    }

    // Content at y = 10..24 pt (previously hidden under old 30 pt mask) is NOT masked and fails pixels.
    const w = 128;
    const h = 128;
    const webPng = join(dir, 'web.png');
    const shadeOnlyPng = join(dir, 'shade-only.png');
    const defectAt12Png = join(dir, 'defect-at-12.png');
    writeRgbPng(webPng, w, h, [245, 245, 245]);
    // 15/255 scroll-edge shade strictly inside 0..4 pt passes on iOS 26.4.
    writeRgbPng(shadeOnlyPng, w, h, [245, 245, 245], [{ rect: [0, 0, w, 4], color: [230, 230, 230] }]);
    // Real content defect at y = 10..24 pt (inside old 30 pt band, outside tightened 4 pt band) MUST FAIL.
    writeRgbPng(defectAt12Png, w, h, [245, 245, 245], [{ rect: [16, 10, 48, 14], color: [220, 38, 38] }]);

    const dump = barDump('26.4');
    const web = {
      document: [w, 254],
      scroll: [0, 126],
      nodes: [{ path: '0', tag: 'div', sel: 'div', rect: [0, 0, w, 254] }],
    };
    const masks = scrollEdgeMask(dump, web.scroll, w, 'ios');

    const shadeRes = comparePixelsAttributed(shadeOnlyPng, webPng, join(dir, 'diff-shade.png'), 1, web, web, masks);
    assert.equal(shadeRes.ok, true);

    const defectRes = comparePixelsAttributed(defectAt12Png, webPng, join(dir, 'diff-defect.png'), 1, web, web, masks);
    assert.equal(defectRes.ok, false);
    assert.ok(defectRes.diffPixels >= 48 * 14);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 4: mostly-masked tiles cannot hide real defects in their unmasked sliver', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-masked-tile-'));
  try {
    // 320x320 viewport so a 96 px defect stays under global maxDiffRatio (96 / 101472 < 0.001)
    // and can ONLY be caught by the per-tile check on the mostly-masked tile.
    const w = 320;
    const h = 320;
    const webPng = join(dir, 'web.png');
    const brokenSliverPng = join(dir, 'broken-sliver.png');
    const strayPixelPng = join(dir, 'stray-pixel.png');
    writeRgbPng(webPng, w, h, [250, 250, 250]);
    // Mask covers rows y = 0..26 (with +2 px dilation -> y = 0..28, leaving 3 rows * 32 = 96 px unmasked in tile 0,0).
    const masks = [{ id: 'control 0/0', rect: [0, 0, 32, 26] }];
    // Fill the unmasked 3x32 = 96 px sliver (y = 29..31, x = 0..31) with a red defect (mirrors app-a11y-dark).
    writeRgbPng(brokenSliverPng, w, h, [250, 250, 250], [{ rect: [0, 29, 32, 3], color: [220, 38, 38] }]);
    // Single stray pixel in the same sliver stays below 4% floor (1 / 96 = 1.04% <= 4%).
    writeRgbPng(strayPixelPng, w, h, [250, 250, 250], [{ rect: [10, 30, 1, 1], color: [220, 38, 38] }]);

    const tree = { document: [w, h], nodes: [{ path: '0', tag: 'div', sel: 'div', rect: [0, 0, w, h] }] };

    const broken = comparePixelsAttributed(
      brokenSliverPng,
      webPng,
      join(dir, 'diff-broken.png'),
      1,
      tree,
      tree,
      masks,
      PIXEL_TOLERANCES,
    );
    assert.ok(broken.diffRatio <= PIXEL_TOLERANCES.maxDiffRatio, 'global diff stays under 0.1%');
    assert.equal(broken.ok, false, 'mostly-masked tile defect must fail per-tile limit');
    assert.ok(broken.worstTile.ratio > PIXEL_TOLERANCES.maxTileDiffRatio);

    const stray = comparePixelsAttributed(
      strayPixelPng,
      webPng,
      join(dir, 'diff-stray.png'),
      1,
      tree,
      tree,
      masks,
      PIXEL_TOLERANCES,
    );
    assert.equal(stray.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 5: compareFlicker fails localized tile flicker below the global diffRatio ceiling', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-flicker-'));
  try {
    // 640x640 = 409,600 px -> global maxDiffRatio (0.0001) allows up to 40 px globally.
    // A localized 6x6 = 36 px flicker in one 32x32 tile (3.52% of the tile) passed under old
    // maxTileDiffRatio = 1, but must fail under the tightened FLICKER_TOLERANCES.maxTileDiffRatio.
    assert.equal(FLICKER_TOLERANCES.maxTileDiffRatio, 0.004);
    const w = 640;
    const h = 640;
    const snapPng = join(dir, 'snap.png');
    const flickeredPng = join(dir, 'flickered.png');
    const cleanPng = join(dir, 'clean.png');
    writeRgbPng(snapPng, w, h, [248, 250, 252]);
    writeRgbPng(cleanPng, w, h, [248, 250, 252]);
    writeRgbPng(flickeredPng, w, h, [248, 250, 252], [{ rect: [70, 70, 6, 6], color: [37, 99, 235] }]);

    const web = {
      document: [w, h],
      nodes: [
        { path: '0', tag: 'div', sel: 'div.app', rect: [0, 0, w, h] },
        { path: '0/0', tag: 'div', sel: 'div.appbar', rect: [64, 64, 64, 32] },
      ],
    };

    const bad = compareFlicker(snapPng, flickeredPng, join(dir, 'diff-bad.png'), 1, web);
    assert.equal(bad.diffPixels, 36);
    assert.ok(bad.diffRatio <= FLICKER_TOLERANCES.maxDiffRatio, 'global diffRatio stays within 0.01%');
    assert.equal(bad.ok, false, 'localized tile flicker must fail tightened flicker tile limit');
    assert.ok(bad.worstTile.ratio > FLICKER_TOLERANCES.maxTileDiffRatio);

    const good = compareFlicker(snapPng, cleanPng, join(dir, 'diff-good.png'), 1, web);
    assert.equal(good.ok, true);
    assert.equal(good.diffPixels, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 6: controlShift reports copied height and fails closed when copied band holds content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-controlshift-'));
  try {
    const w = 60;
    const h = 60;
    const bg: [number, number, number] = [250, 250, 250];
    const blue: [number, number, number] = [48, 96, 192];
    const webCtl: [number, number, number, number] = [5, 5, 20, 10];
    const natCtl: [number, number, number, number] = [5, 5, 20, 16];
    const webBox: [number, number, number, number] = [5, 20, 30, 10];
    const natBox: [number, number, number, number] = [5, 26, 30, 10];

    const node = (path: string, rect: [number, number, number, number], role = 'box') => ({
      path,
      tag: 'div',
      role,
      rect,
    });
    const web = { document: [w, h], nodes: [node('0', [0, 0, w, h]), node('0/0', webCtl), node('0/1', webBox)] };
    const native = {
      document: [w, h + 6],
      nodes: [node('0', [0, 0, w, h + 6]), node('0/0', natCtl, 'control'), node('0/1', natBox)],
    };
    const tr = {
      ok: true,
      rects: [
        { path: '0/0', platform: true, native: natCtl, web: webCtl },
        { path: '0/1', byPlatformControl: true, native: natBox, web: webBox },
      ],
    };

    const natPng = join(dir, 'native.png');
    writeRgbPng(natPng, w, h, bg, [
      { rect: natCtl, color: [120, 120, 120] },
      { rect: natBox, color: blue },
    ]);

    // Case A: bottom 6 px band pushed off native capture is empty background padding -> passes and reports copiedHeight = 6.
    const emptyWebPng = join(dir, 'web-empty-bottom.png');
    writeRgbPng(emptyWebPng, w, h, bg, [
      { rect: webCtl, color: [200, 200, 200] },
      { rect: webBox, color: blue },
    ]);
    const okShift = controlShift(natPng, native, web, tr, 1, join(dir, 'aligned-ok.png'), emptyWebPng);
    assert.ok(okShift);
    assert.equal(okShift.ok, true);
    assert.equal(okShift.copiedHeight, 6);
    assert.equal(okShift.copiedPixels, 6 * w);
    assert.equal(okShift.copiedContentPixels, 0);
    assert.deepEqual(okShift.copiedBand, [54, 60]);
    const okPx = comparePixelsAttributed(
      okShift.png,
      emptyWebPng,
      join(dir, 'diff-ok.png'),
      1,
      okShift.tree,
      web,
      platformMasks(okShift.tree, okShift.masks),
    );
    assert.equal(okPx.ok, true);

    // Case B: bottom 6 px copied band holds real content (blue footer bar) -> MUST FAIL CLOSED.
    const contentWebPng = join(dir, 'web-content-bottom.png');
    writeRgbPng(contentWebPng, w, h, bg, [
      { rect: webCtl, color: [200, 200, 200] },
      { rect: webBox, color: blue },
      { rect: [5, 55, 30, 4], color: blue },
    ]);
    const badShift = controlShift(natPng, native, web, tr, 1, join(dir, 'aligned-bad.png'), contentWebPng);
    assert.ok(badShift);
    assert.equal(badShift.copiedHeight, 6);
    assert.equal(badShift.copiedContentPixels, 30 * 4);
    assert.equal(badShift.ok, false);
    assert.match(badShift.reason ?? '', /6 CSS px/);
    assert.match(badShift.reason ?? '', /120 non-background content/);
    const badPx = comparePixelsAttributed(
      badShift.png,
      contentWebPng,
      join(dir, 'diff-bad.png'),
      1,
      badShift.tree,
      web,
      platformMasks(badShift.tree, badShift.masks),
    );
    assert.equal(badPx.ok, false, 'controlShift must not forge Chromium content pixels into aligned native PNG');
    assert.ok(badPx.diffPixels >= 30 * 4);

    // Case C: solid full-bleed colored footer filling 100% of the copied 6 px band -> ALSO FAILS CLOSED.
    const solidFooterWebPng = join(dir, 'web-solid-footer.png');
    writeRgbPng(solidFooterWebPng, w, h, bg, [
      { rect: webCtl, color: [200, 200, 200] },
      { rect: webBox, color: blue },
      { rect: [0, 54, w, 6], color: [30, 41, 59] },
    ]);
    const solidShift = controlShift(natPng, native, web, tr, 1, join(dir, 'aligned-solid.png'), solidFooterWebPng);
    assert.ok(solidShift);
    assert.equal(solidShift.copiedHeight, 6);
    assert.equal(solidShift.copiedContentPixels, w * 6);
    assert.equal(solidShift.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR B calibration 8: header role is masked only on iOS and Android, and compared on macOS and Windows GPUI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-prb-header-role-'));
  try {
    assert.equal(PLATFORM_ROLES.has('header'), false);
    assert.equal(platformRolesFor('macos').has('header'), false);
    assert.equal(platformRolesFor('mac').has('header'), false);
    assert.equal(platformRolesFor('windows').has('header'), false);
    assert.equal(platformRolesFor('ios').has('header'), true);
    assert.equal(platformRolesFor('android').has('header'), true);

    const w = 128;
    const h = 128;
    const headerRect: [number, number, number, number] = [0, 0, w, 48];
    const webPng = join(dir, 'web.png');
    const brokenHeaderPng = join(dir, 'broken-header.png');
    writeRgbPng(webPng, w, h, [248, 250, 252], [{ rect: headerRect, color: [15, 23, 42] }]);
    // Defect inside the header bar (red stripe) while body below matches Chromium identically.
    writeRgbPng(
      brokenHeaderPng,
      w,
      h,
      [248, 250, 252],
      [
        { rect: headerRect, color: [15, 23, 42] },
        { rect: [16, 12, 64, 24], color: [220, 38, 38] },
      ],
    );

    const web = {
      document: [w, h],
      nodes: [
        { ...paint, path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, w, h] },
        { ...paint, path: '0/0', tag: 'header', sel: 'header.bar', rect: headerRect, background: '#0f172aff' },
      ],
    };
    const native = {
      document: [w, h],
      nodes: [
        { ...paint, path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, w, h] },
        { ...paint, path: '0/0', tag: 'bake-header', role: 'header', rect: headerRect, background: '#dc2626ff' },
      ],
    };

    // On macOS and Windows (core's ui.css, as on the web), header is NOT masked: both pixels and paint fail.
    for (const platform of ['macos', 'mac', 'windows']) {
      const masks = platformMasks(native, [], platform);
      assert.deepEqual(masks, [], `${platform} must not mask header nodes`);
      const px = comparePixelsAttributed(
        brokenHeaderPng,
        webPng,
        join(dir, `diff-${platform}.png`),
        1,
        native,
        web,
        masks,
        PIXEL_TOLERANCES,
      );
      assert.equal(px.ok, false, `${platform} must fail on a pixel defect inside the header`);
      assert.ok(px.diffPixels >= 64 * 24);
      assert.ok(px.nodesHit.some((n: { path: string }) => n.path === '0/0'));

      const tr = compareTrees(native, web, { platform });
      assert.equal(tr.ok, false, `${platform} must compare header paint/geometry against Chromium`);
      assert.ok(
        tr.paint.some((p: { path: string; prop: string }) => p.path === '0/0' && p.prop === 'background-color'),
      );
    }

    // On iOS and Android (OS-drawn bars), header stays masked as platform UI.
    for (const platform of ['ios', 'android']) {
      const masks = platformMasks(native, [], platform);
      assert.equal(masks.length, 1, `${platform} must mask OS-drawn header bar`);
      assert.equal(masks[0].id, 'header 0/0');
      const px = comparePixelsAttributed(
        brokenHeaderPng,
        webPng,
        join(dir, `diff-${platform}.png`),
        1,
        native,
        web,
        masks,
        PIXEL_TOLERANCES,
      );
      assert.equal(px.ok, true, `${platform} OS-drawn header stays masked`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
