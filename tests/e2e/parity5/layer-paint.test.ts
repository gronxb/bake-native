import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { comparePixelsAttributed, PIXEL_TOLERANCES, TEXT_AA, textAA } from './compare.ts';
import { layerCuts, type Rect } from './layer-paint.ts';

const W = 96;
const H = 64;
const SCREEN: Rect = [0, 0, W, H];
const MENU: Rect = [40, 0, 24, 40];
const TEXT: Rect = [4, 8, 88, 24];
type Paint = { background?: string; paints?: string[] };
const CLEAR: Paint = { background: '#00000000', paints: [] };

/** Vertical strokes under a full-screen layer that holds a backdrop and an opaque menu. `edge` is
 *  the coverage of the pixel beside each stroke: rasterizers differ there and nowhere else. */
function capture(edge: number, glyphs = true, ink = [0, 0, 0], tint = 0) {
  const png = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const menu = x >= MENU[0] && x < MENU[0] + MENU[2] && y < MENU[3];
      const inText = glyphs && y >= 12 && y < 28 && x >= 8 && x < 88;
      const a = !inText ? 0 : x % 6 === 2 || x % 6 === 3 ? 1 : x % 6 === 1 ? edge : x % 6 === 4 ? 0.4 - edge : 0;
      for (let c = 0; c < 3; c++) {
        const page = (255 + (ink[c] - 255) * a) * (1 - tint);
        png.data[i + c] = menu ? 230 : Math.round(page);
      }
      png.data[i + 3] = 255;
    }
  return PNG.sync.write(png);
}

/** The verdict on a page whose native glyph edges differ from Chromium's, under the given backdrop. */
function judge(o: { web?: Paint; native?: Paint; ink?: number[]; tint?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-layer-'));
  try {
    const file = (name: string, data: Buffer) => {
      writeFileSync(join(dir, name), data);
      return join(dir, name);
    };
    const tint = o.tint ?? 0;
    const nativePng = file('native.png', capture(0.28, true, o.ink, tint));
    const webPng = file('web.png', capture(0.12, true, undefined, tint));
    const noText = file('notext.png', capture(0, false, undefined, tint));
    const nodes = (backdrop: Paint) => [
      { path: '0', tag: 'div', role: 'box', rect: SCREEN, ...CLEAR },
      {
        path: '0/0',
        tag: 'span',
        sel: 'span',
        role: 'text',
        rect: TEXT,
        text: 'Manage notifications',
        color: '#000000ff',
        background: '#00000000',
        smoothing: 'antialiased',
        paints: ['text'],
      },
      { path: '0/1', tag: 'div', role: 'box', rect: SCREEN, ...CLEAR },
      { path: '0/1/0', tag: 'button', role: 'box', rect: SCREEN, ...backdrop },
      { path: '0/1/1', tag: 'div', role: 'box', rect: MENU, background: '#e6e6e6ff', paints: ['background', 'border'] },
    ];
    const web: any = { document: [W, H], scroll: [0, 0], nodes: nodes(o.web ?? CLEAR) };
    // `occluders` is what the dump had before `layers`: the same layer, as one box.
    web.nodes[1].occluders = [SCREEN];
    web.nodes[1].layers = [{ path: '0/1', rect: SCREEN, paints: true }];
    const native = { document: [W, H], nodes: nodes(o.native ?? CLEAR) };
    const text = textAA(nativePng, webPng, noText, 1, native, web, TEXT_AA.windows, { platform: 'windows' });
    const px = comparePixelsAttributed(
      nativePng,
      webPng,
      join(dir, 'diff.png'),
      1,
      native,
      web,
      [],
      PIXEL_TOLERANCES,
      text,
    );
    return { ok: px.ok && !text.failures.length, text, px };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('#449: glyph edges under a backdrop that paints nothing on both sides pass beside an opaque menu', () => {
  const r = judge();
  assert.deepEqual(r.text.failures, []);
  assert.equal(r.px.ok, true);
  assert.equal(r.text.allow(13, 20), true, 'an uncovered glyph edge is allowed');
  for (let x = MENU[0]; x < MENU[0] + MENU[2]; x++)
    assert.equal(r.text.allow(x, 20), false, 'the menu keeps its own pixels');
});

test('calibration: a 1% tint over the text still fails, on either side', () => {
  const tint = { background: '#00000003', paints: ['background'] };
  assert.equal(judge({ web: tint, native: tint, tint: 0.01 }).px.ok, false);
  assert.equal(judge({ web: tint }).px.ok, false);
  assert.equal(judge({ native: tint }).px.ok, false);
});

test.each(['backdrop-filter', 'filter', 'box-shadow', 'outline', 'border', 'image', 'some-new-paint'])(
  'calibration: a transparent backdrop with %s still fails, on either side',
  (kind) => {
    const paints = { background: '#00000000', paints: [kind] };
    assert.equal(judge({ web: paints, native: paints }).px.ok, false);
    assert.equal(judge({ web: paints }).px.ok, false);
    assert.equal(judge({ native: paints }).px.ok, false);
  },
);

test('calibration: a wrong text colour under a backdrop that paints nothing still fails', () => {
  const r = judge({ ink: [220, 0, 0] });
  assert.equal(r.px.ok, false);
  assert.ok(r.text.failures[0].why.some((w: string) => w.includes('not a mix of the text colour')));
});

test('calibration: paint a dump does not record counts as paint', () => {
  const unknown = { background: '#00000000' };
  assert.equal(judge({ native: unknown }).px.ok, false);
  assert.equal(judge({ web: unknown }).px.ok, false);
});

test('a layer that paints nothing on the web cuts only what native says it paints', () => {
  const layer = { path: '1', rect: SCREEN, paints: false };
  const node = (paint: Paint) => [{ path: '1', rect: SCREEN, ...paint }];
  assert.deepEqual(layerCuts(layer, node(CLEAR), node(CLEAR)), []);
  assert.deepEqual(layerCuts(layer, node(CLEAR), node({ background: '#00000000' })), []);
  assert.deepEqual(layerCuts(layer, node(CLEAR), node({ background: '#00000003' })), [SCREEN]);
  assert.deepEqual(layerCuts(layer, node(CLEAR), node({ paints: ['backdrop-filter'] })), [SCREEN]);
});

test('a box native has no node for, or a layer outside the dump, counts as painting', () => {
  const layer = { path: '1', rect: SCREEN, paints: true };
  const web = [
    { path: '1', rect: SCREEN, ...CLEAR },
    { path: '1/0', rect: MENU, ...CLEAR },
  ];
  assert.deepEqual(layerCuts(layer, web, web), []);
  assert.deepEqual(layerCuts(layer, web, web.slice(0, 1)), [MENU]);
  assert.deepEqual(layerCuts({ ...layer, path: null }, web, web), [SCREEN]);
  assert.deepEqual(layerCuts(layer, [], []), [SCREEN]);
});

const SCRIM = '#00000033';
const DIMMED: Paint = { background: SCRIM, paints: ['background'] };
const dimmer = { path: '1', rect: SCREEN, paints: true, dims: SCRIM };
const under = { rect: TEXT, overlays: [SCRIM] };
type Box = Paint & { rect?: Rect; transformed?: boolean };
const scrimAndMenu = (o: Box = {}) => [
  { path: '1', rect: SCREEN, ...DIMMED, ...o },
  { path: '1/0', rect: MENU, background: '#e6e6e6ff', paints: ['background'] },
];

test('#449: a layer that only dims the text cuts the boxes on it, not itself', () => {
  assert.deepEqual(layerCuts(dimmer, scrimAndMenu(), scrimAndMenu(), under), [MENU, MENU]);
});

test.each<[string, { web?: Box; native?: Box; layer?: Partial<typeof dimmer>; text?: Partial<typeof under> }]>([
  ['web.ts found more than a plain colour (radius, opacity, image, clip)', { layer: { dims: undefined } }],
  ['the text is not judged in the dimmed colour', { text: { overlays: undefined } }],
  ['the text is judged in another dimmed colour', { text: { overlays: ['#00000040'] } }],
  ['native dims with another colour', { native: { background: '#00000040' } }],
  ['native does not dim', { native: { background: '#00000000', paints: [] } }],
  ['native blurs too', { native: { paints: ['background', 'backdrop-filter'] } }],
  ['native draws an image', { native: { paints: ['image'] } }],
  ['native does not record its paint', { native: { paints: undefined } }],
  ['native moves the layer', { native: { transformed: true } }],
  ['Chromium moves the layer', { web: { transformed: true } }],
  ['native puts the layer 1 px lower', { native: { rect: [0, 1, W, H] } }],
  ['the edge of the layer runs through the letters', { web: { rect: [0, 0, W, 20] }, native: { rect: [0, 0, W, 20] } }],
  ['the layer starts inside the text', { web: { rect: [5, 0, W, H] }, native: { rect: [5, 0, W, H] } }],
])('calibration: the layer still takes the text when %s', (_, o) => {
  const web = scrimAndMenu(o.web);
  const native = scrimAndMenu(o.native);
  const cuts = layerCuts({ ...dimmer, ...o.layer }, web, native, { ...under, ...o.text });
  assert.ok(cuts.some((c) => c[2] >= W - 5 && c[3] >= 20 && c !== MENU));
});

test('calibration: without its text, or with no native node, a dimming layer cuts as before', () => {
  assert.ok(layerCuts(dimmer, scrimAndMenu(), scrimAndMenu()).includes(SCREEN));
  assert.ok(layerCuts(dimmer, scrimAndMenu(), scrimAndMenu().slice(1), under).includes(SCREEN));
});
