// A bundle includes a global also when it is read from a variable that holds the global object, and its manifest asks
// the host app for it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { onTestFinished, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** node-fetch 2.7.0 `browser.js` (MIT). */
const NODE_FETCH = `"use strict";
var getGlobal = function () {
	if (typeof self !== 'undefined') { return self; }
	if (typeof window !== 'undefined') { return window; }
	if (typeof global !== 'undefined') { return global; }
	throw new Error('unable to locate global object');
}
var globalObject = getGlobal();
module.exports = exports = globalObject.fetch;
if (globalObject.fetch) {
	exports.default = globalObject.fetch.bind(globalObject);
}
exports.Headers = globalObject.Headers;
exports.Request = globalObject.Request;
exports.Response = globalObject.Response;
`;

/** Those of the globals below that `bake build` finds in an app whose button runs `src/load.js`. */
async function requiredGlobals(load: string): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), 'bake-library-globals-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const files = {
    'package.json': JSON.stringify({
      name: 'library-globals',
      type: 'module',
      dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
    }),
    'src/App.tsrx': `import { load } from './load.js';
      export function App() @{ <view onClick={() => load('https://example.com/')}>Load</view> }`,
    'src/load.js': load,
    'src/node_modules/node-fetch/package.json': JSON.stringify({
      name: 'node-fetch',
      version: '2.7.0',
      main: 'browser.js',
    }),
    'src/node_modules/node-fetch/browser.js': NODE_FETCH,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'mac', '--json'],
    { cwd: repo, maxBuffer: 32 * 1024 * 1024 },
  );
  const report = JSON.parse(stdout).targets.mac;
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/mac/manifest.json'), 'utf8'));
  return ['binary-fetch', 'match-media', 'websocket'].filter((name) => requires.globals.includes(name));
}

test('a global read from the global object is in the bundle', { timeout: 60_000 }, async () => {
  const [variable, library, other] = await Promise.all([
    requiredGlobals(`const root = typeof window !== 'undefined' ? window : globalThis;
      export const load = (url) => root.matchMedia('(min-width: 600px)').matches && new root.WebSocket(url);`),
    requiredGlobals(`import fetch from 'node-fetch';
      export const load = (url) => fetch(url).then((r) => r.arrayBuffer());`),
    requiredGlobals(`const api = { fetch: (url) => url, matchMedia: (query) => query, WebSocket: class {} };
      export const load = (url) => [api.fetch(url), api.matchMedia(url), new api.WebSocket(url)];`),
  ]);
  assert.deepEqual(variable, ['match-media', 'websocket'], 'WebSocket and matchMedia of a variable');
  assert.deepEqual(library, ['binary-fetch'], 'node-fetch');
  assert.deepEqual(other, [], 'an object with methods of the same names');
});
