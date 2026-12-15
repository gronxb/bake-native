// pnpm exec vitest run packages/cli/test/dev-native-session.test.ts
//
// The error modal of a native `bake dev` target (src/dev-native-session.ts) against a fake host:
// which rounds may close it. A render error unmounts the app's tree, so closing the modal on a
// round that runs no JavaScript (a stylesheet save, or a save that changes nothing) leaves a blank
// window and forgets the error that `/__bake/last-error.json` serves.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import type { NativeDevResult, NativeDevState } from '../src/build.ts';
import { DEV_EVENT_PREFIX } from '../src/dev-native-bridge.ts';
import { nativeSession } from '../src/dev-native-session.ts';
import type { DevAnswer, DevControlServer, DevHeader, DevHost } from '../src/dev-protocol.ts';
import { buildErrorPayload } from '../src/dev-symbolicate.ts';

const timing = (build: number) => ({ build, saveAt: 0, reason: 'test', buildMs: 0 });

function stateOf(css: string): NativeDevState {
  return { target: 'mac', modules: new Map([['src/App.tsx', 'a']]), css, base: 'base', dir: '/build/1' };
}

/** A connected host that applies every frame and records the JavaScript it was sent. */
function harness() {
  const scripts: string[] = [];
  const host: DevHost = {
    platform: 'mac',
    build: 1,
    open: true,
    lastSeq: 0,
    send() {},
    async request(header: DevHeader, payload?: Uint8Array): Promise<DevAnswer> {
      if (header.type === 'js' && payload) scripts.push(Buffer.from(payload).toString('utf8'));
      return { ok: true, level: header.type === 'css' ? 0 : 1, ms: 0 };
    },
    close() {},
  };
  const control = { host: () => host } as unknown as DevControlServer;
  let cleared = 0;
  const session = nativeSession(
    'mac',
    { load: async () => true, close: async () => {} },
    control,
    () => {},
    {
      root: mkdtempSync(join(tmpdir(), 'bake-native-session-')),
      devtools: null,
      onReloadRequest() {},
      onClearError: () => cleared++,
    },
  );
  const shows = () => scripts.filter((s) => s.includes('__bakeDevOverlay.show(')).length;
  const hides = () => scripts.filter((s) => s.includes('__bakeDevOverlay.hide()')).length;
  return { session, shows, hides, cleared: () => cleared };
}

const noFull = async (): Promise<never> => {
  throw new Error('the round must not rebuild the whole bundle');
};

/** The app runs build 1 with `css`, connected for hot updates. */
async function running(css = 'a{}') {
  const h = harness();
  const full = { kind: 'full', dir: '/build/1', state: stateOf(css) } as unknown as NativeDevResult;
  assert.equal(await h.session.show(full, timing(1), noFull), true);
  return h;
}

/** The app reports a render error over the bridge; resolves once the modal script was sent. */
async function renderError(h: Awaited<ReturnType<typeof running>>) {
  const line = DEV_EVENT_PREFIX + JSON.stringify({ type: 'error', name: 'Error', message: 'render crash', stack: '' });
  assert.equal(h.session.handleBridgeLine(line, 'host'), true);
  for (let i = 0; i < 100 && h.shows() === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.shows(), 1, 'the error modal was sent to the host');
}

const cssRound = (css: string): NativeDevResult => ({ kind: 'css', css, state: stateOf(css) });
const patchRound = (css: string): NativeDevResult =>
  ({ kind: 'patch', hbc: Buffer.from('patch'), modules: ['src/App.tsx'], state: stateOf(css) }) as NativeDevResult;

test('a save that changes nothing keeps the modal of a render error', async () => {
  const h = await running('a{}');
  await renderError(h);
  assert.equal(await h.session.show(cssRound('a{}'), timing(2), noFull), true);
  assert.equal(h.hides(), 0, 'the modal stays over the unmounted tree');
  assert.equal(h.cleared(), 0, 'the last error is kept');
});

test('a stylesheet save keeps the modal of a render error', async () => {
  const h = await running('a{}');
  await renderError(h);
  assert.equal(await h.session.show(cssRound('a{color:red}'), timing(2), noFull), true);
  assert.equal(h.hides(), 0, 'the modal stays over the unmounted tree');
  assert.equal(h.cleared(), 0, 'the last error is kept');
});

test('a JavaScript patch that applies cleanly closes the modal of a render error', async () => {
  const h = await running('a{}');
  await renderError(h);
  assert.equal(await h.session.show(patchRound('a{}'), timing(2), noFull), true);
  assert.equal(h.hides(), 1);
  assert.equal(h.cleared(), 1);
});

test('a stylesheet save that builds closes the modal of a build error', async () => {
  const h = await running('a{}');
  await h.session.showBuildError(
    buildErrorPayload({ target: 'mac', build: 2, diagnostics: ['src/styles.css: bad'], errors: [], root: '/app' }),
  );
  assert.equal(await h.session.show(cssRound('a{color:red}'), timing(3), noFull), true);
  assert.equal(h.hides(), 1);
  assert.equal(h.cleared(), 1);
});
