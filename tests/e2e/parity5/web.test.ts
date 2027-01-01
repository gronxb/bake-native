// The Chromium side of the text allowance under a layer: what web.ts records for each paint property.
// Needs Chromium, so the root config leaves it out like the other web.test.ts files.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run parity5/web.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { comparePixelsAttributed, TEXT_AA, textAA } from './compare.ts';
import { layerCuts } from './layer-paint.ts';
import { windowAround } from './page-view.ts';
import { chromiumArgs, chromiumSnap } from './web.ts';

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

// A small blur keeps the ink of a text, its centre and its colours, which is all that the allowance reads (#595). So text
// under a box that filters its backdrop gets none. The same box without the blur is judged as before.
test('text behind a box that blurs its backdrop gets no allowance, and text on it or under a plain tint keeps its own', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-backdrop-web-'));
  const browser = await chromium.launch({ args: chromiumArgs(1) });
  try {
    const fill = 'position: absolute; inset: 0';
    const white = 'background: rgba(255, 255, 255, 0.4)';
    const black = 'background: rgba(0, 0, 0, 0.1)';
    const corner =
      'inset: auto 0 0 auto; margin: 0; padding: 0; border: 0; width: 20px; height: 10px; background: white';
    const box = (css: string, inner = '') => `<div class="box" style="${fill}; ${css}">${inner}</div>`;
    const top = (tag: string, open: string, css: string) =>
      `<style>${tag}::backdrop { ${css} }</style><${tag} ${tag === 'div' ? 'popover="manual"' : ''} style="${corner}"></${tag}>` +
      `<script>document.currentScript.previousElementSibling.${open}()</script>`;
    // [name, the font of the text, the box over it with a given blur, the colours that dim the text without the blur]
    const cases: [string, string, (blur: string) => string, string[] | undefined][] = [
      ['2px over 18px', '18px/26px', (blur) => box(`${white}; ${blur}`), ['#ffffff66']],
      ['4px over 32px', 'bold 32px/40px', (blur) => box(`${white}; ${blur}`), ['#ffffff66']],
      ['taps through', '18px/26px', (blur) => box(`pointer-events: none; ${blur}`), undefined],
      [
        'on ::before',
        '18px/26px',
        (blur) => `<style>.box::before { content: ""; ${fill}; ${blur} }</style>${box(black)}`,
        ['#0000001a'],
      ],
      ['under a dialog', '18px/26px', (blur) => top('dialog', 'showModal', `${black}; ${blur}`), ['#0000001a']],
      ['under a popover', '18px/26px', (blur) => top('div', 'showPopover', `${black}; ${blur}`), ['#0000001a']],
      [
        'under a clear ::backdrop',
        '18px/26px',
        (blur) => top('dialog', 'showModal', `background: none; ${blur}`),
        undefined,
      ],
    ];
    const words = 'Text behind a panel that blurs';
    const own = 'Text on it';
    // Letters as a host may place them: a little beside Chromium's, and inside the allowance.
    const moved = 'margin-left: 0.25px';
    const snap = async (name: string, font: string, over: string, behind = '', on = '') => {
      const site = join(dir, name);
      mkdirSync(site);
      const text = 'margin: 0; position: absolute; left: 10px; color: #1d1d1f; white-space: nowrap';
      writeFileSync(
        join(site, 'index.html'),
        '<!doctype html><body style="margin: 0; background: white"><div id="root"><div style="position: relative; height: 100px">' +
          `<p style="${text}; top: 10px; font: ${font} Arial; ${behind}">${words}</p>${over}` +
          `<p style="${text}; top: 64px; font: 18px/26px Arial; ${on}">${own}</p></div></div></body>`,
      );
      const [png, pngNoText, json] = ['.png', '-notext.png', '.json'].map((end) => join(dir, name + end));
      const size = { width: 600, height: 100, scale: 1, scheme: 'light' };
      const dump = await chromiumSnap({ webDir: site, ...size, json, png, pngNoText, browser });
      return { png, pngNoText, text: dump.nodes.find((n: any) => n.text === words), dump };
    };
    type Snap = Awaited<ReturnType<typeof snap>>;
    const passes = (native: Snap, web: Snap, allowance = true) => {
      const nodes = web.dump.nodes.map((n: any) => ({ ...n, role: n.text ? 'text' : 'view' }));
      const host = { source: 'windows', viewport: [600, 100], nodes };
      const limits = [TEXT_AA.windows, { platform: 'windows' }] as const;
      const text = textAA(native.png, web.png, web.pngNoText, 1, host, web.dump, ...limits);
      const diff = join(dir, 'diff.png');
      return comparePixelsAttributed(
        native.png,
        web.png,
        diff,
        1,
        host,
        web.dump,
        [],
        undefined,
        allowance ? text : undefined,
      ).ok;
    };
    const found = [];
    for (const [i, [name, font, over]] of cases.entries()) {
      const blur = `backdrop-filter: blur(${font.includes('32px') ? 4 : 2}px)`;
      const [blurred, blurredOn, plain, plainMoved] = await Promise.all([
        snap(`${i}-blurred`, font, over(blur)),
        snap(`${i}-blurred-on`, font, over(blur), '', moved),
        snap(`${i}-plain`, font, over('')),
        snap(`${i}-plain-moved`, font, over(''), moved),
      ]);
      found.push({
        name,
        equal: passes(blurred, blurred),
        missingBlur: passes(plain, blurred),
        // The top layer covers this text too.
        movedOn: name.startsWith('under') || passes(blurredOn, blurred),
        dimmed: blurred.text.overlays,
        plain: passes(plain, plain),
        plainMoved: passes(plainMoved, plain),
        // SETUP: the moved letters need the allowance.
        withoutAllowance: passes(plainMoved, plain, false),
        plainDimmed: plain.text.overlays,
      });
    }
    assert.deepEqual(
      found,
      cases.map(([name, , , dims]) => ({
        name,
        equal: true,
        missingBlur: false,
        movedOn: true,
        dimmed: undefined,
        plain: true,
        plainMoved: true,
        withoutAllowance: false,
        plainDimmed: dims,
      })),
    );
    // A clear box whose `::before` blurs paints nothing itself. The web side alone has to say that it covers the text: a
    // native dump need not name what a generated box paints.
    const clear = (css: string) => `<style>.box::before { content: ""; ${fill}; ${css} }</style>${box('')}`;
    const covers = async (name: string, css: string) =>
      (await snap(name, '18px/26px', clear(css))).text.layers[0].paints;
    assert.equal(await covers('clear-blurred', 'backdrop-filter: blur(2px)'), true);
    assert.equal(await covers('clear-plain', ''), false);
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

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
