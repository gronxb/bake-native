import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { caughtBy, paintTree } from './cell.ts';
import {
  comparePixelsAttributed,
  compareTrees,
  PIXEL_TOLERANCES,
  PLATFORM_ROLES,
  platformMasks,
  TEXT_AA,
  textAA,
} from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { MUTATIONS } from './variants.ts';

const box = { path: '0', rect: [0, 0, 100, 20] };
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
        { path: '0', tag: 'div', sel: 'div.page', rect: [0, 0, w, h] },
        { path: '0/0', tag: 'div', sel: 'div.modal', rect: [0, 0, w, h] },
        { path: '0/0/0', tag: 'div', sel: 'div.modal-card', rect: [16, 24, 88, 72] },
        { path: '0/0/0/0', tag: 'span', sel: 'span.modal-title', rect: [24, 34, 72, 20], text: 'Invite' },
      ],
    };

    for (const modalRole of ['sheet', 'box']) {
      const native = {
        document: [w, h],
        nodes: [
          { path: '0', tag: 'bake-container', role: 'box', rect: [0, 0, w, h] },
          { path: '0/0', tag: 'bake-modal', role: modalRole, rect: [0, 0, w, h] },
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
