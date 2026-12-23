// The Chromium side of the text allowance under a layer: what web.ts records for each paint property.
// Needs Chromium, so the root config leaves it out like the other web.test.ts files.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run parity5/web.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { layerCuts } from './layer-paint.ts';
import { chromiumSnap } from './web.ts';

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
