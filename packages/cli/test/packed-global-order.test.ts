import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { LAZY_CHUNK_RUNTIME } from '../src/native-chunks.ts';

const repo = resolve(import.meta.dirname, '../../..');

function consumer() {
  const outer = mkdtempSync(join(tmpdir(), 'packed-global-order-'));
  onTestFinished(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(outer, 'app');
  const modules = join(root, 'node_modules');
  symlinkSync(join(repo, 'node_modules'), join(outer, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'sample', private: true, type: 'module' }));
  for (const pkg of ['core', 'react']) {
    const dest = join(modules, '@bake-native', pkg);
    mkdirSync(dest, { recursive: true });
    const archive = join(outer, pkg + '.tgz');
    execFileSync('pnpm', ['pack', '--out', archive], {
      cwd: join(repo, 'packages', pkg),
      shell: process.platform === 'win32',
    });
    execFileSync('tar', ['-xzf', archive, '-C', dest, '--strip-components=1']);
  }
  for (const name of ['magic-string', 'react-reconciler']) {
    symlinkSync(join(repo, 'packages/react/node_modules', name), join(modules, name), 'junction');
  }
  const dep = join(modules, 'first-request');
  mkdirSync(dep);
  writeFileSync(join(dep, 'package.json'), JSON.stringify({ name: 'first-request', type: 'module', main: 'index.js' }));
  writeFileSync(
    join(dep, 'index.js'),
    `
    const CapturedHeaders = globalThis.Headers;
    export function request() { return new CapturedHeaders({'X-Probe':'yes'}).get('x-probe'); }
  `,
  );
  return root;
}

test('packed native dependencies can capture Headers before the first request without forcing fetch into unused apps', async () => {
  const root = consumer();
  for (const useFetch of [true, false]) {
    const request = useFetch ? "import {request} from 'first-request'; globalThis.firstResult = request();" : '';
    writeFileSync(join(root, 'src/App.tsx'), request + '\nexport function App(){return null}');
    for (const resumable of [false, true]) {
      const opts = {
        command: 'build',
        root,
        out: join(root, 'dist'),
        targets: ['ios'],
        hermesc: null,
        hermescFlags: '-O0',
        aotCheck: true,
        bake: resumable,
        resumable,
        prefetch: false,
        viewport: '393x852',
        json: true,
        locales: [],
        styles: [],
      };
      const pre = await preflight(opts);
      assert.ok(pre.report.ok, JSON.stringify(pre.report));
      const sources = await buildNativeSources({ ...opts, ...pre.opts }, pre.gen, 'ios', pre.tools);
      assert.equal(sources.resumable, resumable);
      assert.equal(sources.bundle.webFetch, useFetch);
      // Register chunk factories before boot. The emitted loader still controls evaluation order.
      const factories = [...(sources.split?.lazyChunkCode?.values() ?? [])].join('\n');
      const code = sources.js.replace(LAZY_CHUNK_RUNTIME, () => LAZY_CHUNK_RUNTIME + factories);
      const result = runInNewContext(code + '\n;[globalThis.firstResult, typeof Headers]');
      assert.equal(result[0], useFetch ? 'yes' : undefined);
      assert.equal(result[1], useFetch ? 'function' : 'undefined');
    }
  }
}, 60000);
