import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  BAKED_PARAM_END,
  BAKED_PARAM_SEP,
  BAKED_PARAM_START,
  CUSTOM_TYPE,
  TAG_ID,
  computeHbcIdentity,
  encodeBaked,
} from '@bake-native/core/host';
import { sha256 } from './native-chunks.ts';
import { discoverInspectorScreens, parseCliParamFlags } from './baked-inspector-data.ts';
import { startBakedInspectorServer } from './baked-inspector-server.ts';

test('parseCliParamFlags maps ?, :, and verbatim keys and rejects invalid syntax', () => {
  assert.deepEqual(parseCliParamFlags(['?tab=recent', ':id=42', 'search.q=shoes', 'title=Hello=World']), {
    'search.tab': 'recent',
    'params.id': '42',
    'search.q': 'shoes',
    title: 'Hello=World',
  });
  assert.throws(() => parseCliParamFlags(['no-equals']), /expected KEY=VALUE/);
  assert.throws(() => parseCliParamFlags(['=value']), /expected KEY=VALUE/);
});

test('localhost inspector server serves HTML, catalog, binary .baked, reports, local assets, and blocks path traversal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-inspector-srv-'));
  try {
    const iosDir = join(dir, 'ios');
    mkdirSync(join(iosDir, 'frames'), { recursive: true });
    mkdirSync(join(iosDir, 'assets'), { recursive: true });

    const hbc = new Uint8Array(64).fill(0x2b);
    writeFileSync(join(iosDir, 'app.hbc'), hbc);
    const hbcId = computeHbcIdentity(hbc);

    const paramTab = `${BAKED_PARAM_START}search.tab${BAKED_PARAM_SEP}shop${BAKED_PARAM_END}`;
    const paramId = `${BAKED_PARAM_START}params.id${BAKED_PARAM_SEP}1${BAKED_PARAM_END}`;

    const detailBytes = encodeBaked(
      {
        children: [
          {
            kind: TAG_ID.View,
            className: 'page',
            children: [
              { kind: TAG_ID.Text, text: `Tab: ${paramTab} / Item ${paramId}`, children: [] },
              { kind: TAG_ID.Image, imageSrc: 'assets/hero.png', children: [] },
              { kind: TAG_ID.Custom, customTypeId: CUSTOM_TYPE.Header, customPayload: '{}', children: [] },
            ],
          },
        ],
      },
      { cssSource: '.page { flex: 1; }', hbcIdentity: hbcId, refWidth: 393, refHeight: 852 },
    );
    writeFileSync(join(iosDir, 'frame.baked'), detailBytes);
    writeFileSync(join(iosDir, 'frames', 'detail.baked'), detailBytes);
    const pngStub = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    writeFileSync(join(iosDir, 'assets', 'hero.png'), pngStub);
    writeFileSync(join(dir, 'secret.txt'), 'do-not-leak');

    const detailHash = sha256(detailBytes);
    writeFileSync(
      join(iosDir, 'manifest.json'),
      JSON.stringify({
        target: 'ios',
        defaultScreen: 'detail',
        frame: { file: 'frame.baked', target: 'ios' },
        screens: {
          detail: { file: 'frames/detail.baked', target: 'ios', params: ['id'], search: ['tab', 'q'] },
          live: { baked: false },
        },
        files: {
          'frame.baked': detailHash,
          'frames/detail.baked': detailHash,
          'assets/hero.png': sha256(pngStub),
        },
      }),
    );

    const cat = discoverInspectorScreens(iosDir);
    assert.equal(cat.screens.length, 1);
    assert.deepEqual(cat.screens[0].declaredParams, ['id']);
    assert.deepEqual(cat.screens[0].declaredSearch, ['tab', 'q']);
    assert.equal(cat.dynamicScreens.length, 1);
    assert.equal(cat.dynamicScreens[0].screen, 'live');

    const handle = await startBakedInspectorServer({
      targetPath: iosDir,
      port: 0,
      open: false,
      initialParams: { 'search.tab': 'recent', 'params.id': '99' },
    });
    try {
      assert.match(handle.url, /^http:\/\/127\.0\.0\.1:\d+\/\?q\.tab=recent&p\.id=99$/);
      const base = `http://127.0.0.1:${handle.port}`;

      const htmlRes = await fetch(`${base}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /Bake Inspector/);
      assert.match(html, /qs-input/);

      const catRes = await fetch(`${base}/api/catalog`);
      assert.equal(catRes.status, 200);
      const catJson = (await catRes.json()) as any;
      assert.equal(catJson.screens.length, 1);
      const screenId = catJson.screens[0].id;
      assert.deepEqual(catJson.screens[0].declaredSearch, ['tab', 'q']);

      const binRes = await fetch(`${base}/api/baked/${encodeURIComponent(screenId)}`);
      assert.equal(binRes.status, 200);
      const binBuf = new Uint8Array(await binRes.arrayBuffer());
      assert.equal(binBuf.byteLength, detailBytes.byteLength);

      const repRes = await fetch(`${base}/api/report/${encodeURIComponent(screenId)}`);
      assert.equal(repRes.status, 200);
      const repJson = (await repRes.json()) as any;
      assert.equal(repJson.ok, true);
      assert.equal(repJson.pairing.hbcMatched, true);
      assert.equal(repJson.pairing.manifestMatched, true);
      assert.equal(repJson.params.length, 2);
      assert.equal(repJson.header.kindTable, 4);
      assert.equal(repJson.stats.tagCounts.Custom, 1);
      assert.equal(repJson.tree[0].children[2].customTypeId, CUSTOM_TYPE.Header);

      const assetRes = await fetch(`${base}/api/assets/${encodeURIComponent(screenId)}/hero.png`);
      assert.equal(assetRes.status, 200);
      assert.equal(assetRes.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await assetRes.arrayBuffer()), pngStub);

      // Path traversal must be rejected
      const traversalRes = await fetch(`${base}/api/assets/${encodeURIComponent(screenId)}/..%2Fsecret.txt`);
      assert.equal(traversalRes.status, 404);
    } finally {
      await handle.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
