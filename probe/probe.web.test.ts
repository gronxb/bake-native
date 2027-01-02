// The Chromium side of the text allowance under a layer: what web.ts records for each paint property.
// Needs Chromium, so the root config leaves it out like the other web.test.ts files.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run parity5/web.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { type Browser, chromium } from 'playwright';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { judge } from './cell.ts';
import { comparePixelsAttributed, PIXEL_TOLERANCES, TEXT_AA, textAA } from './compare.ts';
import { layerCuts } from './layer-paint.ts';
import { windowAround } from './page-view.ts';
import { out } from './variants.ts';
import { chromiumArgs, chromiumSnap, snapPage } from './web.ts';

test('Chromium records what each layer over a text paints', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-layer-web-'));
  try {
    const styles: Record<string, string> = {
      clear: 'background: rgba(255, 255, 255, 0); border: 1px solid transparent; box-shadow: 0 0 4px rgba(0, 0, 0, 0)',
      tint: 'background: rgba(0, 0, 0, 0.01)',
      blur: 'backdrop-filter: blur(4px)',
      filter: 'filter: grayscale(1)',
      shadow: 'box-shadow: 0 0 4px rgba(0, 0, 0, 0.01)',
      border: 'border: 1px solid rgb(10, 20, 0)',
      outline: 'outline: 1px solid red',
      gradient: 'background-image: linear-gradient(red, blue)',
    };
    const rows = Object.entries(styles).map(
      ([id, css]) =>
        `<div style="position: relative; height: 20px"><span>${id}</span>` +
        `<div style="position: absolute; inset: 0"><button style="all: unset; position: absolute; inset: 0; ${css}"></button></div></div>`,
    );
    const menu =
      '<div style="position: relative; height: 40px"><span style="display: block">menu</span>' +
      '<div style="position: absolute; inset: 0"><button style="all: unset; position: absolute; inset: 0"></button>' +
      '<div style="position: absolute; left: 10px; top: 0; width: 60px; height: 30px; background: white"></div></div></div>';
    const site = join(dir, 'site');
    mkdirSync(site);
    writeFileSync(
      join(site, 'index.html'),
      `<!doctype html><body style="margin: 0"><div id="root">${rows.join('')}${menu}</div></body>`,
    );
    const dump = await chromiumSnap({
      webDir: site,
      width: 200,
      height: 240,
      scale: 1,
      scheme: 'light',
      json: join(dir, 'web.json'),
      png: join(dir, 'web.png'),
    });
    const at = (path: string) => dump.nodes.find((n: any) => n.path === path);
    const got = Object.keys(styles).map((id, i) => [id, at(`${i}/1/0`).paints, at(`${i}/0`).layers[0].paints]);
    assert.deepEqual(got, [
      ['clear', [], false],
      ['tint', ['background'], true],
      ['blur', ['backdrop-filter'], true],
      ['filter', ['filter'], true],
      ['shadow', ['box-shadow'], true],
      ['border', ['border'], true],
      ['outline', ['outline'], true],
      ['gradient', ['image'], true],
    ]);
    const k = rows.length;
    const [layer] = at(`${k}/0`).layers;
    assert.deepEqual(layer, { path: `${k}/1`, rect: [0, k * 20, 200, 40], paints: true });
    assert.deepEqual(layerCuts(layer, dump.nodes, dump.nodes), [
      [10, k * 20, 60, 30],
      [10, k * 20, 60, 30],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('Chromium records a scrim that lets taps through, and leaves the page as it was', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-scrim-web-'));
  try {
    const site = join(dir, 'site');
    mkdirSync(site);
    const layer = (css: string, inner = '') =>
      `<div style="position: relative; height: 40px"><span style="display: block; height: 40px">text</span>` +
      `<div style="position: absolute; inset: 0; ${css}">${inner}</div></div>`;
    writeFileSync(
      join(site, 'index.html'),
      `<!doctype html><body style="margin: 0"><div id="root">` +
        layer('pointer-events: none; background: rgba(0, 0, 0, 0.2)') +
        layer('background: rgba(0, 0, 0, 0.2)') +
        layer('pointer-events: none') +
        layer(
          'pointer-events: none; background: rgba(0, 0, 0, 0.2)',
          '<p style="margin: 0; height: 40px; background: white">over</p>',
        ) +
        layer('background: rgba(0, 0, 0, 0.2); bottom: 1px') +
        layer('bottom: 1px', '<div style="height: 39px; background: rgba(0, 0, 0, 0.2)"></div>') +
        `</div></body>`,
    );
    const dump = await chromiumSnap({
      webDir: site,
      width: 200,
      height: 240,
      scale: 1,
      scheme: 'light',
      json: join(dir, 'web.json'),
      png: join(dir, 'web.png'),
    });
    const text = (row: number) => dump.nodes.find((n: any) => n.path === `${row}/0`);
    // The same dimming, whether or not the scrim takes the taps.
    assert.deepEqual(text(0).overlays, ['#00000033']);
    assert.deepEqual(text(1).overlays, ['#00000033']);
    // Planted faults: nothing is dimmed under a clear layer, and an opaque box on the scrim still
    // takes the text under it.
    assert.equal(text(2).overlays, undefined);
    assert.equal(text(3).overlays, undefined);
    assert.equal(text(3).layers?.[0].paints, true);
    // A scrim that ends inside the text dims only a part of it: the layer keeps its pixels.
    for (const row of [4, 5]) {
      assert.equal(text(row).overlays, undefined);
      assert.deepEqual(
        text(row).layers.map((l: any) => [l.paints, l.rect[3]]),
        [[true, 39]],
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('Chromium names the colour of a layer that only dims the text under it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-dims-web-'));
  try {
    const site = join(dir, 'site');
    mkdirSync(site);
    const dim = 'background-color: rgba(0, 0, 0, 0.2)';
    // [name, the layer, an empty box around the layer, the box around text and layer, the expected colour]
    const cases: [string, string, string, string, string | undefined][] = [
      ['plain', dim, '', '', '#00000033'],
      ['shared parent faded', dim, '', 'opacity: 0.5', '#00000033'],
      ['radius', `${dim}; border-radius: 8px`, '', '', undefined],
      ['one round corner', `${dim}; border-bottom-right-radius: 8px`, '', '', undefined],
      ['faded', `${dim}; opacity: 0.5`, '', '', undefined],
      ['faded parent', dim, 'opacity: 0.5', '', undefined],
      ['gradient', `${dim}; background-image: linear-gradient(red, blue)`, '', '', undefined],
      ['blur', `${dim}; backdrop-filter: blur(4px)`, '', '', undefined],
      ['moved', `${dim}; transform: translateX(1px)`, '', '', undefined],
      ['moved parent', dim, 'transform: translateX(1px)', '', undefined],
      ['filtered parent', dim, 'filter: invert(1)', '', undefined],
      ['blended', `${dim}; mix-blend-mode: screen`, '', '', undefined],
      ['clipped', `${dim}; clip-path: inset(0 0 10px 0)`, '', '', undefined],
      ['border', `${dim}; border: 1px solid red`, '', '', undefined],
      ['opaque', 'background-color: black', '', '', undefined],
    ];
    const rows = cases.map(
      ([name, layer, parent, shared]) =>
        `<div style="position: relative; height: 40px; ${shared}"><span style="display: block; height: 40px">${name}</span>` +
        `<div style="position: absolute; left: 0; top: 0; ${parent}"><div style="position: absolute; width: 200px; height: 40px; ${layer}">` +
        '<div style="position: absolute; left: 10px; top: 10px; width: 60px; height: 20px; background: white"></div></div></div></div>',
    );
    writeFileSync(
      join(site, 'index.html'),
      `<!doctype html><body style="margin: 0"><div id="root">${rows.join('')}</div></body>`,
    );
    const dump = await chromiumSnap({
      webDir: site,
      width: 200,
      height: 40 * cases.length,
      scale: 1,
      scheme: 'light',
      json: join(dir, 'web.json'),
      png: join(dir, 'web.png'),
    });
    const found = cases.map(([name], i) => {
      const layers = dump.nodes.find((n: any) => n.path === `${i}/0`).layers ?? [];
      assert.ok(layers.length, name);
      return [name, layers.find((l: any) => l.dims)?.dims];
    });
    assert.deepEqual(
      found,
      cases.map(([name, , , , color]) => [name, color]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('light letters that a host leaves bright above the dimming still fail', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-bright-web-'));
  try {
    const css =
      'margin: 0; position: absolute; left: 10px; top: 10px; width: 280px; height: 60px; color: #f5f5f7; font: 16px/20px Arial';
    const words = 'Page content under the backdrop';
    const snap = async (name: string, own: string, above: string) => {
      const site = join(dir, name);
      mkdirSync(site);
      writeFileSync(
        join(site, 'index.html'),
        `<!doctype html><body style="margin: 0; background: #1c1c1e"><div id="root"><p style="${css}; ${own}">${words}</p>` +
          '<div style="position: absolute; left: 0; top: 0; width: 300px; height: 100px; background: rgba(0, 0, 0, 0.2)">' +
          `<div style="position: absolute; left: 100px; top: 40px; width: 80px; height: 40px; background: #888"></div></div>${above}</div></body>`,
      );
      const png = join(dir, `${name}.png`);
      const pngNoText = join(dir, `${name}-notext.png`);
      const json = join(dir, `${name}.json`);
      const dump = await chromiumSnap({
        webDir: site,
        width: 300,
        height: 100,
        scale: 1,
        scheme: 'light',
        json,
        png,
        pngNoText,
      });
      return { dump, png, pngNoText };
    };
    const web = await snap('web', '', '');
    const bright = await snap(
      'bright',
      'visibility: hidden',
      `<p style="${css}; clip-path: inset(0 0 30px 0)">${words}</p>`,
    );
    const nodes = web.dump.nodes.map((n: any) => ({ ...n, role: n.text ? 'text' : 'view' }));
    const native = { source: 'windows', viewport: [300, 100], nodes };
    const judge = (png: string) => {
      const text = textAA(png, web.png, web.pngNoText, 1, native, web.dump, TEXT_AA.windows, { platform: 'windows' });
      const diff = join(dir, 'diff.png');
      const px = comparePixelsAttributed(png, web.png, diff, 1, native, web.dump, [], undefined, text);
      return { ok: px.ok, letters: text.nodes.find((n: any) => n.text === words) };
    };
    const same = judge(web.png);
    assert.equal(same.ok, true);
    assert.equal(same.letters.inkRatio, 1);
    const wrong = judge(bright.png);
    assert.equal(wrong.ok, false);
    // Far outside both limits (ink 0.95 to 1.05, 5 % of the pixels in another colour), not by a hair.
    assert.ok(wrong.letters.inkRatio > 1.1, `ink ${wrong.letters.inkRatio}`);
    assert.ok(wrong.letters.why.some((w: string) => w.includes('not a mix of the text colour')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

// A small blur keeps the ink of a text, its centre and its colours, which is all that the allowance reads (#595). So
// nothing is allowed where a box visibly blurs the letters, and everything else is judged as before (#1720). Each test
// reports all its verdicts at once: none hides behind another.
// Side by side: a case mostly waits for the frames of its pages.
describe.concurrent('text behind a box that blurs its backdrop', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-backdrop-web-'));
  const launched = new Map<number, Promise<Browser>>();
  /** The one browser of a device scale. */
  const browserAt = (scale: number) => {
    if (!launched.has(scale)) launched.set(scale, chromium.launch({ args: chromiumArgs(scale) }));
    return launched.get(scale);
  };
  let browser: Browser;
  beforeAll(async () => {
    browser = await browserAt(SCALE);
  });
  afterAll(async () => {
    for (const each of launched.values()) await (await each).close();
    rmSync(dir, { recursive: true, force: true });
  });

  // The font of the repository, so that the letters are the same on every system. With `geometricPrecision` they can
  // stand between two pixels on Linux too.
  const FONT = 'Bake Parity Sans';
  const SCALE = 1;
  const faces = Object.entries({ Regular: 400, Bold: 700 }).map(([name, weight]) => {
    const data = readFileSync(new URL(`fonts/BakeParitySans-${name}.ttf`, import.meta.url)).toString('base64');
    return `@font-face { font-family: ${FONT}; font-weight: ${weight}; src: url(data:font/ttf;base64,${data}); }`;
  });
  const WORDS = 'Text behind a panel that blurs';
  const ON = 'Text on it';
  // Letters as a host may place them: a little beside Chromium's, and inside the allowance.
  const byQuarter = (scale: number) => `margin-left: ${0.25 / scale}px`;
  const MOVED = byQuarter(SCALE);
  const fill = 'position: absolute; inset: 0';
  const white = 'background: rgba(255, 255, 255, 0.4)';
  const black = 'background: rgba(0, 0, 0, 0.1)';
  const p = (words: string, css: string) =>
    `<p class="t" style="margin: 0; position: absolute; left: 10px; top: 10px; color: #1d1d1f; white-space: nowrap; text-rendering: geometricPrecision; font: 18px/26px ${FONT}; ${css}">${words}</p>`;
  const box = (css: string, inner = '') => `<div class="box" style="${fill}; ${css}">${inner}</div>`;
  const generated = (of: string, css: string, size = fill) => `<style>${of} { content: ""; ${size}; ${css} }</style>`;
  const CORNER = 'inset: auto 0 0 auto; margin: 0; padding: 0; border: 0; width: 20px; height: 10px; background: white';
  const ALL = 'inset: 0; margin: 0; padding: 0; border: 0; max-width: none; width: 600px; background: white';
  /** An open modal dialog or popover. */
  const top = (kind: 'dialog' | 'popover', backdrop: string, style = CORNER, inner = '') => {
    const [tag, attribute, open] =
      kind === 'dialog' ? ['dialog', '', 'showModal'] : ['div', ' popover="manual"', 'showPopover'];
    return (
      `<style>.${kind}::backdrop { ${backdrop} }</style><${tag} class="${kind}"${attribute} style="${style}">${inner}</${tag}>` +
      `<script>document.currentScript.previousElementSibling.${open}()</script>`
    );
  };

  let count = 0;
  const snap = async (html: string, o: Record<string, unknown> = {}) => {
    const file = join(dir, String(count++));
    mkdirSync(file);
    writeFileSync(
      join(file, 'index.html'),
      `<!doctype html><style>@layer utilities; ${faces.join('')}</style><body style="margin: 0; background: white"><div id="root"><div style="position: relative; height: 100px">${html}</div></div></body>`,
    );
    const [png, pngNoText, json] = ['.png', '-notext.png', '.json'].map((end) => file + end);
    const size = { width: 600, height: 100, scale: SCALE, scheme: 'light' };
    const dump = await chromiumSnap({ webDir: file, ...size, json, png, pngNoText, browser, ...o });
    return {
      png,
      pngNoText,
      dump,
      text: dump.nodes.find((n: any) => (n.text || n.ownText)?.startsWith('Text behind')),
    };
  };
  type Snap = Awaited<ReturnType<typeof snap>>;
  /** What a host draws: of its page only the picture is read. */
  const drawn = (html: string, o: Record<string, unknown> = {}) => snap(html, { ...o, pngNoText: undefined });
  /** The verdict, and whether the text behind the box fails by its ink, its place or its colour. */
  const judge = (native: Snap, web: Snap, allowance = true, platform: 'windows' | 'android' | 'ios' = 'windows') => {
    const nodes = web.dump.nodes.map((n: any) => ({ ...n, role: n.text || n.ownText ? 'text' : 'view' }));
    const host = { source: platform, viewport: web.dump.viewport, nodes };
    const { scale } = web.dump;
    const limits = [TEXT_AA[platform], { platform }] as const;
    const text = textAA(native.png, web.png, web.pngNoText, scale, host, web.dump, ...limits);
    const diff = join(dir, 'diff.png');
    const allowed = allowance ? text : undefined;
    return {
      ok: comparePixelsAttributed(native.png, web.png, diff, scale, host, web.dump, [], undefined, allowed).ok,
      textFails: text.failures.some((f) => f.path === web.text?.path),
    };
  };
  const passes = (native: Snap, web: Snap, allowance = true) => judge(native, web, allowance).ok;

  /** A page with the blur in place, or with the same boxes and none. `text`: the text that the blur is about. */
  type Page = (blur: string, text: string) => string;
  const blur2 = 'backdrop-filter: blur(2px)';
  const before = (css: string, size?: string) => generated('.box::before', css, size);
  /** Over the letters of the text, in a smaller box: their pixels belong to this one. */
  const lower = 'top: 12px; line-height: 20px';
  // `dims`: the colours that dim the text without the blur.
  const blurred: { name: string; page: Page; font?: string; blur?: string; dims?: string[] }[] = [
    { name: '2px over 18px', page: (b, t) => t + box(`${white}; ${b}`), dims: ['#ffffff66'] },
    {
      name: '4px over 32px',
      page: (b, t) => t + box(`${white}; ${b}`),
      font: `bold 32px/40px ${FONT}`,
      blur: 'backdrop-filter: blur(4px)',
      dims: ['#ffffff66'],
    },
    { name: 'a box that lets taps through', page: (b, t) => t + box(`pointer-events: none; ${b}`) },
    { name: '::before of a tint', page: (b, t) => before(b) + t + box(black), dims: ['#0000001a'] },
    { name: '::after of a tint', page: (b, t) => generated('.box::after', b) + t + box(black), dims: ['#0000001a'] },
    { name: 'a dialog', page: (b, t) => t + top('dialog', `${black}; ${b}`), dims: ['#0000001a'] },
    { name: 'a popover', page: (b, t) => t + top('popover', `${black}; ${b}`), dims: ['#0000001a'] },
    { name: 'a clear ::backdrop', page: (b, t) => t + top('dialog', `background: none; ${b}`) },
    {
      name: 'a box below a plain ::backdrop',
      page: (b, t) => t + box(`${white}; ${b}`) + top('dialog', black),
      dims: ['#0000001a'],
    },
    { name: 'a box below a clear box', page: (b, t) => t + box(`${white}; ${b}`) + box('') },
    { name: 'a box below a tint', page: (b, t) => t + box(b) + box(black), dims: ['#0000001a'] },
    { name: '::after of the text', page: (b, t) => generated('.t:first-of-type::after', b) + t },
    { name: '::after of a parent', page: (b, t) => generated('.parent::after', b) + `<div class="parent">${t}</div>` },
    {
      name: '::before larger than its element',
      page: (b, t) =>
        before(b, 'position: absolute; left: 0; top: 0; width: 600px; height: 60px') +
        t +
        '<div class="box" style="position: absolute; width: 12px; height: 12px"></div>',
    },
    {
      name: 'a blur beside another filter',
      page: (b, t) => t + box(b),
      blur: 'backdrop-filter: saturate(1.8) blur(2px)',
    },
    {
      name: 'a layer that opened after the one with the text',
      page: (b, t) => top('popover', '', `${ALL}; height: 100px`, t) + top('dialog', `${black}; ${b}`),
      dims: ['#0000001a'],
    },
    {
      name: 'text with a styled word in it',
      page: (b, t) => t.replace('panel', '<b>panel</b>') + box(`${white}; ${b}`),
      dims: ['#ffffff66'],
    },
    {
      name: 'text below the empty part of a title as wide as the box',
      page: (b, t) => t + box(`z-index: 1; ${white}; ${b}`, p('.', 'left: 0; right: 0; text-align: right')),
    },
    ...['opacity: 0', 'visibility: hidden'].flatMap((css) => {
      const unseen = p(WORDS, `${lower}; ${css}`);
      const dims = ['#ffffff66'];
      return [
        {
          name: `text below a text on the box with ${css}`,
          page: (b: string, t: string) => t + box(`${white}; ${b}`, unseen),
          dims: css === 'opacity: 0' ? undefined : dims,
        },
        {
          name: `text below a text behind the box with ${css}`,
          page: (b: string, t: string) => t + unseen + box(`${white}; ${b}`),
          dims,
        },
      ];
    }),
    {
      name: 'text below a text on the box in an element with opacity 0',
      page: (b, t) => t + box(`${white}; ${b}`, `<div style="opacity: 0">${p(WORDS, lower)}</div>`),
    },
    {
      name: 'text close to four texts that come first, on the box',
      page: (b, t) => box(`z-index: 1; ${white}; ${b}`, p('.', 'top: 34px').repeat(4)) + t,
      dims: ['#ffffff66'],
    },
    {
      name: 'text between the two ends of a title on the box',
      page: (b, t) =>
        t.replace('left: 10px', 'left: 100px') +
        box(`z-index: 1; ${white}; ${b}`, p('Left right', 'right: 10px; text-align-last: justify')),
    },
    {
      name: 'text between the two lines of a title on the box',
      page: (b, t) =>
        t.replace('left: 10px; top: 10px', 'left: 200px; top: 38px') +
        box(`z-index: 1; ${white}; ${b}`, p('One line<br>and two', 'left: 200px; top: 0; line-height: 52px')),
      dims: ['#ffffff66'],
    },
    {
      name: 'a blur that a style attribute makes important',
      page: (b, t) => t + box(`${white}; ${b && `${b} !important`}`),
      dims: ['#ffffff66'],
    },
    ...['', '::before'].map((of) => ({
      name: `a blur that a layer makes important, for ${of || 'an element'}`,
      page: (b: string, t: string) =>
        `<style>@layer utilities { #a${of} { ${b && `${b} !important`} } } #a::before { content: ""; ${fill} }</style>` +
        t +
        box(white).replace('<div', '<div id="a"'),
      dims: ['#ffffff66'],
    })),
    {
      name: 'a style attribute that wins over an important rule',
      page: (b, t) =>
        `<style>.box { backdrop-filter: none !important }</style>${t}` + box(`${white}; ${b && `${b} !important`}`),
      dims: ['#ffffff66'],
    },
  ];
  test.each(blurred)(
    '$name: a missing blur fails',
    async ({ page, font, blur = blur2, dims }) => {
      const face = font ? `font: ${font}` : '';
      const on = (css = '') => p(ON, `top: 64px; z-index: 2; ${css}`);
      const [web, webOn, plain, plainMoved] = await Promise.all([
        snap(page(blur, p(WORDS, face)) + on()),
        drawn(page(blur, p(WORDS, face)) + on(MOVED)),
        snap(page('', p(WORDS, face)) + on()),
        drawn(page('', p(WORDS, `${face}; ${MOVED}`)) + on()),
      ]);
      const found = {
        equal: passes(web, web),
        missingBlur: passes(plain, web),
        movedOn: passes(webOn, web),
        plain: passes(plain, plain),
        plainMoved: passes(plainMoved, plain),
        // SETUP: the moved letters need the allowance.
        plainMovedWithoutAllowance: passes(plainMoved, plain, false),
        plainDims: plain.text.overlays,
      };
      assert.deepEqual(found, {
        equal: true,
        missingBlur: false,
        movedOn: true,
        plain: true,
        plainMoved: true,
        plainMovedWithoutAllowance: false,
        plainDims: dims,
      });
    },
    60_000,
  );

  // In and right beside the lines of a text, as far as its allowance reaches, `blurred` names exactly the pixels where the
  // page with the blur and the page without it differ. Nothing but white is behind the letters, so each is one of theirs.
  const generatedWords = (of: string) => `<style>.t::${of} { content: " Generated words " }</style>`;
  test.each([
    ['one blur', 1, '', 'blur(2px)'],
    ['one blur at 1.25x', 1.25, '', 'blur(2px)'],
    ['another filter before the blur', 1, '', 'contrast(0.5) blur(2px)'],
    ['another filter behind the blur', 1, '', 'blur(2px) contrast(0.5)'],
    ['two blurs in one filter', 1, '', 'blur(2px) blur(1px)'],
    ['words of a ::before', 1, generatedWords('before'), 'blur(2px)'],
    ['words of an ::after', 1, generatedWords('after'), 'blur(2px)'],
    [
      'a blur that leaves the last line',
      1,
      '<style>.t { font: 700 36px/12px Bake Parity Sans !important }</style>',
      'blur(6px)',
      'Text behind gypqgypqgypq',
    ],
    [
      'a blur that leaves the first line',
      1,
      '<style>.t { font: 700 36px/12px Bake Parity Sans !important; top: 30px !important }</style>',
      'blur(6px)',
      'Text behind ÅÚÅÚÅÚÅÚ',
    ],
  ])(
    '%s: exactly the pixels that the blur changes are noted',
    async (_, scale, style, filter, words = WORDS) => {
      const own = await browserAt(scale);
      // A tight line, so that the blur reaches over the edges of the box.
      const text = p(words, 'left: 40.3px; top: 20.3px; line-height: 12px');
      const at = (f: string, take = snap) => take(style + text + box(`backdrop-filter: ${f}`), { scale, browser: own });
      const [web, plain] = await Promise.all([at(filter), at(filter.replace(/blur\([^)]*\)/g, 'blur(0px)'), drawn)]);
      const [a, b] = [web, plain].map(({ png }) => PNG.sync.read(readFileSync(png)));
      const [x, y, w, h] = (web.text.lettersRect ?? web.text.rect).map((v: number) => v * scale);
      const pad = Math.ceil(scale);
      const changed = new Set<string>();
      for (let py = Math.floor(y) - pad; py < Math.ceil(y + h) + pad; py++)
        for (let px = Math.floor(x) - pad; px < Math.ceil(x + w) + pad; px++) {
          const i = (py * a.width + px) * 4;
          if ([i, i + 1, i + 2].some((c) => Math.abs(a.data[c] - b.data[c]) > PIXEL_TOLERANCES.channelThreshold))
            changed.add(`${px} ${py}`);
        }
      const [left, top, width, bytes] = web.text.blurred;
      const noted = new Set<string>();
      for (const [i, set] of inflateSync(Buffer.from(bytes, 'base64')).entries())
        if (set) noted.add(`${left + (i % width)} ${top + Math.floor(i / width)}`);
      const found = {
        some: changed.size > 500,
        missing: [...changed].filter((k) => !noted.has(k)).length,
        tooMany: [...noted].filter((k) => !changed.has(k)).length,
      };
      assert.deepEqual(found, { some: true, missing: 0, tooMany: 0 });
    },
    60_000,
  );

  // Only the pixels that the blur changes lose the allowance, not what lies between them in the same text.
  const between: [string, string, string, [number, number, number, number]][] = [
    [
      'one line, a blur at each end',
      `${p(`${WORDS} and ${WORDS}`, '')}<div class="end" style="left: 0"></div><div class="end" style="left: 480px"></div>`,
      'width: 50px; height: 100px',
      [150, 0, 250, 100],
    ],
    [
      'one line on a plain tint, a blur at each end',
      `${p(`${WORDS} and ${WORDS}`, '')}${box(white)}<div class="end" style="left: 0"></div><div class="end" style="left: 480px"></div>`,
      'width: 50px; height: 100px',
      [150, 0, 250, 100],
    ],
    [
      'a title on a box that blurs another text, below a blur at its left end',
      p('Words far behind', 'left: 90px; top: 14px').replace('class="t"', '') +
        box(`${white}; ${blur2}`, p(`${WORDS} and ${WORDS}`, '')) +
        '<div class="end" style="left: 0"></div>',
      'width: 50px; height: 100px',
      [70, 0, 530, 100],
    ],
    [
      'four lines, a blur on the first and on the last',
      p(
        'Text behind one<br>the second line<br>the third line<br>the last line',
        'top: 0; font-size: 16px; line-height: 24px',
      ) + '<div class="end" style="left: 30px; top: 0"></div><div class="end" style="left: 30px; top: 74px"></div>',
      'width: 30px; height: 20px',
      [0, 30, 600, 36],
    ],
  ];
  test.each(between)(
    '%s: the letters between keep their allowance, a missing blur fails',
    async (_, html, size, area) => {
      const at = (css: string, blur = blur2, take = drawn) =>
        take(`<style>.end { position: absolute; ${size}; ${blur} } .t { ${css} }</style>${html}`);
      const [web, moved, plain] = await Promise.all([at('', blur2, snap), at(`${MOVED} !important`), at('', '')]);
      // Only the letters in `area` are moved, and there is no blur in it.
      const png = PNG.sync.read(readFileSync(web.png));
      const [x, y, width, height] = area;
      PNG.bitblt(PNG.sync.read(readFileSync(moved.png)), png, x, y, width, height, x, y);
      const native = { ...web, png: join(dir, 'between.png') };
      writeFileSync(native.png, PNG.sync.write(png));
      const found = {
        noted: !!web.text.blurred,
        equal: passes(web, web),
        movedBetween: passes(native, web),
        // SETUP: the moved letters need the allowance.
        needed: !passes(native, web, false),
        missingBlur: passes(plain, web),
      };
      assert.deepEqual(found, { noted: true, equal: true, movedBetween: true, needed: true, missingBlur: false });
    },
    60_000,
  );

  test.each([1, 2, 3])(
    'letters more than 2px from the ones that a box blurs are noted as sharp, at %s x',
    async (scale) => {
      const end = `<div style="${fill}; left: 0; width: 50px; ${blur2}"></div>`;
      const { text } = await snap(p(`${WORDS} and ${WORDS}`, '') + end, { scale, browser: await browserAt(scale) });
      const set = ([left, top, width, bytes]: [number, number, number, string]) =>
        [...inflateSync(Buffer.from(bytes, 'base64'))].flatMap((on, i) =>
          on ? [[left + (i % width), top + Math.floor(i / width)]] : [],
        );
      const [blurred, letters] = [set(text.blurred), set(text.letters)];
      const apart = (a: number[], b: number[]) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
      let nearest = Infinity;
      for (const a of blurred) for (const b of letters) nearest = Math.min(nearest, apart(a, b));
      assert.equal(nearest, 2 * scale + 1);
    },
    60_000,
  );

  // The letters on both sides of each box keep their allowance, but not on the box.
  test('letters that boxes of 2px width blur: a missing blur fails', async () => {
    const boxes = (blur: string) =>
      Array.from({ length: 8 }, (_, i) => `<div style="${fill}; left: ${16 + 30 * i}px; width: 2px; ${blur}"></div>`);
    const at = (blur: string, take = snap) => take(p(WORDS, '') + boxes(blur).join(''));
    const [web, plain] = await Promise.all([at(blur2), at('', drawn)]);
    const found = { noted: !!web.text.blurred, equal: passes(web, web), missingBlur: passes(plain, web) };
    assert.deepEqual(found, { noted: true, equal: true, missingBlur: false });
  }, 60_000);

  // The text on the box is as wide as the box, so its allowance reaches the letters that are blurred.
  // The fields are not masked here. A host that draws them itself has a mask over them, which hides their blur too.
  const field = `position: absolute; left: 10px; top: 10px; width: 420px; height: 26px; margin: 0; padding: 0; border: 0; background: none; color: #1d1d1f; font: 18px/26px ${FONT}; text-rendering: geometricPrecision`;
  test.each([
    ...['height: 0', 'width: 0', 'width: 0; left: 330px; direction: rtl'].map((css) => [
      `letters outside their element (${css})`,
      p(WORDS, css),
    ]),
    ['letters with a fill color that is not their color', p(WORDS, 'color: #ffffff; -webkit-text-fill-color: #1d1d1f')],
    ['white letters with a dark shadow', p(WORDS, 'color: #ffffff; text-shadow: 4px 4px 0 #00000088'), p(WORDS, '')],
    ['the value of an input', `<input value="${WORDS}" style="${field}">`],
    ['the placeholder of an input', `<input class="hint" placeholder="${WORDS}" style="${field}">`],
    ['the value of a textarea', `<textarea style="${field}">${WORDS}</textarea>`],
    ['the placeholder of a textarea', `<textarea class="hint" placeholder="${WORDS}" style="${field}"></textarea>`],
    ['the option of a select', `<select style="${field}; appearance: none"><option>${WORDS}</option></select>`],
    [
      'generated text outside its element',
      `<style>.made::before { content: '${WORDS}' }</style><div class="made" style="${field}; width: auto; height: 0"></div>`,
    ],
    ['generated text', `<style>.made::before { content: '${WORDS}' }</style><div class="made" style="${field}"></div>`],
  ])(
    'behind a text on the box, a missing blur on %s fails',
    async (_, letters, title = p('Done', 'left: 0; right: 0; text-align: right')) => {
      const at = (blur: string, take = snap) =>
        take(`<style>.hint::placeholder { color: #1d1d1f }</style>${letters}` + box(`${white}; ${blur}`, title));
      const [web, plain] = await Promise.all([at(blur2), at('', drawn)]);
      const found = {
        equal: passes(web, web),
        missingBlur: passes(plain, web),
        // SETUP: the text on the box would hide the missing blur.
        seenWithoutAllowance: !passes(plain, web, false),
      };
      assert.deepEqual(found, { equal: true, missingBlur: false, seenWithoutAllowance: true });
    },
    60_000,
  );

  test('of two blurred texts, a missing blur on either one fails', async () => {
    const at = (first: string, second: string, take = drawn) =>
      take(
        p(WORDS, 'top: 5px') +
          p('Another text behind', 'top: 60px') +
          `<div style="position: absolute; inset: 0 0 60px; ${white}; ${first}"></div>` +
          `<div style="position: absolute; inset: 55px 0 0; ${white}; ${second}"></div>`,
      );
    const [web, first, second] = await Promise.all([at(blur2, blur2, snap), at('', blur2), at(blur2, '')]);
    const found = {
      equal: passes(web, web),
      first: passes(first, web),
      second: passes(second, web),
    };
    assert.deepEqual(found, { equal: true, first: false, second: false });
  }, 60_000);

  // A strong blur leaves so little of a letter that the pixels alone do not show a wrong one: its ink, its place and its
  // colour are still judged.
  const wrong: [string, { blur: number; font: string; tint?: number; color?: string; native?: string }][] = [
    ['no letters', { blur: 20, font: '18px/25px', tint: 0.4 }],
    ['no letters, small ones', { blur: 20, font: 'bold 12px/17px' }],
    ['no letters, grey ones', { blur: 12, font: 'bold 12px/17px', color: '#808080' }],
    ['moved by 2px, a small blur', { blur: 2, font: '12px/17px', tint: 0.4, native: 'left: 12px' }],
    ['moved by 2px', { blur: 6, font: 'bold 18px/25px', color: '#cc0000', native: 'left: 12px' }],
    ['moved by 5px', { blur: 6, font: '12px/17px', color: '#cc0000', native: 'left: 15px' }],
    ['moved by 10px', { blur: 12, font: 'bold 18px/25px', color: '#cc0000', native: 'left: 20px' }],
    ['red, not black', { blur: 20, font: '18px/25px', tint: 0.4, native: 'color: #cc0000' }],
    ['red, not black, small ones', { blur: 12, font: '12px/17px', native: 'color: #cc0000' }],
  ];
  test.each(wrong)(
    'wrong letters behind a blur fail: %s',
    async (_, { blur, font, tint = 0.2, color, native }) => {
      const at = (css = '', take = snap) =>
        take(
          p(WORDS, `top: 20px; font: ${font} ${FONT}; color: ${color ?? '#1d1d1f'}; ${css}`) +
            box(`background: rgba(255, 255, 255, ${tint}); backdrop-filter: blur(${blur}px)`),
        );
      const web = await at();
      const host = native ? await at(native, drawn) : { ...web, png: web.pngNoText };
      const found = { equal: judge(web, web), wrong: judge(host, web) };
      assert.deepEqual(found, { equal: { ok: true, textFails: false }, wrong: { ok: false, textFails: true } });
    },
    60_000,
  );

  const unseen: [string, Page][] = [
    ['blur(0px)', (_, t) => t + box(`${white}; backdrop-filter: blur(0px)`)],
    ['brightness(1)', (_, t) => t + box(`${white}; backdrop-filter: brightness(1)`)],
    ['a filter that darkens and does not blur', (_, t) => t + box(`${white}; backdrop-filter: brightness(0.9)`)],
    ['opacity 0', (b, t) => t + box(`pointer-events: none; opacity: 0; ${b}`)],
    ['opacity 0 on an ancestor of the box', (b, t) => t + box('pointer-events: none; opacity: 0', box(b))],
    ['a box too faint to see', (b, t) => t + box(`pointer-events: none; opacity: 0.03; ${b}`)],
    ['visibility hidden', (b, t) => t + box(`visibility: hidden; ${b}`)],
    [
      'a small ::before beside the text',
      (b, t) => before(b, 'position: absolute; right: 0; bottom: 0; width: 20px; height: 20px') + t + box(white),
    ],
    ['::before with display none', (b, t) => before(`${b}; display: none`) + t + box(white)],
    ['::before without content', (b, t) => before(`${b}; content: none`) + t + box(white)],
    ['::after with display none', (b, t) => generated('.box::after', `${b}; display: none`) + t + box(white)],
    ['::after without content', (b, t) => generated('.box::after', `${b}; content: none`) + t + box(white)],
    ['::backdrop with display none', (b, t) => t + top('dialog', `${black}; display: none; ${b}`)],
    ['::backdrop with opacity 0', (b, t) => t + top('dialog', `${black}; opacity: 0; ${b}`)],
    [
      'a popover that opened after the dialog but comes before it',
      (b, t) =>
        `<div popover="manual" class="late" style="${ALL}; height: 60px">${t}</div>` +
        top('dialog', `${black}; ${b}`) +
        `<script>document.querySelector('.late').showPopover()</script>`,
    ],
    ['text in the dialog', (b, t) => top('dialog', `${black}; ${b}`, `${ALL}; height: 100px`, t)],
    [
      'text that is fixed to the box',
      (b, t) => box(`${white}; top: 20px; ${b}`, `<div style="position: fixed; left: 0; top: 0">${t}</div>`),
    ],
    ['text in the box', (b, t) => box(`${white}; ${b}`, t)],
    ['text above the box', (b, t) => `<div style="position: relative; z-index: 1">${t}</div>` + box(`${white}; ${b}`)],
    [
      'text on the box right over text that it blurs',
      (b, t) => p('Other words, behind', 'left: 40px; top: 16px') + box(`${white}; ${b}`, t),
    ],
    [
      'text on a box that also saturates, over text that it blurs',
      (b, t) =>
        p('Other words, behind', 'left: 40px; top: 16px') +
        box(`${white}; ${b && 'backdrop-filter: saturate(3) blur(2px)'}`, t),
    ],
    [
      'text on the box over stripes that it blurs',
      (b, t) =>
        box('background: repeating-linear-gradient(90deg, black 0 8px, white 8px 16px)') + box(`${white}; ${b}`, t),
    ],
    [
      'text on the box close to text that it blurs',
      (b, t) =>
        '<style>.t { line-height: 14px !important }</style>' +
        p('gypsy jumping, gypsy jumping', '') +
        box(`${white}; ${b && 'backdrop-filter: blur(6px)'}`, `<div style="position: absolute; top: 14px">${t}</div>`),
    ],
    [
      'text on the box as far from a text as its blur still shows, and a smaller blur',
      (b, t) =>
        '<style>.box .t { font-size: 10px !important; line-height: 12px !important }</style>' +
        p('██████████████', 'top: 0; font-size: 40px; line-height: 44px') +
        box(`${b && 'backdrop-filter: blur(30px)'}`, `<div style="position: absolute; top: 74px">${t}</div>`) +
        `<div style="position: absolute; right: 0; bottom: 0; width: 20px; height: 20px; ${b}"></div>`,
    ],
    [
      'red text on the box right over yellow text that it blurs',
      (b, t) =>
        '<style>.box .t { color: #ff0000 !important }</style>' +
        p('Other words, behind', 'left: 40px; top: 16px; color: #ffff00') +
        box(`${white}; ${b}`, t),
    ],
  ];
  test.each(unseen)(
    '%s: the text keeps its allowance',
    async (_, page) => {
      const [web, moved] = await Promise.all([snap(page(blur2, p(WORDS, ''))), drawn(page(blur2, p(WORDS, MOVED)))]);
      const found = {
        equal: passes(web, web),
        moved: passes(moved, web),
        noted: !!web.text.blurred,
        // SETUP: the moved letters need the allowance.
        movedWithoutAllowance: passes(moved, web, false),
      };
      assert.deepEqual(found, { equal: true, moved: true, noted: false, movedWithoutAllowance: false });
    },
    60_000,
  );

  // The letters behind such a box are blurred, and they also show sharp: a host may place the sharp ones a little beside.
  const half = `${white}; ${blur2}; opacity: 0.5`;
  const sharpToo: [string, (t: string) => string][] = [
    ['an opacity', (t) => t + box(half)],
    ['an opacity, over red letters', (t) => `<style>.t { color: #ff0000 !important }</style>${t}` + box(half)],
    // Only their red differs from what is behind them.
    [
      'an opacity, over red letters on black',
      (t) =>
        `<style>.t { color: #ff0000 !important }</style><div style="${fill}; background: black"></div>${t}` +
        box(`${black}; ${blur2}; opacity: 0.5`),
    ],
    ['an opacity on the element around both', (t) => box('opacity: 0.99', t + box(`${white}; ${blur2}`))],
    ['an opacity in its list', (t) => t + box(`${white}; ${blur2} opacity(0.5)`)],
    ['an opacity in its filter', (t) => t + box(`${white}; ${blur2}; filter: opacity(0.5)`)],
    ['a mask', (t) => t + box(`${white}; ${blur2}; mask-image: linear-gradient(#0008, #0008)`)],
    [
      'an animation of its opacity',
      (t) =>
        `<style>@keyframes a { to { opacity: 0.5 } }</style>${t}` +
        box(`${white}; ${blur2}; animation: a 1s both paused -0.99s`),
    ],
    ['an opacity, as a ::backdrop', (t) => t + top('dialog', half)],
  ];
  test.each(sharpToo)(
    'a box that blurs with %s: the letters that also show sharp keep their allowance',
    async (_, page) => {
      const [web, moved] = await Promise.all([snap(page(p(WORDS, ''))), drawn(page(p(WORDS, MOVED)))]);
      const found = {
        noted: !!web.text.blurred,
        equal: passes(web, web),
        moved: passes(moved, web),
        // SETUP: the moved letters need the allowance.
        needed: !passes(moved, web, false),
      };
      assert.deepEqual(found, { noted: true, equal: true, moved: true, needed: true });
    },
    60_000,
  );

  // A box that blurs holds a list, and a header in it blurs the rows below. Behind the header are only letters, so what it
  // blurs is clear between them and the sharp letters stay below it. `color` on `sheet`, 400x240.
  const inSheet: [
    string,
    { sheet?: string; page?: string; color: string; header: string; group?: string; by?: number },
  ][] = [
    ['a header', { color: '#1d1d1f', header: 'background: #ffffffb8; backdrop-filter: blur(20px)' }],
    [
      'a header on a grey sheet',
      { sheet: '#8080804d', color: '#1d1d1f', header: 'background: #fff6; backdrop-filter: blur(8px)' },
    ],
    [
      'a header over white rows',
      { page: '#1c1c1e', color: '#ffffff', header: 'background: #000000b8; backdrop-filter: blur(20px)' },
    ],
    [
      'a header over thick rows, a small blur',
      { page: '#1c1c1e', color: '#ffffff', header: 'background: #0006; backdrop-filter: blur(2px)' },
    ],
    // In the middle of a letter the small blur of a header without an edge changes nothing.
    [
      'a header over grey rows, a small blur',
      { color: '#808080', header: 'background: #fff6; backdrop-filter: blur(2px)', by: 0.25 },
    ],
    // Blurred so far, a letter on nothing leaves almost no colour: the box shows only by what it changes.
    [
      'a header in a group with an opacity',
      { color: '#1d1d1f', header: 'background: #fff6; backdrop-filter: blur(20px)', group: 'opacity: .99' },
    ],
  ];
  test.each(inSheet.flatMap(([name, page]) => [1, 2].map((scale) => ({ name, page, scale }))))(
    '$name, in a box of its own: the rows that also show sharp keep their allowance at $scale x',
    async ({
      page: {
        sheet = 'none',
        page = 'white',
        color,
        header,
        group = `background: ${sheet}; backdrop-filter: blur(20px)`,
        by = 0.125, // at 1x a quarter px is more than the allowance in some of them
      },
      scale,
    }) => {
      const own = await browserAt(scale);
      const at = (css: string, take: typeof snap) => {
        const rows = Array.from({ length: 9 }, (_, i) =>
          p(
            `Row ${i + 1} of a list with some words in it`,
            `left: 16px; top: ${8 + 24 * i}px; color: ${color}; font: 17px/22px ${FONT}; ${css}`,
          ),
        );
        return take(
          `<div style="position: absolute; left: 0; top: 0; width: 400px; height: 240px; overflow: hidden; background: ${page}">${box(group, `${rows.join('')}<div style="${fill}; height: 90px; ${header}"></div>`)}</div>`,
          { scale, browser: own, width: 400, height: 240 },
        );
      };
      const [web, moved] = await Promise.all([at('', snap), at(`margin-left: ${by / scale}px`, drawn)]);
      const found = {
        noted: web.dump.nodes.some((n: any) => n.blurred),
        equal: passes(web, web),
        moved: passes(moved, web),
        // SETUP: the moved letters need the allowance.
        needed: !passes(moved, web, false),
      };
      assert.deepEqual(found, { noted: true, equal: true, moved: true, needed: true });
    },
    60_000,
  );

  test('behind a box that is almost opaque, a missing blur fails', async () => {
    const at = (blur: string, take = snap) => take(p(WORDS, '') + box(`${blur}; opacity: 0.97`));
    const [web, plain] = await Promise.all([at(blur2), at('', drawn)]);
    assert.deepEqual({ equal: passes(web, web), missingBlur: passes(plain, web) }, { equal: true, missingBlur: false });
  }, 60_000);

  // White to #1d1d1f is 226 levels: 15 or 16 of them show past the first box, 9 past the second. The threshold is 12.
  test('letters show sharp too when they show by more than the threshold', async () => {
    const shown = async (opacity: number) => {
      const { text } = await snap(p(WORDS, '') + box(`${blur2}; opacity: ${opacity}`));
      const [blurred, letters] = [text.blurred, text.letters].map((w) => inflateSync(Buffer.from(w[3], 'base64')));
      return letters.filter((set, i) => set && blurred[i]).length;
    };
    const [over, under] = await Promise.all([shown(0.93), shown(0.96)]);
    assert.deepEqual({ over: over > 300, under }, { over: true, under: 0 });
  }, 60_000);

  test('letters on the box do not count as letters that show sharp through it', async () => {
    const { text } = await snap(p(WORDS, '') + box(`${white}; ${blur2}`, p(ON, 'left: 14px; top: 14px')));
    const [blurred, letters] = [text.blurred, text.letters].map((w) => inflateSync(Buffer.from(w[3], 'base64')));
    const found = { blurred: blurred.includes(1), sharpToo: letters.some((set, i) => set && blurred[i]) };
    assert.deepEqual(found, { blurred: true, sharpToo: false });
  }, 60_000);

  test('small letters far apart that a box blurs away to nothing keep their allowance', async () => {
    // Less than a level is left of each: the page is the same whatever colour the box takes. Only the blur tells of it.
    const own = await browserAt(2);
    const at = (left: number, take: typeof snap) => {
      const dots = Array.from({ length: 60 }, (_, i) =>
        p(
          '.',
          `left: ${16 + 40 * (i % 10) + left}px; top: ${10 + 40 * Math.floor(i / 10)}px; color: #1d1d1f; font: 17px/22px ${FONT}`,
        ),
      );
      const header = box('background: #fff6; backdrop-filter: blur(20px)');
      return take(
        `<div style="position: absolute; left: 0; top: 0; width: 400px; height: 240px">${box('opacity: .99', dots.join('') + header)}</div>`,
        { scale: 2, browser: own, width: 400, height: 240 },
      );
    };
    const [web, moved] = await Promise.all([at(0, snap), at(0.0625, drawn)]);
    const found = {
      noted: web.dump.nodes.some((n: any) => n.blurred),
      moved: passes(moved, web),
      needed: !passes(moved, web, false), // SETUP
    };
    assert.deepEqual(found, { noted: true, moved: true, needed: true });
  }, 60_000);

  // The colour that a box takes must differ from the letters by as much as the page can: white from dark ones, black from
  // white ones. The sheet around it takes that colour too. With a grey, or with a colour that the blur does not shape, the
  // letters are lost below a box that is almost opaque. After a large blur little is left of that colour.
  test.each([
    ['dark letters below a box that is almost opaque', WORDS, '#1d1d1f', '255, 255, 255', 0.8, 2],
    ['white letters below a box that is almost opaque', WORDS, '#ffffff', '0, 0, 0', 0.8, 2],
    ['the middle of a large letter below a large blur', 'I', '#1d1d1f', '255, 255, 255', 0.4, 60],
  ])(
    'in a box that blurs, also noted as sharp: %s',
    async (_, words, ink, tint, alpha, px) => {
      const at = (blur: (px: number) => string) =>
        `<div style="${fill}; background: rgb(${tint})">${box(blur(20), p(words, `font-weight: 700; color: ${ink}; font-size: ${words === WORDS ? 18 : 60}px`) + box(`background: rgba(${tint}, ${alpha}); ${blur(px)}`))}</div>`;
      const [web, sharp] = await Promise.all([snap(at((px) => `backdrop-filter: blur(${px}px)`)), drawn(at(() => ''))]);
      const text = web.dump.nodes.find((n: any) => n.text === words);
      assert.ok(text.blurred); // SETUP
      const [left, top, width, packed] = text.letters;
      const page = PNG.sync.read(readFileSync(sharp.png));
      let all = 0;
      let lost = 0;
      for (const [i, noted] of inflateSync(Buffer.from(packed, 'base64')).entries()) {
        const at = (top + Math.floor(i / width)) * page.width + left + (i % width);
        if (Math.abs(page.data[at * 4] - parseInt(tint)) <= PIXEL_TOLERANCES.channelThreshold) continue;
        all++;
        if (!noted) lost++;
      }
      // At the thin edges of a letter the blurred ones cover the sharp ones: about a tenth.
      assert.ok(all > 300 && lost < 0.2 * all, `${lost} of ${all} pixels lost`);
    },
    60_000,
  );

  // On a page of 600x110, text that a box blurs and letters on that box which are close to it.
  const line = (words: string, css: string) =>
    `<p style="margin: 0; position: absolute; left: 10px; white-space: nowrap; color: #1d1d1f; text-rendering: geometricPrecision; font: 18px/26px ${FONT}; ${css}">${words}</p>`;
  const sheet = (blur: string, css: string, inner = '') =>
    `<div style="position: absolute; left: 0; top: 0; width: 600px; height: 110px; backdrop-filter: blur(${blur}); ${css}">${inner}</div>`;
  const list = (css: string) =>
    [0, 26, 52, 78]
      .map((y) => line('A row of a list, with some words in it', `top: ${y}px; font-weight: 700; ${css}`))
      .join('');
  const lines = (b: string) =>
    line('Text behind it', 'top: 38px') +
    sheet(b, 'background: #fff6', line('First line of it<br>Second line of it', 'top: 0; line-height: 52px'));
  const page110 = (html: string, scale: number, take: typeof snap, browser: Browser) =>
    take(
      `<div style="position: absolute; left: 0; top: 0; width: 600px; height: 110px; overflow: hidden">${html}</div>`,
      { scale, browser, height: 110 },
    );
  const stripes = `<div style="${fill}; background: repeating-linear-gradient(#fff 0 3px, #f6f6f6 3px 4px)"></div>`;
  const platforms = ['windows', 'android', 'ios'] as const;
  test.each([
    ...[1, 2, 3].map((scale) => ({ name: 'over stripes', scale, platform: 'windows' as const, behind: stripes })),
    ...platforms.map((platform) => ({ name: 'over white', scale: 3, platform, behind: '' })),
  ])(
    'text between the lines of a title, $name, at $scale x for $platform: a missing blur fails',
    async ({ scale, platform, behind }) => {
      const own = await browserAt(scale);
      const [web, plain] = await Promise.all([
        page110(behind + lines('2px'), scale, snap, own),
        page110(behind + lines('0px'), scale, drawn, own),
      ]);
      const found = { equal: judge(web, web, true, platform).ok, missingBlur: judge(plain, web, true, platform).ok };
      assert.deepEqual(found, { equal: true, missingBlur: false });
    },
    60_000,
  );

  const strip = (top: number, height: number) => sheet('2px', `top: ${top}px; height: ${height}px`);
  const near: [string, (moved: string) => string][] = [
    [
      'rows with a shadow',
      (moved) =>
        list('text-shadow: 0 1px 2px #0008') +
        sheet(
          '2px',
          'background: #fff6',
          line('A title on it, with more words', `top: 30px; font: 700 34px/40px ${FONT}; ${moved}`),
        ),
    ],
    [
      'rows, between two other boxes that blur',
      (moved) =>
        list('color: #000; letter-spacing: -1px') +
        sheet(
          '2px',
          'background: #fff3',
          line('gypqbdhkgypqbdhkgypqbdhk', `top: 20px; font: 700 48px/48px ${FONT}; ${moved}`),
        ) +
        strip(0, 34) +
        strip(67, 40),
    ],
  ];
  test.each(near.flatMap(([name, page]) => [1, 2, 3].map((scale) => ({ name, page, scale }))))(
    'a large title over blurred $name, keeps its allowance at $scale x',
    async ({ name, page, scale }) => {
      const own = await browserAt(scale);
      const [web, moved] = await Promise.all([
        page110(page(''), scale, snap, own),
        page110(page(byQuarter(scale)), scale, drawn, own),
      ]);
      const found = {
        equal: passes(web, web),
        moved: passes(moved, web),
        // The title is the last text of the page. Only the boxes on top of the second one blur it.
        noted: !!web.dump.nodes.filter((n: any) => n.text || n.ownText).at(-1).blurred,
        needed: !passes(moved, web, false),
      };
      assert.deepEqual(found, { equal: true, moved: true, noted: name !== 'rows with a shadow', needed: true });
    },
    60_000,
  );

  // ZZ
  const count1 = (native: Snap, web: Snap, notes: boolean, allowance = true) => {
    const dump = notes ? web.dump : { ...web.dump, nodes: web.dump.nodes.map(({ blurred, letters, ...n }: any) => n) };
    const nodes = dump.nodes.map((n: any) => ({ ...n, role: n.text || n.ownText ? 'text' : 'view' }));
    const host = { source: 'windows' as const, viewport: dump.viewport, nodes };
    const text = textAA(native.png, web.png, web.pngNoText, dump.scale, host, dump, TEXT_AA.windows, { platform: 'windows' });
    const file = join(dir, `zz${count++}.png`);
    const r = comparePixelsAttributed(native.png, web.png, file, dump.scale, host, dump, [], undefined, allowance ? text : undefined);
    return `${r.ok ? 'ok' : 'NO'}:${Math.round(r.diffRatio * r.pixels)}/${text.failures.length}`;
  };
  const kinds = [];
  for (const words of ['gypqbdhkgypqbdhkgypqbdhk', 'gypqbdhk', 'A title on it, with more words', 'High', 'Hills'])
    for (const size of [40, 48, 56])
      for (const weight of [400, 700]) for (const ink of ['#1d1d1f', '#666666']) kinds.push({ words, size, weight, ink });
  test.each([1, 2, 3].flatMap((scale) => [0, 1, 2, 3].map((part) => ({ scale, part }))))('ZZ $scale $part', async ({ scale, part }) => {
    const own = await browserAt(scale);
    for (const [i, { words, size, weight, ink }] of kinds.entries()) {
      if (i % 4 !== part) continue;
      const html = (moved: string) => list('color: #000; letter-spacing: -1px') +
        sheet('2px', 'background: #fff3', line(words, `top: ${44 - size / 2}px; color: ${ink}; font: ${weight} ${size}px/${size}px ${FONT}; ${moved}`)) + strip(0, 34) + strip(67, 40);
      const [web, moved] = await Promise.all([page110(html(''), scale, snap, own), page110(html(byQuarter(scale)), scale, drawn, own)]);
      const t = web.dump.nodes.filter((n: any) => n.text || n.ownText).at(-1);
      console.log('ZZ', scale, words.slice(0, 12).replace(/ /g, '_'), size, weight, ink, 'parent', count1(moved, web, false), 'now', count1(moved, web, true), 'plain', count1(moved, web, true, false), 'noted', !!t.blurred);
    }
  }, 600_000);
  // Each of these titles passes without the notes on blurred text, and has to pass with them.
  const rows = [0, 26, 52, 78].map((y) => p('A row of a list, with some words in it', `top: ${y}px`)).join('');
  const title = (css: string) => `top: 36px; color: #ffffff; font-weight: 700; ${css}`;
  test.each([
    {
      name: 'a fill color',
      css: title('left: 20px; top: 24px; -webkit-text-fill-color: #1d1d1f'),
      words: 'A title on it',
      behind: p(WORDS, 'top: 20px'),
      radius: 2,
    },
    { name: 'a shadow', css: title('text-shadow: 4px 4px 0 #00000088') },
    { name: 'a soft shadow', css: title('left: 60px; text-shadow: 0 0 8px #000000') },
    {
      name: 'letters behind it that leave their element',
      css: 'left: 20px; top: 24px; font-weight: 700',
      behind: p(WORDS, 'top: 20px; left: 330px; width: 0; direction: rtl'),
      radius: 4,
    },
  ])(
    'a title on the box with $name keeps its allowance',
    async ({ css, words = WORDS, behind = rows, radius = 12 }) => {
      // The element in it inherits the shadow.
      const inside = (moved: string) => p(`<span>${words}</span>`, `${css}; ${moved}`);
      const at = (moved: string, take = snap) =>
        take(behind + box(`${white}; backdrop-filter: blur(${radius}px)`, inside(moved)));
      const [web, moved] = await Promise.all([at(''), at(MOVED, drawn)]);
      const found = {
        equal: passes(web, web),
        moved: passes(moved, web),
        // The title is the last text of the page.
        noted: !!web.dump.nodes.filter((n: any) => n.text || n.ownText).at(-1).blurred,
        // SETUP: the moved letters need the allowance.
        needed: !passes(moved, web, false),
      };
      assert.deepEqual(found, { equal: true, moved: true, noted: false, needed: true });
    },
    60_000,
  );

  test.each([
    ['above and to the left', '-40px -26px 3px #000000', [-43, -29, 43, 29]],
    ['below and to the right', '40px 26px 3px #000000', [0, 0, 43, 29]],
    ['on both sides', '-40px 26px 0 #000000, 30px -10px 0 #cc0000', [-40, -10, 70, 36]],
  ])('the place of the letters holds a shadow %s', async (_, shadow, by) => {
    const { text } = await drawn(p(WORDS, `text-shadow: ${shadow}`));
    assert.deepEqual(
      text.lettersRect,
      text.rect.map((v: number, k: number) => v + by[k]),
    );
  });

  test('letters with a fill color that is not their color are noted as the same letters without it', async () => {
    const at = async (color: string) => {
      const sharp = p('Sharp words on it', `left: 20px; top: 24px; ${color}`);
      const { dump } = await snap(p(WORDS, `top: 20px; ${color}`) + box(`${white}; ${blur2}`, sharp));
      return dump.nodes.map(({ blurred, letters }: any) => ({ blurred, letters }));
    };
    const [fill, plain] = await Promise.all([at('color: #ffffff; -webkit-text-fill-color: #1d1d1f'), at('')]);
    assert.ok(plain.some((n: any) => n.blurred) && plain.some((n: any) => n.letters && !n.blurred));
    assert.deepEqual(fill, plain);
  }, 60_000);

  test('letters that only their background fills count as letters on the box', async () => {
    const clipped = 'background: linear-gradient(#cc0000, #660000); background-clip: text';
    const sharp = p('Sharp words on it', `left: 20px; top: 24px; ${clipped}; -webkit-text-fill-color: transparent`);
    const { dump } = await snap(p(WORDS, 'top: 20px') + box(`${white}; ${blur2}`, sharp));
    const [, , , bytes] = dump.nodes.find((n: any) => n.text === 'Sharp words on it').letters;
    assert.ok(inflateSync(Buffer.from(bytes, 'base64')).includes(1));
  }, 60_000);

  test('letters that only one channel shows are seen', async () => {
    const { text } = await snap(p(WORDS, 'color: #ffff00') + box(blur2));
    assert.ok(text.blurred);
  }, 60_000);

  test('only the blur is switched off, not a filter beside it', async () => {
    const red = p(WORDS, 'color: #b06060');
    const small = 'position: absolute; right: 0; bottom: 0; width: 20px; height: 20px';
    const { text } = await snap(
      red + box('backdrop-filter: saturate(0.2) blur(0.1px)') + `<div style="${small}; ${blur2}"></div>`,
    );
    assert.equal(text.blurred, undefined);
  }, 60_000);

  test('a blur that takes time to change is measured at its end, and the page keeps no marks', async () => {
    const file = join(dir, 'slow.html');
    const slow = '<style>.box { transition: backdrop-filter 20s }</style>';
    const texts = p(WORDS, '') + p(WORDS, 'top: 40px');
    const style = `--b: 2px; ${fill}; ${white}; backdrop-filter: blur(var(--b)) !important`;
    writeFileSync(file, `<!doctype html><div id="root">${slow}${texts}<div class="box" style="${style}"></div></div>`);
    const page = await browser.newPage({ viewport: { width: 600, height: 100 }, deviceScaleFactor: SCALE });
    try {
      const [png, pngNoText, json] = ['.png', '-notext.png', '.json'].map((end) => file + end);
      // As in the Android reference, whose capture does not end the transitions.
      const shot = (path: string) => page.screenshot({ path, animations: 'allow' });
      const dump = await snapPage({ png, pngNoText, json }, page, `file://${file}`, 'chromium', shot);
      const found = {
        noted: dump.nodes.map((n: any) => !!n.blurred),
        marks: /parity5/.test(await page.content()),
        style: await page.evaluate(() => document.querySelector('.box').getAttribute('style')),
      };
      assert.deepEqual(found, { noted: [true, true, false], marks: false, style });
    } finally {
      await page.close();
    }
  }, 60_000);

  test.each([
    ['a box whose blur is 0px', '0px', {}],
    ['a page that no host is compared with', '2px', { blurredText: false }],
  ])(
    '%s costs no capture',
    async (_, blur, o) => {
      const file = join(dir, `zero${blur}.html`);
      writeFileSync(
        file,
        `<!doctype html><div id="root">${p(WORDS, '')}${box(`${white}; backdrop-filter: blur(${blur})`)}</div>`,
      );
      const page = await browser.newPage({ viewport: { width: 600, height: 100 }, deviceScaleFactor: SCALE });
      try {
        const [png, pngNoText, json] = ['.png', '-notext.png', '.json'].map((end) => file + end);
        const captures: string[] = [];
        const shot = (path: string) => (captures.push(path), page.screenshot({ path }));
        await snapPage({ png, pngNoText, json, ...o }, page, `file://${file}`, 'chromium', shot);
        assert.deepEqual(captures, [png, pngNoText]);
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  const titles = [1, 2, 3].flatMap((scale) => [
    { scale, tint: 0.5, blur: 16 },
    { scale, tint: 0.72, blur: 12 },
  ]);
  test.each(titles)(
    'a title on a panel over rows that it blurs keeps its allowance: tint $tint, blur $blur, $scale x',
    async ({ scale, tint, blur }) => {
      const own = await browserAt(scale);
      const at = (css = '', take = snap) =>
        take(
          [0, 20, 40, 60].map((y) => p('A row of a list, with some words in it', `top: ${y}px`)).join('') +
            box(
              `background: rgba(255, 255, 255, ${tint}); backdrop-filter: blur(${blur}px)`,
              p('Text behind no box', `top: 30px; font-weight: bold; ${css}`),
            ),
          { scale, browser: own },
        );
      const [web, off] = await Promise.all([at(), at(byQuarter(scale), drawn)]);
      const rows = web.dump.nodes.filter((n: any) => n.text?.startsWith('A row') && n.blurred).length;
      const found = { equal: passes(web, web), moved: passes(off, web), needed: !passes(off, web, false), rows };
      assert.deepEqual(found, { equal: true, moved: true, needed: true, rows: 4 });
    },
    60_000,
  );

  // The pixels of a capture, the boxes of the dump and the window start at different corners.
  const places: [string, Record<string, unknown>][] = [
    ['scrolled', { innerScroll: { root: [0, 280] } }],
    ['scrolled at 2x', { innerScroll: { root: [0, 280] }, scale: 2 }],
    ['scrolled to the right', { innerScroll: { root: [280, 0] } }],
    ['scrolled, with a dialog', { innerScroll: { root: [0, 280] }, dialog: true }],
    ['inside a window', { rootInWindow: { window: [640, 180], root: [30, 50, 600, 100] } }],
  ];
  test.each(places)(
    '%s: a missing blur fails, and text beside the box keeps its allowance',
    async (_, { dialog, ...o }) => {
      const own = await browserAt((o.scale as number) ?? SCALE);
      const [right, offset] = ((o.innerScroll as any)?.root ?? [0, 0]).map((by: number) => by && by + 20);
      const at = (blur: string, css = '', take = drawn) =>
        take(
          `<div style="height: ${offset}px"></div><div style="position: relative; height: 100px; margin-left: ${right}px; width: ${600 + right}px">${p(WORDS, '')}` +
            `<div style="position: absolute; left: 0; top: 0; width: 600px; height: 44px; ${white}; ${dialog ? '' : blur}"></div>${p(ON, `top: 50px; ${css}`)}</div>` +
            `<div style="height: ${offset}px"></div>${dialog ? top('dialog', `${black}; ${blur}`) : ''}`,
          { ...o, browser: own },
        );
      const [web, moved, plain] = await Promise.all([
        at(blur2, '', snap),
        at(blur2, byQuarter((o.scale as number) ?? SCALE)),
        at(''),
      ]);
      const found = { equal: passes(web, web), missingBlur: passes(plain, web), movedBeside: passes(moved, web) };
      assert.deepEqual(found, { equal: true, missingBlur: false, movedBeside: true });
    },
    60_000,
  );
});

test('a fixed layer fills the window around an embedded root, in the coordinates of the page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-window-'));
  try {
    const site = join(dir, 'site');
    mkdirSync(site);
    writeFileSync(
      join(site, 'index.html'),
      `<!doctype html><body style="margin: 0"><div id="root"><p style="margin: 0; height: 30px">page</p>` +
        `<div style="position: fixed; inset: 0"><i style="position: absolute; bottom: 0; width: 10px; height: 60px; background: red"></i></div>` +
        `<b></b><u style="display: block; height: 10vh"></u></div><script>const b = document.querySelector('b'), p = document.querySelector('p');` +
        `b.style = 'display: block; position: fixed; width: 5px; height: 5px; top: ' + p.getBoundingClientRect().bottom + 'px'</script></body>`,
    );
    const snap = (rootInWindow?: unknown) =>
      chromiumSnap({
        webDir: site,
        width: 200,
        height: 100,
        scale: 1,
        scheme: 'light',
        json: join(dir, 'web.json'),
        png: join(dir, 'web.png'),
        rootInWindow,
      });
    const boxes = (dump: any) => dump.nodes.map((n: any) => n.rect);
    const page = [0, 0, 200, 30];
    const embedded = await snap({ window: [200, 150], root: [0, 40, 200, 100] });
    // The window is 40 px above and 10 px below the root. What script places by the page is right too.
    assert.deepEqual(boxes(embedded).slice(0, 3), [page, [0, -40, 200, 150], [0, 50, 10, 60]]);
    assert.deepEqual(
      [embedded.viewport, embedded.scroll],
      [
        [200, 100],
        [0, 0],
      ],
    );
    // Named: `vh` is the window's here.
    assert.deepEqual(embedded.viewportUnits, ['3']);
    const png = PNG.sync.read(readFileSync(join(dir, 'web.png')));
    assert.deepEqual([png.width, png.height], [200, 100]);
    const red = (y: number) => png.data[(y * png.width + 2) * 4 + 1] === 0;
    assert.deepEqual([red(49), red(50), red(99)], [false, true, true]);
    // Without a window around it, the layer is as large as the root.
    assert.deepEqual(boxes(await snap()).slice(0, 3), [page, [0, 0, 200, 100], [0, 40, 10, 60]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('a page that no Modal covers is captured whole', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-no-window-'));
  try {
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><body style="margin: 0"><div id="root"><p style="margin: 0; height: 100px; background: red"></p></div></body>',
    );
    // What the judge hands on for nearly every cell: null, not undefined.
    const rootInWindow = windowAround({ window: [200, 150], viewportInWindow: [0, 40, 200, 100], scale: 1 }, []);
    assert.equal(rootInWindow, null);
    const png = join(dir, 'web.png');
    const options = { webDir: dir, width: 200, height: 100, scale: 1, scheme: 'light', json: join(dir, 'web.json') };
    const dump = await chromiumSnap({ ...options, png, rootInWindow });
    assert.deepEqual(dump.viewport, [200, 100]);
    const { width, height, data } = PNG.sync.read(readFileSync(png));
    assert.deepEqual([width, height, ...data.subarray(-4)], [200, 100, 255, 0, 0, 255]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('a page knows the native target it is compared with before its first script runs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-target-'));
  try {
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><body><div id="root"><p></p></div><script>document.querySelector("p").textContent = String(globalThis.__parity5Target)</script></body>',
    );
    const shown = async (target?: string) => {
      const options = { webDir: dir, width: 200, height: 100, scale: 1, scheme: 'light', target };
      const dump = await chromiumSnap({ ...options, json: join(dir, 'web.json'), png: join(dir, 'web.png') });
      return dump.nodes.find((n: any) => n.path === '0').text;
    };
    assert.equal(await shown('windows'), 'windows');
    assert.equal(await shown(), 'undefined');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test('Chromium records how far an outline goes, and the child that dims the page for its layer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-dims-child-web-'));
  try {
    const site = join(dir, 'site');
    mkdirSync(site);
    const fill = 'position: absolute; inset: 0';
    const dim = `${fill}; background-color: rgba(0, 0, 0, 0.2)`;
    const panel = 'width: 60px; height: 10px; background: white';
    // [name, the layer's own style, what is in it, whether its child does the dimming]
    const cases: [string, string, string, boolean][] = [
      ['the panel in the child', '', `<div style="${dim}"><p style="margin: 0; ${panel}"></p></div>`, true],
      [
        'a placed panel after it',
        '',
        `<div style="${dim}"></div><div style="position: relative; ${panel}"></div>`,
        true,
      ],
      ['a clear box before it', '', `<div style="${fill}"></div><div style="${dim}"></div>`, true],
      ['a panel in the flow lies under it', '', `<div style="${dim}"></div><div style="${panel}"></div>`, false],
      ['a panel before it', '', `<div style="position: relative; ${panel}"></div><div style="${dim}"></div>`, false],
      ['one pixel smaller', '', `<div style="${dim}; bottom: 1px"></div>`, false],
      ['the layer paints', 'border-top: 1px solid red', `<div style="${dim}"></div>`, false],
      ['the layer has round corners', 'border-radius: 8px; overflow: hidden', `<div style="${dim}"></div>`, false],
      ['the layer is faded', 'opacity: 0.5', `<div style="${dim}"></div>`, false],
      ['a round child', '', `<div style="${dim}; border-radius: 8px"></div>`, false],
    ];
    const rows = cases.map(
      ([, style, inner]) =>
        `<div style="position: relative; height: 40px"><span style="display: block; height: 40px">text</span>` +
        `<div style="${fill}; ${style}">${inner}</div></div>`,
    );
    const outlines = [
      'outline: 2px solid red; outline-offset: 4px',
      'outline: auto',
      'outline: 2px solid transparent',
      'outline: none',
    ];
    writeFileSync(
      join(site, 'index.html'),
      `<!doctype html><body style="margin: 0"><div id="root">${rows.join('')}` +
        `${outlines.map((css) => `<div style="height: 10px; ${css}"></div>`).join('')}</div></body>`,
    );
    const dump = await chromiumSnap({
      webDir: site,
      width: 200,
      height: 480,
      scale: 1,
      scheme: 'light',
      json: join(dir, 'web.json'),
      png: join(dir, 'web.png'),
    });
    const at = (path: string) => dump.nodes.find((n: any) => n.path === path);
    const found = cases.map(([name], i) => {
      const { layers, overlays } = at(`${i}/0`);
      return [name, layers[0].dims, layers[0].dimsPath && at(layers[0].dimsPath).background, overlays];
    });
    const wanted = cases.map(([name, , , child]) => {
      const color = child ? '#00000033' : undefined;
      return [name, color, color, child ? [color] : undefined];
    });
    assert.deepEqual(found, wanted);
    assert.deepEqual(
      outlines.map((_, i) => at(`${cases.length + i}`).outline),
      [[2, 4], [3, 0], undefined, undefined],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

// `judge` names the target, so this goes through it: what each target is compared with in a run.
test('a phone is compared with Chromium for touch, a desktop with Chromium for a mouse', async () => {
  const variant = `main-pointer-${process.pid}`;
  const site = join(out, 'variants', variant);
  const webDir = join(site, 'dist/web');
  try {
    mkdirSync(webDir, { recursive: true });
    writeFileSync(
      join(webDir, 'index.html'),
      '<!doctype html><style>#bar { width: 10px; height: 10px } @media (pointer: coarse) and (hover: none) { #bar { width: 20px } }</style>' +
        '<body style="margin: 0"><div id="root"><div id="bar">x</div></div></body>',
    );
    const page = { webDir, width: 100, height: 40, scale: 1, scheme: 'light' };
    const tree = await chromiumSnap({ ...page, json: join(site, 'web.json'), png: join(site, 'web.png') });
    writeFileSync(join(webDir, 'parity5-source.txt'), '');
    const widths: Record<string, number> = {};
    for (const platform of ['ios', 'android', 'mac', 'windows']) {
      const dir = join(site, platform);
      // What a build leaves beside the bundle.
      mkdirSync(join(site, 'dist', platform), { recursive: true });
      writeFileSync(join(site, 'dist', platform, 'parity5-source.txt'), '');
      const dump = { phase: 'hydrated', viewport: [100, 40], scale: 1, colorScheme: 'light', fontScale: 1, tree };
      await judge({ dir, platform, variant, hydrated: { dump, png: join(site, 'web.png') } });
      const { nodes } = JSON.parse(readFileSync(join(dir, 'chromium.json'), 'utf8'));
      widths[platform] = nodes.find((n: any) => n.path === '0').rect[2];
    }
    assert.deepEqual(widths, { ios: 20, android: 20, mac: 10, windows: 10 });
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}, 60_000);
