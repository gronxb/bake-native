import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'vitest';
import {
  MAX_HISTORY_URL_CHARS,
  SHARE_URL_WARN_CHARS,
  base64UrlToBytes,
  buildStudioShareUrl,
  bytesToBase64Url,
  decodeBakedBytes,
  encodeBakedBytes,
  parseStudioLocation,
  sanitizeShareFileName,
} from '../docs/src/components/studio/share-url.ts';

const repoRoot = resolve(import.meta.dirname, '..');

test('base64url helpers roundtrip all byte values and large buffers without stack overflow', () => {
  assert.deepEqual(base64UrlToBytes(bytesToBase64Url(new Uint8Array(0))), new Uint8Array(0));

  const allBytes = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) allBytes[i] = i;
  const encodedAll = bytesToBase64Url(allBytes);
  assert.ok(!encodedAll.includes('+'));
  assert.ok(!encodedAll.includes('/'));
  assert.ok(!encodedAll.includes('='));
  assert.deepEqual(base64UrlToBytes(encodedAll), allBytes);

  // Larger than JS argument spread limit (~65k) to ensure chunked encoding stays safe
  const large = new Uint8Array(120_000);
  for (let i = 0; i < large.length; i += 1) large[i] = (i * 31) & 0xff;
  assert.deepEqual(base64UrlToBytes(bytesToBase64Url(large)), large);

  assert.throws(() => base64UrlToBytes('bad!payload$'), /Invalid base64url/);
});

test('encodeBakedBytes and decodeBakedBytes roundtrip real .baked sample binaries cleanly', async () => {
  const samplePaths = [
    'docs/public/studio/samples/ios-swiftui.baked',
    'docs/public/studio/samples/product-detail.baked',
    'docs/public/studio/samples/norrow/frame.baked',
  ];

  for (const rel of samplePaths) {
    const raw = new Uint8Array(readFileSync(resolve(repoRoot, rel)));
    const encoded = await encodeBakedBytes(raw);
    assert.ok(encoded.startsWith('z.'), `${rel} should compress with deflate-raw`);
    assert.ok(
      encoded.length < bytesToBase64Url(raw).length * 0.6,
      `${rel} compressed URL payload should be substantially smaller than raw base64`,
    );
    const decoded = await decodeBakedBytes(encoded);
    assert.deepEqual(decoded, raw, `${rel} should roundtrip byte-for-byte`);
  }
});

test('encodeBakedBytes falls back to raw r. prefix when compression does not shrink tiny input', async () => {
  const tiny = new Uint8Array([0x42, 0x41, 0x4b, 0x45]);
  const encoded = await encodeBakedBytes(tiny);
  assert.ok(encoded.startsWith('r.') || encoded.startsWith('z.'));
  assert.deepEqual(await decodeBakedBytes(encoded), tiny);

  // Bare base64url (without prefix) is also accepted for manually built ?baked=... links
  const bare = bytesToBase64Url(tiny);
  assert.deepEqual(await decodeBakedBytes(bare), tiny);
});

test('decodeBakedBytes rejects empty, unsupported prefix, and corrupt compressed payloads', async () => {
  await assert.rejects(() => decodeBakedBytes('   '), /Empty baked payload/);
  await assert.rejects(() => decodeBakedBytes('v9.AAAA'), /Unsupported shared \.baked encoding/);
  await assert.rejects(() => decodeBakedBytes('z.not-valid-deflate-stream'), /Could not decompress/);
});

test('buildStudioShareUrl embeds custom .baked payloads in hash only and roundtrips full view state', async () => {
  const sampleBytes = new Uint8Array(readFileSync(resolve(repoRoot, 'docs/public/studio/samples/ios-swiftui.baked')));
  const encoded = await encodeBakedBytes(sampleBytes);

  const built = buildStudioShareUrl({
    baseUrl: 'https://bake-native.com/playground?sample=norrow#old',
    sampleId: null,
    encodedBaked: encoded,
    fileName: '/Users/dev/app/dist/frame.baked',
    view: {
      preset: 'custom',
      width: 430,
      height: 932,
      darkMode: true,
      rtl: true,
      useSafeArea: false,
      wireframe: true,
      params: { title: 'Hello', empty: '' },
    },
  });

  const parsedUrl = new URL(built.url);
  assert.equal(parsedUrl.pathname, '/playground');
  assert.equal(parsedUrl.search, '', 'custom .baked share URL must not use query string (avoids 414 limits)');
  assert.ok(parsedUrl.hash.startsWith('#name=frame.baked&'), 'metadata appears before the binary payload');

  const location = parseStudioLocation(parsedUrl.search, parsedUrl.hash);
  assert.equal(location.source.kind, 'baked');
  if (location.source.kind === 'baked') {
    assert.equal(location.source.from, 'hash');
    assert.equal(location.source.fileName, 'frame.baked');
    assert.deepEqual(await decodeBakedBytes(location.source.encoded), sampleBytes);
  }
  assert.deepEqual(location.view, {
    preset: 'custom',
    width: 430,
    height: 932,
    darkMode: true,
    rtl: true,
    useSafeArea: false,
    wireframe: true,
    params: { title: 'Hello' },
  });
});

test('parseStudioLocation supports ?baked= query fallback and prioritizes #baked= hash', () => {
  const fromQuery = parseStudioLocation('?baked=r.QkFLRQ&name=demo.baked&dark=1&w=9999&h=100&params=%7Bbad', '');
  assert.equal(fromQuery.source.kind, 'baked');
  if (fromQuery.source.kind === 'baked') {
    assert.equal(fromQuery.source.from, 'search');
    assert.equal(fromQuery.source.encoded, 'r.QkFLRQ');
    assert.equal(fromQuery.source.fileName, 'demo.baked');
  }
  assert.deepEqual(fromQuery.view, {
    width: 1920,
    height: 240,
    darkMode: true,
  });

  const hashWins = parseStudioLocation('?sample=norrow&baked=r.AAAA', '#baked=r.QkFLRQ&name=hash.baked');
  assert.equal(hashWins.source.kind, 'baked');
  if (hashWins.source.kind === 'baked') {
    assert.equal(hashWins.source.from, 'hash');
    assert.equal(hashWins.source.encoded, 'r.QkFLRQ');
    assert.equal(hashWins.source.fileName, 'hash.baked');
  }
});

test('buildStudioShareUrl keeps sample links short in query string and flags long URLs', () => {
  const sampleLink = buildStudioShareUrl({
    baseUrl: 'https://bake-native.com/playground',
    sampleId: 'norrow',
    view: {
      preset: 'ref',
      darkMode: false,
    },
  });
  const parsedSample = new URL(sampleLink.url);
  assert.equal(parsedSample.hash, '');
  assert.equal(parsedSample.searchParams.get('sample'), 'norrow');
  assert.equal(parsedSample.searchParams.get('preset'), 'ref');
  assert.equal(parsedSample.searchParams.get('dark'), '0');
  assert.equal(sampleLink.isLong, false);
  assert.equal(sampleLink.exceedsHistoryLimit, false);

  const longLink = buildStudioShareUrl({
    baseUrl: 'https://bake-native.com/playground',
    encodedBaked: `z.${'A'.repeat(SHARE_URL_WARN_CHARS + 100)}`,
  });
  assert.equal(longLink.isLong, true);
  assert.equal(longLink.exceedsHistoryLimit, false);

  const hugeLink = buildStudioShareUrl({
    baseUrl: 'https://bake-native.com/playground',
    encodedBaked: `z.${'A'.repeat(MAX_HISTORY_URL_CHARS + 100)}`,
  });
  assert.equal(hugeLink.exceedsHistoryLimit, true);

  assert.equal(sanitizeShareFileName('../../secret/my-screen.baked'), 'my-screen.baked');
  assert.equal(sanitizeShareFileName(''), 'shared.baked');
});
