import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { onTestFinished, test } from 'vitest';
import { LAZY_CHUNK_RUNTIME } from '../src/native-chunks.ts';
import { bundleFilesCheck } from '../src/bundle-files.ts';
import { RUNTIME_PROVIDES, check } from '@bake-native/compiler';
import { copyBundleFiles } from '../src/xcframework.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const bakeCli = join(repo, 'packages/cli/dist/bake.js');
const headlessBin = process.env.BAKE_HEADLESS ?? join(repo, 'native/rust/target/release/bake_headless');
if (process.env.BAKE_HEADLESS) assert.ok(existsSync(headlessBin), `missing Hermes host: ${headlessBin}`);

function buildProject(files: Record<string, string>, resumable?: boolean | 'interaction') {
  const root = mkdtempSync(join(tmpdir(), 'bake-lazy-chunks-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  if (resumable !== undefined)
    files = { 'bake.config.ts': `export default { targets: ['mac'], resumable: ${JSON.stringify(resumable)} };\n`, ...files };
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const run = spawnSync(
    process.execPath,
    [bakeCli, 'build', '--root', root, '--target', 'mac', '--json'],
    { encoding: 'utf8', cwd: repo, maxBuffer: 32 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(`bake build failed:\nSTDOUT: ${run.stdout}\nSTDERR: ${run.stderr}`);
  }
  const report = JSON.parse(run.stdout).targets.mac;
  assert.equal(report.ok, true, `mac target failed: ${JSON.stringify(report.errors)}`);
  const distDir = join(root, 'dist/mac');
  const manifest = JSON.parse(readFileSync(join(distDir, 'manifest.json'), 'utf8'));
  return { root, distDir, report, manifest };
}

test('a shared registry tracks optional and required calls across native chunks', () => {
  const { manifest } = buildProject({
    'src/App.tsrx': `import { NativeModuleRegistry } from '@bake-native/octane';
      export function App() @{
        <view onClick={() => {
          NativeModuleRegistry.get<{ track(): void }>('Analytics')?.track();
          import('./later').then(m => m.run());
        }}>Hello</view>
      }`,
    'src/later.ts': `import { NativeModuleRegistry } from '@bake-native/octane';
      export function run() {
        const greeter = NativeModuleRegistry.getEnforcing<{ hello(name: string): string }>('Greeter');
        return greeter.hello('Ada');
      }`,
  });
  assert.deepEqual(manifest.requires.nativeModules, ['Greeter']);
  assert.deepEqual(manifest.requires.optionalNativeModules, ['Analytics']);
  assert.deepEqual(manifest.requires.runtimeCalls, { Analytics: ['track'], Greeter: ['hello'] });
});

test('a spec-exported NativeModuleRegistry.getEnforcing handle tracks per-member calls across lazy chunks', () => {
  const { manifest } = buildProject({
    'native/greeter/Greeter.native.ts': `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
      export interface Greeter extends NativeModule {
        hello(name: string): string;
        goodbye(name: string): string;
      }
      export const Greeter = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Greeter>('Greeter');
    `,
    'src/App.tsrx': `import { Greeter } from '../native/greeter/Greeter.native';
      export function App() @{
        <view onClick={() => {
          Greeter.hello('Ada');
          import('./later').then(m => m.run());
        }}>Hello</view>
      }`,
    'src/later.ts': `import { Greeter } from '../native/greeter/Greeter.native';
      export function run() {
        return Greeter.hello('Grace');
      }`,
  });
  assert.deepEqual(manifest.requires.nativeModules, ['Greeter']);
  // Must track only the called member (`hello`), never leaking `goodbye` via a `member: null` spec export.
  assert.deepEqual(Object.keys(manifest.requires.native ?? {}), ['Greeter.hello']);
});

test('only a lazy chunk using WebSocket requires a socket-capable host, not fetch alone', () => {
  const build = (action: string) =>
    buildProject({
      'package.json': JSON.stringify({
        name: 'network-globals',
        type: 'module',
        dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
      }),
      'src/App.tsrx': `export function App() @{
        <view onClick={() => import('./network.js').then(m => m.run())}>Connect</view>
      }`,
      'src/network.js': `export function run() { ${action} }`,
    });
  const older = { ...RUNTIME_PROVIDES, globals: RUNTIME_PROVIDES.globals.filter((g: string) => g !== 'websocket') };
  const socket = build("new globalThis.WebSocket('wss://example.com/')");
  assert.equal(socket.report.webFetch, true);
  assert.ok(socket.manifest.requires.globals.includes('websocket'));
  assert.ok(!socket.manifest.requires.globals.includes('binary-fetch'));
  assert.ok(check(socket.manifest, RUNTIME_PROVIDES).ok);
  assert.deepEqual(check(socket.manifest, older).reasons, ['global `websocket`: this runtime does not install it']);
  const http = build("fetch('https://example.com/')");
  assert.ok(http.manifest.requires.globals.includes('binary-fetch'));
  assert.ok(check(http.manifest, older).ok);
  assert.doesNotMatch(readFileSync(join(http.distDir, 'app.js'), 'utf8'), /\bWebSocket\b/);
});

test(
  'resumable: false keeps single-chunk apps in app.hbc',
  { timeout: 60_000 },
  () => {
    const { distDir, manifest } = buildProject({
      'package.json': JSON.stringify({
        name: 'single-chunk',
        type: 'module',
        dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
      }),
      'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [count, setCount] = useState(0);
  <view>
    <view onClick={() => setCount(count + 1)}>{'Count ' + count}</view>
  </view>
}
`,
      'bake.config.ts': "export default { targets: ['mac'], resumable: false };",
    });
    assert.equal(existsSync(join(distDir, 'chunks')), false);
    assert.equal(manifest.chunks, undefined);
    assert.equal(manifest.resumable, undefined);
  },
);

test('lazy factories expose in-progress exports to cycles and cache even falsy failures', () => {
  const loader = runInNewContext(LAZY_CHUNK_RUNTIME);
  let calls = 0;
  loader.d('a', (require: typeof loader.r, _module: unknown, exports: { b?: unknown }) => {
    exports.b = require('b');
  });
  loader.d('b', (require: typeof loader.r, module: { exports: unknown }) => {
    module.exports = require('a');
  });
  loader.d('broken', () => {
    calls++;
    throw undefined;
  });
  const a = loader.r('a');
  assert.equal(a.b, a);
  for (let i = 0; i < 2; i++)
    assert.throws(
      () => loader.r('broken'),
      (error) => error === undefined,
    );
  assert.equal(calls, 1);
  assert.equal(loader.r('a'), a);
});

test('host load failures do not create a cached module', () => {
  const failure = new Error('missing file');
  const loader = runInNewContext(LAZY_CHUNK_RUNTIME, {
    __bn: {
      evalChunk() {
        throw failure;
      },
    },
  });
  loader.m = { missing: 'hash' };
  assert.throws(
    () => loader.r('missing'),
    (error) => error === failure,
  );
  assert.equal(Object.hasOwn(loader.c, 'missing'), false);
});

test('repeated imports reject with the original evaluation error in Hermes', { timeout: 60_000 }, () => {
  const { distDir, manifest } = buildProject(
    {
      'package.json': JSON.stringify({
        name: 'lazy-failure',
        type: 'module',
        dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
      }),
      'src/App.tsrx': `import { useState } from 'octane';
import { counter } from './counter.js';
export function App() @{
  const [label, setLabel] = useState('Idle');
  const run = async () => {
    const load = () => import('./broken.js').then(m => m.partial, error => error);
    const first = await load();
    const second = await load();
    const other = await import('./other.js');
    setLabel([first.message, first === second, counter.runs, other.value].join('-'));
  };
  <view><text>{label}</text><view onClick={run}>Run</view></view>
}
`,
      'src/counter.js': 'export const counter = { runs: 0 };',
      'src/broken.js': `import { counter } from './counter.js';
counter.runs++;
export const partial = true;
throw new Error('broken');`,
      'src/other.js': "export const value = 'ok';",
    },
    false,
  );
  assert.ok(manifest.chunks.length >= 2);
  if (!existsSync(headlessBin)) return;
  const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Run'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const { postTapTexts } = JSON.parse(run.stdout);
  assert.ok(postTapTexts.includes('broken-true-1-ok'), JSON.stringify(postTapTexts));
});

test('dynamic import() splits into lazy chunks/*.hbc and evaluates on demand in Hermes', { timeout: 60_000 }, () => {
  const { distDir, manifest } = buildProject({
    'package.json': JSON.stringify({
      name: 'lazy-split-octane',
      type: 'module',
      dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
    }),
    'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [label, setLabel] = useState('Idle');
  const runA = () => {
    import('./feature-a.js').then((m) => setLabel(m.runA()));
  };
  const runB = () => {
    import('./feature-b.js').then((m) => setLabel(m.runB()));
  };
  <view>
    <text>{label}</text>
    <view onClick={runA}>Run A</view>
    <view onClick={runB}>Run B</view>
  </view>
}
`,
    'src/feature-a.js': `export function runA() { return 'Loaded Feature A'; }\n`,
    'src/feature-b.js': `export function runB() { return 'Loaded Feature B'; }\n`,
  }, false);

  const chunksDir = join(distDir, 'chunks');
  assert.equal(existsSync(chunksDir), true, 'chunks/ directory should be emitted');
  const hbcChunks = readdirSync(chunksDir).filter((f) => f.endsWith('.hbc'));
  assert.equal(hbcChunks.length, 2, 'two dynamic imports should emit two lazy .hbc chunks');
  assert.equal(manifest.chunks?.length, 2);
  for (const id of manifest.chunks) {
    assert.ok(manifest.files[id], `manifest.files should hash ${id}`);
  }

  if (existsSync(headlessBin)) {
    const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Run A'], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim());
    assert.equal(out.bakedLoaded, true);
    assert.equal(out.viewsCreatedOnAdopt, 0);
    assert.equal(out.chunksLoadedOnBoot, 0, 'no lazy chunks should load during boot');
    assert.equal(out.chunksLoadedAfterTap, 1, 'tapping Run A should evaluate only feature-a chunk');
    assert.equal(out.tapHandled, true);
    assert.ok(out.postTapTexts.includes('Loaded Feature A'));
  }
});

test(
  "resumable: 'interaction' keeps a tiny Qwik-style boot shell (< 4 KiB app.hbc) for Octane and React and wakes on the first tap",
  { timeout: 60_000 },
  () => {
    for (const kind of ['octane', 'react'] as const) {
      const files: Record<string, string> =
        kind === 'octane'
          ? {
              'package.json': JSON.stringify({
                name: 'resumable-octane',
                type: 'module',
                dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
              }),
              'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [label, setLabel] = useState('Sleeping');
  const wake = () => {
    import('./feature.js').then((m) => setLabel(m.answer()));
  };
  <view>
    <text>{label}</text>
    <view onClick={wake}>Wake Now</view>
  </view>
}
`,
              'src/feature.js': `export function answer() { return 'Resumed ' + (20 + 22); }\n`,
            }
          : {
              'package.json': JSON.stringify({
                name: 'resumable-react',
                type: 'module',
                dependencies: { '@bake-native/react': 'workspace:*', react: '*' },
              }),
              'src/App.tsx': `import { useState } from 'react';
export function App() {
  const [label, setLabel] = useState('Sleeping');
  return (
    <bake-container>
      <bake-text>{label}</bake-text>
      <bake-container onClick={() => import('./feature.js').then((m) => setLabel(m.answer()))}>Wake Now</bake-container>
    </bake-container>
  );
}
`,
              'src/feature.js': `export function answer() { return 'Resumed ' + (20 + 22); }\n`,
            };

      const { distDir, manifest } = buildProject(files, 'interaction');
      const bootHbcBytes = statSync(join(distDir, 'app.hbc')).size;
      assert.ok(bootHbcBytes < 4096, `${kind} resumable app.hbc should be < 4 KiB, got ${bootHbcBytes}`);
      assert.equal(manifest.resumable, 'interaction');
      assert.ok(
        manifest.chunks.some((c: string) => /^chunks\/app-main-[0-9a-f]{8}\.hbc$/.test(c)),
        `expected content-hashed app-main chunk, got ${JSON.stringify(manifest.chunks)}`,
      );

      if (existsSync(headlessBin)) {
        const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Wake Now'], {
          encoding: 'utf8',
        });
        assert.equal(run.status, 0, run.stderr);
        const out = JSON.parse(run.stdout.trim());
        const appMain = manifest.chunks.find((c: string) => /^chunks\/app-main-[0-9a-f]{8}\.hbc$/.test(c));
        const featureChunk = manifest.chunks.find((c: string) => /^chunks\/feature-[0-9a-f]{8}\.hbc$/.test(c));
        assert.ok(appMain);
        assert.ok(featureChunk);
        assert.equal(out.bakedLoaded, true);
        assert.equal(out.viewsCreatedOnAdopt, 0);
        assert.equal(out.chunksLoadedOnBoot, 0, `${kind} resumable boot must not load app-main or feature chunks`);
        if (kind === 'react') {
          assert.ok(out.chunksLoaded.includes(appMain), 'react first tap should wake app-main');
        } else {
          assert.equal(
            out.chunksLoaded.includes(appMain),
            false,
            'octane QRL should handle tap without waking app-main',
          );
        }
        assert.ok(out.chunksLoaded.includes(featureChunk), `${kind} first tap should load feature chunk`);
        assert.equal(out.tapHandled, true);
        assert.ok(out.postTapTexts.includes('Resumed 42'), `${kind} postTapTexts: ${JSON.stringify(out.postTapTexts)}`);

        // Fallback without frame.baked: hasBakedTree() is false -> wakes app-main immediately.
        const unbakedRun = spawnSync(
          headlessBin,
          ['--bundle', join(distDir, 'app.hbc'), '--baked', join(distDir, 'nonexistent.baked')],
          { encoding: 'utf8' },
        );
        assert.equal(unbakedRun.status, 0, unbakedRun.stderr);
        const unbakedOut = JSON.parse(unbakedRun.stdout.trim());
        assert.equal(unbakedOut.bakedLoaded, false);
        assert.ok(unbakedOut.chunksLoaded.includes(appMain), `${kind} unbaked fallback must immediately wake app-main`);
        assert.equal(
          unbakedOut.chunksLoaded.includes(featureChunk),
          false,
          `${kind} unbaked fallback must not load lazy feature`,
        );
      }
    }
  },
);

test(
  'Phase 2 Octane QRL: pure UI tap and dynamic import tap execute with 0-hydration (app-main.hbc never loaded)',
  { timeout: 60_000 },
  () => {
    const { distDir, manifest } = buildProject(
      {
        'package.json': JSON.stringify({
          name: 'resumable-qrl-octane',
          type: 'module',
          dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
        }),
        'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [count, setCount] = useState(0);
  const [status, setStatus] = useState('Idle');
  const inc = () => setCount(count + 1);
  const load = () => {
    import('./feature.js').then((m) => setStatus(m.greeting()));
  };
  <view>
    <text>{'Count: ' + count}</text>
    <text>{status}</text>
    <view onClick={inc}>Increment</view>
    <view onClick={load}>Load Feature</view>
  </view>
}
`,
        'src/feature.js': `export function greeting() { return 'Hello From Lazy Chunk'; }\n`,
      },
      'interaction',
    );

    assert.equal(manifest.resumable, 'interaction');
    assert.equal(manifest.resumableQrl, 2, 'both handlers should be extracted into the per-screen QRL chunk');
    const qrlChunks = manifest.chunks.filter((c: string) => /^chunks\/qrl-screen-[0-9a-f]{8}\.hbc$/.test(c));
    const appMain = manifest.chunks.find((c: string) => /^chunks\/app-main-[0-9a-f]{8}\.hbc$/.test(c));
    assert.equal(
      qrlChunks.length,
      1,
      `expected 1 consolidated per-screen qrl chunk in ${JSON.stringify(manifest.chunks)}`,
    );
    const [qrlScreen] = qrlChunks;
    assert.ok(appMain, `expected content-hashed app-main chunk in ${JSON.stringify(manifest.chunks)}`);
    const bootBytes = statSync(join(distDir, 'app.hbc')).size;
    const qrlScreenBytes = statSync(join(distDir, qrlScreen)).size;
    assert.ok(bootBytes < 4096, `boot shell app.hbc should be < 4 KiB, got ${bootBytes}`);
    assert.ok(qrlScreenBytes < 2048, `qrl-screen should be < 2 KiB, got ${qrlScreenBytes}`);

    if (existsSync(headlessBin)) {
      // 1. Tap pure UI button "Increment": loads ONLY qrl-screen (1 evalChunk), NEVER app-main!
      const incRun = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Increment'], {
        encoding: 'utf8',
      });
      assert.equal(incRun.status, 0, incRun.stderr);
      const incOut = JSON.parse(incRun.stdout.trim());
      assert.equal(incOut.bakedLoaded, true);
      assert.equal(incOut.viewsCreatedOnAdopt, 0);
      assert.equal(incOut.chunksLoadedOnBoot, 0);
      assert.deepEqual(incOut.chunksLoaded, [qrlScreen]);
      assert.ok(incOut.postTapTexts.includes('Count: 1'), `got ${JSON.stringify(incOut.postTapTexts)}`);

      // 2. Tap "Load Feature": loads ONLY qrl-screen + chunks/feature-*.hbc, NEVER app-main!
      const featRun = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Load Feature'], {
        encoding: 'utf8',
      });
      assert.equal(featRun.status, 0, featRun.stderr);
      const featOut = JSON.parse(featRun.stdout.trim());
      assert.equal(featOut.bakedLoaded, true);
      assert.equal(featOut.viewsCreatedOnAdopt, 0);
      assert.equal(featOut.chunksLoadedOnBoot, 0);
      assert.equal(featOut.chunksLoaded.includes(appMain), false, 'app-main must NOT be loaded');
      assert.equal(featOut.chunksLoaded.length, 2);
      assert.ok(featOut.postTapTexts.includes('Hello From Lazy Chunk'), `got ${JSON.stringify(featOut.postTapTexts)}`);
    }
  },
);

test('Octane adopts the tapped state when the wake after the baked frame follows a QRL press', { timeout: 60_000 }, () => {
  const { distDir, manifest } = buildProject({
    'src/App.tsrx': `import { useState } from 'octane';
const items = ['Tea', 'Coffee'];
export function App() @{
  const [count, setCount] = useState(2);
  const [status, setStatus] = useState('Ready');
  <view>
    <view>@for (const item of items; key item) { <text>{item}</text> }</view>
    <text>{'Count: ' + count}</text>
    <text>{status}</text>
    <view onClick={() => { setCount(0); setStatus(JSON.stringify({ count })); }}>Reset</view>
  </view>
}`,
  }, undefined);
  assert.equal(manifest.resumableQrl, 1);
  if (!existsSync(headlessBin)) return;
  const run = spawnSync(headlessBin, [
    '--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Reset', '--post-tap-advance-ms', '100',
  ], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.match(out.chunksLoaded[0], /^chunks\/qrl-screen-/);
  assert.match(out.chunksLoaded[1], /^chunks\/app-main-/);
  assert.deepEqual(out.postTapTexts, ['Tea', 'Coffee', 'Count: 0', '{"count":2}', 'Reset']);
});

test('a row that captures component state updates with the rest of the screen', { timeout: 60_000 }, () => {
  const { distDir, manifest } = buildProject({
    'src/App.tsrx': `import { useState } from 'octane';
const items = ['Tea', 'Coffee'];
export function App() @{
  const [count, setCount] = useState(0);
  <view>
    <view>@for (const item of items; key item) { <text>{item + ': ' + count}</text> }</view>
    <text>{'Count: ' + count}</text>
    <view onClick={() => setCount(count + 1)}>Increment</view>
  </view>
}`,
  }, 'interaction');
  assert.equal(manifest.resumableQrl, undefined);
  if (!existsSync(headlessBin)) return;
  const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Increment'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).postTapTexts, ['Tea: 1', 'Coffee: 1', 'Count: 1', 'Increment']);
});

test(
  'Phase 2 Octane QRL safely falls back to Phase 1 escalation on structural @if control flow',
  { timeout: 60_000 },
  () => {
    const { distDir, manifest } = buildProject(
      {
        'package.json': JSON.stringify({
          name: 'resumable-structural-octane',
          type: 'module',
          dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
        }),
        'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [open, setOpen] = useState(false);
  <view>
    <view onClick={() => setOpen(!open)}>Toggle</view>
    @if (open) {
      <text>Expanded Panel</text>
    }
  </view>
}
`,
      },
      'interaction',
    );

    assert.equal(manifest.resumable, 'interaction');
    assert.equal(manifest.resumableQrl, undefined, 'structural @if should fall back to Phase 1 app-main wake');

    if (existsSync(headlessBin)) {
      const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Toggle'], {
        encoding: 'utf8',
      });
      assert.equal(run.status, 0, run.stderr);
      const out = JSON.parse(run.stdout.trim());
      assert.equal(out.bakedLoaded, true);
      assert.equal(out.chunksLoadedOnBoot, 0);
      assert.equal(out.chunksLoaded.length, 1);
      assert.match(out.chunksLoaded[0], /^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
      assert.ok(out.postTapTexts.includes('Expanded Panel'));
    }
  },
);

test(
  'OTA guarantees: reproducible cross-dir builds, zero-cascade surgical chunk diffs, .hbc-only verification, and compat gating',
  { timeout: 60_000 },
  () => {
    const mkFiles = (greeting: string, incStep = 1) => ({
      'package.json': JSON.stringify({
        name: 'ota-resumable',
        type: 'module',
        dependencies: { '@bake-native/octane': 'workspace:*', octane: '*' },
      }),
      'src/App.tsrx': `import { useState } from 'octane';
export function App() @{
  const [count, setCount] = useState(0);
  const [status, setStatus] = useState('Idle');
  const inc = () => setCount(count + ${incStep});
  const load = () => {
    import('./feature.js').then((m) => setStatus(m.greeting()));
  };
  const loadOther = () => {
    import('./other.js').then((m) => setStatus(m.other()));
  };
  <view>
    <text>{'Count: ' + count}</text>
    <text>{status}</text>
    <view onClick={inc}>Increment</view>
    <view onClick={load}>Load Feature</view>
    <view onClick={loadOther}>Load Other</view>
  </view>
}
`,
      'src/feature.js': `export function greeting() { return ${JSON.stringify(greeting)}; }\n`,
      'src/other.js': `export function other() { return 'Unchanged Other Module'; }\n`,
    });

    // 1. Cross-directory byte-for-byte determinism: building identical sources in two separate directories
    // produces 100% identical app.hbc, chunks/*.hbc, frame.baked, app.css, and manifest.json!
    const buildA1 = buildProject(mkFiles('Release v1'), 'interaction');
    const buildA2 = buildProject(mkFiles('Release v1'), 'interaction');
    assert.deepEqual(
      buildA1.manifest,
      buildA2.manifest,
      'manifest.json must be byte-for-byte deterministic across directories',
    );
    assert.equal(
      Buffer.compare(readFileSync(join(buildA1.distDir, 'app.hbc')), readFileSync(join(buildA2.distDir, 'app.hbc'))),
      0,
      'app.hbc must be byte-identical across build directories',
    );
    assert.equal(
      Buffer.compare(
        readFileSync(join(buildA1.distDir, 'frame.baked')),
        readFileSync(join(buildA2.distDir, 'frame.baked')),
      ),
      0,
      'frame.baked must be byte-identical across build directories',
    );
    for (const chunkId of buildA1.manifest.chunks) {
      assert.equal(
        Buffer.compare(readFileSync(join(buildA1.distDir, chunkId)), readFileSync(join(buildA2.distDir, chunkId))),
        0,
        `${chunkId} must be byte-identical across build directories`,
      );
    }

    // 2. Zero-cascade surgical diff: changing ONLY feature.js changes ONLY feature chunk + tiny boot shell app.hbc + frame.hbcFnv!
    // app-main, other, and ALL QRL handler chunks (even the handler calling import('./feature.js')) stay 100% unchanged!
    const buildB = buildProject(mkFiles('Release v2'), 'interaction');
    assert.notEqual(
      buildA1.manifest.frame.hbcFnv,
      buildB.manifest.frame.hbcFnv,
      'hbcFnv must change when any chunk changes',
    );
    assert.notEqual(buildA1.manifest.files['app.hbc'], buildB.manifest.files['app.hbc']);
    const findChunk = (m: any, re: RegExp) => m.chunks.find((c: string) => re.test(c));
    const featA = findChunk(buildA1.manifest, /^chunks\/feature-[0-9a-f]{8}\.hbc$/);
    const featB = findChunk(buildB.manifest, /^chunks\/feature-[0-9a-f]{8}\.hbc$/);
    const mainA = findChunk(buildA1.manifest, /^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
    const mainB = findChunk(buildB.manifest, /^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
    const otherA = findChunk(buildA1.manifest, /^chunks\/other-[0-9a-f]{8}\.hbc$/);
    const otherB = findChunk(buildB.manifest, /^chunks\/other-[0-9a-f]{8}\.hbc$/);
    const qrlsA = buildA1.manifest.chunks.filter((c: string) => /^chunks\/qrl-/.test(c));
    const qrlsB = buildB.manifest.chunks.filter((c: string) => /^chunks\/qrl-/.test(c));
    assert.notEqual(featA, featB, 'edited feature.js must produce a new content-hashed chunk');
    assert.equal(mainA, mainB, 'app-main chunk must NOT cascade-invalidate when only a lazy chunk changes');
    assert.equal(buildA1.manifest.files[mainA], buildB.manifest.files[mainB]);
    assert.equal(otherA, otherB, 'unrelated lazy chunk must stay identical');
    assert.equal(buildA1.manifest.files[otherA], buildB.manifest.files[otherB]);
    assert.deepEqual(qrlsA, qrlsB, 'QRL handler chunks must NOT cascade-invalidate when only a lazy chunk changes');
    for (const q of qrlsA) assert.equal(buildA1.manifest.files[q], buildB.manifest.files[q]);

    // 3. Surgical screen diff: editing ONLY inc() changes ONLY the screen's QRL chunk + app-main, leaving feature/other chunks identical.
    const buildC = buildProject(mkFiles('Release v1', 2), 'interaction');
    const qrlsC = buildC.manifest.chunks.filter((c: string) => /^chunks\/qrl-/.test(c));
    assert.equal(qrlsA.length, 1, 'single-screen app emits exactly 1 consolidated qrl-screen chunk');
    assert.equal(qrlsC.length, 1);
    assert.notEqual(qrlsA[0], qrlsC[0], 'edited screen QRL chunk should get a new content hash');
    assert.equal(findChunk(buildC.manifest, /^chunks\/feature-/), featA);
    assert.equal(findChunk(buildC.manifest, /^chunks\/other-/), otherA);

    // 4. copyBundleFiles stages .hbc-only OTA / XCFramework bundle (no app.js or chunks/*.js) and passes bundleFilesCheck.
    const otaDir = mkdtempSync(join(tmpdir(), 'bake-ota-stage-'));
    onTestFinished(() => rmSync(otaDir, { recursive: true, force: true }));
    copyBundleFiles(buildA1.distDir, otaDir);
    assert.equal(existsSync(join(otaDir, 'app.js')), false);
    assert.equal(
      readdirSync(join(otaDir, 'chunks')).every((f) => f.endsWith('.hbc')),
      true,
      'staged OTA/XCFramework chunks/ should ship only .hbc',
    );
    assert.deepEqual(bundleFilesCheck(otaDir, buildA1.manifest), []);

    // 5. Mixing Build B's frame.baked into Build A's staged OTA dir fails closed on both SHA-256 and hbcIdentity.
    const mixedDir = mkdtempSync(join(tmpdir(), 'bake-ota-mixed-'));
    onTestFinished(() => rmSync(mixedDir, { recursive: true, force: true }));
    copyBundleFiles(buildA1.distDir, mixedDir);
    writeFileSync(join(mixedDir, 'frame.baked'), readFileSync(join(buildB.distDir, 'frame.baked')));
    const mixedReasons = bundleFilesCheck(mixedDir, buildA1.manifest);
    assert.ok(
      mixedReasons.some((r) => r.includes('baked from another app.hbc')),
      `got ${JSON.stringify(mixedReasons)}`,
    );

    // 6. Missing chunk fails closed in bundleFilesCheck.
    const missingChunkDir = mkdtempSync(join(tmpdir(), 'bake-ota-missing-chunk-'));
    onTestFinished(() => rmSync(missingChunkDir, { recursive: true, force: true }));
    copyBundleFiles(buildA1.distDir, missingChunkDir);
    rmSync(join(missingChunkDir, featA));
    const missingReasons = bundleFilesCheck(missingChunkDir, buildA1.manifest);
    assert.ok(
      missingReasons.some((r) => r.startsWith(`${featA}:`)),
      `got ${JSON.stringify(missingReasons)}`,
    );

    // 7. Compat gate: passes on current runtime, rejected fail-closed on older runtime lacking lazy-chunks / resumable-qrl.
    assert.ok(buildA1.manifest.requires.globals.includes('lazy-chunks'));
    assert.ok(buildA1.manifest.requires.globals.includes('resumable-qrl'));
    assert.deepEqual(check(buildA1.manifest, RUNTIME_PROVIDES), { ok: true, reasons: [] });
    const oldRuntime = {
      ...RUNTIME_PROVIDES,
      globals: RUNTIME_PROVIDES.globals.filter((g: string) => g !== 'lazy-chunks' && g !== 'resumable-qrl'),
    };
    const oldCheck = check(buildA1.manifest, oldRuntime);
    assert.equal(oldCheck.ok, false);
    assert.ok(oldCheck.reasons.some((r) => r.includes('lazy-chunks')));
    assert.ok(oldCheck.reasons.some((r) => r.includes('resumable-qrl')));
  },
);

test(
  'a default baked build wakes right after the baked frame, so a mount effect runs with no tap (Octane and React)',
  { timeout: 60_000 },
  () => {
    const app = {
      octane: {
        'src/App.tsrx': `import { useEffect, useState } from 'octane';
export function App() @{
  const [label, setLabel] = useState('Baked Only');
  useEffect(() => { setLabel('Effect Ran'); }, []);
  <text>{label}</text>
}
`,
        deps: { '@bake-native/octane': 'workspace:*', octane: '*' },
      },
      react: {
        'src/App.tsx': `import { useEffect, useState } from 'react';
export function App() {
  const [label, setLabel] = useState('Baked Only');
  useEffect(() => { setLabel('Effect Ran'); }, []);
  return <bake-text>{label}</bake-text>;
}
`,
        deps: { '@bake-native/react': 'workspace:*', react: '*' },
      },
    };
    const files = (kind: 'octane' | 'react'): Record<string, string> => {
      const { deps, ...src } = app[kind];
      return {
        'package.json': JSON.stringify({ name: `resumable-default-${kind}`, type: 'module', dependencies: deps }),
        ...src,
      };
    };
    // Without input, the screen a resumable:false build settles on (its effects have run).
    const settled = (distDir: string) => {
      const run = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--advance-ms', '16'], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout.trim());
    };
    for (const kind of ['octane', 'react'] as const) {
      const eager = existsSync(headlessBin) ? settled(buildProject(files(kind), false).distDir).postIdleTexts : null;
      // A screen with nothing to press would never wake on input, so 'interaction' fails the build.
      assert.throws(
        () => buildProject(files(kind), 'interaction'),
        /resumable: 'interaction' needs an interactive element on every baked screen, but the first screen for mac has no element with a press/,
        kind,
      );
      // No `resumable` in bake.config.ts and `resumable: true` are the same.
      for (const resumable of [undefined, true] as const) {
        const { distDir, manifest } = buildProject(files(kind), resumable);
        const what = `${kind} resumable: ${resumable ?? '(default)'}`;
        assert.equal(manifest.resumable, resumable ?? true, what);
        assert.ok(statSync(join(distDir, 'app.hbc')).size < 4096, `${what}: the boot shell stays small`);
        if (!eager) continue;
        const out = settled(distDir);
        assert.equal(out.bakedLoaded, true, what);
        assert.equal(out.chunksLoadedOnBoot, 0, `${what}: the baked frame is shown before the runtime is evaluated`);
        assert.equal(out.viewsCreatedOnIdleAdopt, 0, `${what}: waking adopts the baked views`);
        assert.ok(out.chunksLoadedAfterIdle >= 1, `${what}: wakes after the baked frame`);
        assert.deepEqual(out.postIdleTexts, eager, `${what}: settles like resumable: false`);
      }
    }
  },
);

test(
  'React resumable wake after the baked frame: runs useEffect without input, cancels the wake on a faster tap, and loads React.lazy chunks on demand',
  { timeout: 60_000 },
  () => {
    const { distDir, manifest } = buildProject({
      'package.json': JSON.stringify({
        name: 'react-resumable-idle-lazy',
        type: 'module',
        dependencies: { '@bake-native/react': 'workspace:*', react: '*' },
      }),
      'src/App.tsx': `import { Suspense, lazy, useEffect, useState } from 'react';
const LazyPanel = lazy(() => import('./LazyPanel'));

export function App() {
  const [hydrated, setHydrated] = useState('Baked Only');
  const [count, setCount] = useState(0);
  const [showPanel, setShowPanel] = useState(false);
  useEffect(() => {
    setHydrated('Effect Hydrated');
  }, []);
  return (
    <bake-container>
      <bake-text>{hydrated}</bake-text>
      <bake-text>{'Count: ' + count}</bake-text>
      <bake-container onClick={() => setCount((c) => c + 1)}>Increment</bake-container>
      <bake-container onClick={() => setShowPanel(true)}>Open Panel</bake-container>
      {showPanel ? (
        <Suspense fallback={<bake-text>Loading Panel...</bake-text>}>
          <LazyPanel />
        </Suspense>
      ) : null}
    </bake-container>
  );
}
`,
      'src/LazyPanel.tsx': `export default function LazyPanel() {
  return <bake-text>Lazy Panel Mounted</bake-text>;
}
`,
    });

    assert.equal(manifest.resumable, true);
    const appMain = manifest.chunks.find((c: string) => /^chunks\/app-main-[0-9a-f]{8}\.hbc$/.test(c));
    const lazyPanel = manifest.chunks.find((c: string) => /^chunks\/LazyPanel-[0-9a-f]{8}\.hbc$/.test(c));
    assert.ok(appMain, `expected app-main chunk in ${JSON.stringify(manifest.chunks)}`);
    assert.ok(lazyPanel, `expected LazyPanel chunk in ${JSON.stringify(manifest.chunks)}`);
    assert.ok(statSync(join(distDir, 'app.hbc')).size < 4096, 'React resumable boot shell must stay < 4 KiB');

    if (existsSync(headlessBin)) {
      // 1. Fast tap BEFORE idle timer fires: wakes app-main synchronously, cancels idle timer (0 pending timers), handles tap + effect.
      const fastTap = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Increment'], {
        encoding: 'utf8',
      });
      assert.equal(fastTap.status, 0, fastTap.stderr);
      const fastOut = JSON.parse(fastTap.stdout.trim());
      assert.equal(fastOut.bakedLoaded, true);
      assert.equal(fastOut.chunksLoadedOnBoot, 0, 'boot must stay asleep until tap or idle');
      assert.ok(fastOut.chunksLoaded.includes(appMain), 'fast tap must wake app-main');
      assert.equal(fastOut.chunksLoaded.includes(lazyPanel), false, 'fast tap must NOT load LazyPanel');
      assert.equal(fastOut.pendingTimersAfterTap, 0, 'fast tap must clearTimeout the pending idle timer');
      assert.equal(fastOut.tapHandled, true);
      assert.ok(fastOut.postTapTexts.includes('Count: 1'), `got ${JSON.stringify(fastOut.postTapTexts)}`);
      assert.ok(fastOut.postTapTexts.includes('Effect Hydrated'), `got ${JSON.stringify(fastOut.postTapTexts)}`);

      // 2. Idle pre-wake (--advance-ms 100): wakes app-main between frames with 0-view adopt, runs useEffect automatically,
      //    and subsequent tap runs warm without reloading app-main!
      const idleTap = spawnSync(
        headlessBin,
        ['--bundle', join(distDir, 'app.hbc'), '--advance-ms', '100', '--tap-text', 'Increment'],
        { encoding: 'utf8' },
      );
      assert.equal(idleTap.status, 0, idleTap.stderr);
      const idleOut = JSON.parse(idleTap.stdout.trim());
      assert.equal(idleOut.bakedLoaded, true);
      assert.equal(idleOut.chunksLoadedOnBoot, 0);
      assert.ok(idleOut.chunksLoadedAfterIdle >= 1, 'idle timer should wake app-main');
      assert.ok(idleOut.chunksLoaded.includes(appMain), 'idle timer should load app-main');
      assert.equal(idleOut.chunksLoaded.includes(lazyPanel), false, 'idle wake must NOT load LazyPanel');
      assert.equal(idleOut.viewsCreatedOnIdleAdopt, 0, 'idle adopt must reuse baked views with 0 new views');
      assert.ok(
        idleOut.postIdleTexts.includes('Effect Hydrated'),
        `useEffect should run automatically on idle pre-wake, got ${JSON.stringify(idleOut.postIdleTexts)}`,
      );
      assert.equal(idleOut.chunksLoadedAfterTap, idleOut.chunksLoadedAfterIdle, 'warm tap must not reload any chunk');
      assert.ok(idleOut.postTapTexts.includes('Count: 1'), `got ${JSON.stringify(idleOut.postTapTexts)}`);

      // 3. Tapping "Open Panel" after idle loads LazyPanel chunk on demand via React.lazy + Suspense!
      const lazyTap = spawnSync(
        headlessBin,
        [
          '--bundle',
          join(distDir, 'app.hbc'),
          '--advance-ms',
          '100',
          '--tap-text',
          'Open Panel',
          '--post-tap-advance-ms',
          '500',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(lazyTap.status, 0, lazyTap.stderr);
      const lazyOut = JSON.parse(lazyTap.stdout.trim());
      assert.equal(
        lazyOut.chunksLoadedAfterTap,
        lazyOut.chunksLoadedAfterIdle + 1,
        'Open Panel should load exactly 1 lazy chunk',
      );
      assert.ok(lazyOut.chunksLoaded.includes(appMain));
      assert.ok(lazyOut.chunksLoaded.includes(lazyPanel), 'Open Panel must load LazyPanel chunk');
      assert.ok(
        lazyOut.postTapTexts.includes('Lazy Panel Mounted'),
        `React.lazy + Suspense should mount LazyPanel, got ${JSON.stringify(lazyOut.postTapTexts)}`,
      );
    }
  },
);

test(
  'createRouter auto-splits static route imports into synchronous lazy .hbc chunks + immutable vendor chunk',
  { timeout: 60_000 },
  () => {
    const mkApp = (checkoutLabel: string) => ({
      'package.json': JSON.stringify({
        name: 'multi-screen-lazy-routes',
        type: 'module',
        dependencies: { '@bake-native/react': 'workspace:*', react: '*', '@bake-native/react-router': '*', '@bake-native/screens': '*' },
      }),
      'src/App.tsx': `import { group, createRouter, route, RouterProvider } from '@bake-native/react-router';
import HomeScreen from './screens/Home';
import OrdersScreen from './screens/Orders';
import { CheckoutScreen } from './screens/Checkout';

const appRouter = createRouter([
  group('public', [
    route('/home', { component: HomeScreen, default: true }),
    route('/orders', { component: OrdersScreen }),
  ], { default: true }),
  group('auth', [
    route('/checkout', { component: CheckoutScreen, default: true }),
  ]),
]);
export default function App() { return <RouterProvider router={appRouter} />; }
`,
      'src/screens/Home.tsx': `import { Pressable, Text, View, setScreenGroup } from '@bake-native/react';
export default function HomeScreen() {
  return (
    <View>
      <Text>Home Screen Ready</Text>
      <Pressable onPress={() => setScreenGroup('auth')}>
        <Text>Go Checkout</Text>
      </Pressable>
    </View>
  );
}
`,
      'src/screens/Orders.tsx': `import { Text, View } from '@bake-native/react';
const HUGE_ORDERS = Array.from({ length: 500 }, (_, i) => 'Order #' + i);
export default function OrdersScreen() {
  return (
    <View>
      <Text>{'Orders Count: ' + HUGE_ORDERS.length}</Text>
    </View>
  );
}
`,
      'src/screens/Checkout.tsx': `import { Text, View } from '@bake-native/react';
export function CheckoutScreen() {
  return (
    <View>
      <Text>${checkoutLabel}</Text>
    </View>
  );
}
`,
    });

    const build1 = buildProject(mkApp('Checkout v1'));
    const build2 = buildProject(mkApp('Checkout v2'));

    // 1. All 3 screens baked into frames/*.baked AND split into individual content-hashed chunks + vendor!
    assert.equal(build1.manifest.screens['/home']?.file, 'frames/home.baked');
    assert.equal(build1.manifest.screens['/orders']?.file, 'frames/orders.baked');
    assert.equal(build1.manifest.screens['/checkout']?.file, 'frames/checkout.baked');
    const findChunk = (m: any, re: RegExp) => m.chunks.find((c: string) => re.test(c));
    const vendor1 = findChunk(build1.manifest, /^chunks\/vendor-[0-9a-f]{8}\.hbc$/);
    const vendor2 = findChunk(build2.manifest, /^chunks\/vendor-[0-9a-f]{8}\.hbc$/);
    const main1 = findChunk(build1.manifest, /^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
    const main2 = findChunk(build2.manifest, /^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
    const home1 = findChunk(build1.manifest, /^chunks\/Home-[0-9a-f]{8}\.hbc$/);
    const home2 = findChunk(build2.manifest, /^chunks\/Home-[0-9a-f]{8}\.hbc$/);
    const orders1 = findChunk(build1.manifest, /^chunks\/Orders-[0-9a-f]{8}\.hbc$/);
    const orders2 = findChunk(build2.manifest, /^chunks\/Orders-[0-9a-f]{8}\.hbc$/);
    const checkout1 = findChunk(build1.manifest, /^chunks\/Checkout-[0-9a-f]{8}\.hbc$/);
    const checkout2 = findChunk(build2.manifest, /^chunks\/Checkout-[0-9a-f]{8}\.hbc$/);
    assert.ok(vendor1, `expected vendor chunk in ${JSON.stringify(build1.manifest.chunks)}`);
    assert.ok(main1, `expected app-main chunk in ${JSON.stringify(build1.manifest.chunks)}`);
    assert.ok(home1, `expected Home chunk in ${JSON.stringify(build1.manifest.chunks)}`);
    assert.ok(orders1, `expected Orders chunk in ${JSON.stringify(build1.manifest.chunks)}`);
    assert.ok(checkout1, `expected Checkout chunk in ${JSON.stringify(build1.manifest.chunks)}`);

    // 2. Zero-Cascade OTA: editing ONLY Checkout.tsx changes ONLY Checkout chunk + app.hbc!
    //    vendor (~450 KiB), app-main, Home, and Orders are 100% byte-identical!
    assert.notEqual(checkout1, checkout2, 'edited Checkout screen must get a new content hash');
    assert.equal(vendor1, vendor2, 'vendor chunk must stay 100% identical across screen edits');
    assert.equal(build1.manifest.files[vendor1], build2.manifest.files[vendor2]);
    assert.equal(main1, main2, 'app-main router shell must stay 100% identical across screen edits');
    assert.equal(build1.manifest.files[main1], build2.manifest.files[main2]);
    assert.equal(home1, home2, 'unmodified Home screen chunk must stay 100% identical');
    assert.equal(orders1, orders2, 'unmodified Orders screen chunk must stay 100% identical');

    if (existsSync(headlessBin)) {
      // 3. Boot + Idle wake on /home: loads ONLY app-main + vendor + Home (NEVER Orders or Checkout!).
      const homeIdle = spawnSync(headlessBin, ['--bundle', join(build1.distDir, 'app.hbc'), '--advance-ms', '100'], {
        encoding: 'utf8',
      });
      assert.equal(homeIdle.status, 0, homeIdle.stderr);
      const homeOut = JSON.parse(homeIdle.stdout.trim());
      assert.equal(homeOut.bakedLoaded, true);
      assert.equal(homeOut.chunksLoadedOnBoot, 0);
      assert.equal(homeOut.viewsCreatedOnIdleAdopt, 0);
      assert.ok(homeOut.chunksLoaded.includes(main1));
      assert.ok(homeOut.chunksLoaded.includes(vendor1));
      assert.ok(homeOut.chunksLoaded.includes(home1));
      assert.equal(homeOut.chunksLoaded.includes(orders1), false, 'unvisited Orders screen must NOT be loaded');
      assert.equal(homeOut.chunksLoaded.includes(checkout1), false, 'unvisited Checkout screen must NOT be loaded');

      // 4. Tapping "Go Checkout" calls setScreenGroup('auth') -> synchronously loads Checkout chunk with 0 ms Suspense flash!
      const navRun = spawnSync(
        headlessBin,
        ['--bundle', join(build1.distDir, 'app.hbc'), '--advance-ms', '100', '--tap-text', 'Go Checkout'],
        { encoding: 'utf8' },
      );
      assert.equal(navRun.status, 0, navRun.stderr);
      const navOut = JSON.parse(navRun.stdout.trim());
      assert.equal(navOut.tapHandled, true);
      assert.ok(navOut.chunksLoaded.includes(checkout1), 'switching to auth group must load Checkout chunk');
      assert.equal(navOut.chunksLoaded.includes(orders1), false, 'Orders screen must still never be loaded');
      assert.ok(navOut.postTapTexts.includes('Checkout v1'), `got ${JSON.stringify(navOut.postTapTexts)}`);
    }
  },
);

test(
  'Per-Screen Octane QRL: multi-screen createRouter handles taps with 0-hydration (vendor, app-main, and screen chunks never loaded) and escalates on navigation',
  { timeout: 60_000 },
  () => {
    const { distDir, manifest } = buildProject(
      {
        'package.json': JSON.stringify({
          name: 'octane-multiscreen-qrl',
          type: 'module',
          dependencies: { '@bake-native/octane': 'workspace:*', octane: '*', '@bake-native/octane-router': '*', '@bake-native/screens': '*' },
        }),
        'src/App.tsrx': `import { group, createRouter, route, RouterProvider } from '@bake-native/octane-router';
import { HomeScreen } from './screens/Home.tsrx';
import { OrdersScreen } from './screens/Orders.tsrx';
import { CheckoutScreen } from './screens/Checkout.tsrx';

const appRouter = createRouter([
  group('public', [
    route('/home', { component: HomeScreen, default: true }),
    route('/orders', { component: OrdersScreen }),
  ], { default: true }),
  group('auth', [
    route('/checkout', { component: CheckoutScreen, default: true }),
  ]),
]);
export function App() @{ <RouterProvider router={appRouter} /> }
`,
        'src/screens/Home.tsrx': `import { useState } from 'octane';
import { setScreenGroup } from '@bake-native/octane';
export function HomeScreen() @{
  const [count, setCount] = useState(0);
  <view>
    <text>Home QRL Screen</text>
    <text>{'Count: ' + count}</text>
    <view onClick={() => setCount(count + 1)}>Increment</view>
    <view onClick={() => setScreenGroup('auth')}>Go Checkout</view>
  </view>
}
`,
        'src/screens/Orders.tsrx': `import { useState } from 'octane';
const items = ['Tea', 'Coffee'];
export function OrdersScreen() @{
  const [orders, setOrders] = useState(10);
  <view>
    <text>Basket</text>
    @for (const item of items; key item) {
      <view><text>{item}</text></view>
    }
    <text>{'Orders: ' + orders}</text>
    <view onClick={() => setOrders(orders + 1)}>Bump Orders</view>
  </view>
}
`,
        'src/screens/Checkout.tsrx': `import { setScreenGroup } from '@bake-native/octane';
export function CheckoutScreen() @{
  <view>
    <text>Checkout Ready</text>
    <view onClick={() => setScreenGroup('public')}>Back</view>
  </view>
}
`,
      },
      'interaction',
    );

    assert.equal(manifest.resumable, 'interaction');
    assert.ok(manifest.resumableQrl >= 2, `expected per-screen QRL handlers, got ${manifest.resumableQrl}`);
    const findChunk = (re: RegExp) => manifest.chunks.find((c: string) => re.test(c));
    const vendor = findChunk(/^chunks\/vendor-[0-9a-f]{8}\.hbc$/);
    const appMain = findChunk(/^chunks\/app-main-[0-9a-f]{8}\.hbc$/);
    const homeScreen = findChunk(/^chunks\/Home-[0-9a-f]{8}\.hbc$/);
    const ordersScreen = findChunk(/^chunks\/Orders-[0-9a-f]{8}\.hbc$/);
    const checkoutScreen = findChunk(/^chunks\/Checkout-[0-9a-f]{8}\.hbc$/);
    const qrlHomeScreen = findChunk(/^chunks\/qrl-screen-home-[0-9a-f]{8}\.hbc$/);
    const qrlOrdersScreen = findChunk(/^chunks\/qrl-screen-orders-[0-9a-f]{8}\.hbc$/);
    assert.ok(vendor && appMain && homeScreen && ordersScreen && checkoutScreen);
    assert.ok(qrlHomeScreen, `expected qrl-screen-home in ${JSON.stringify(manifest.chunks)}`);
    assert.ok(qrlOrdersScreen, `expected qrl-screen-orders in ${JSON.stringify(manifest.chunks)}`);

    const allQrlChunks = manifest.chunks.filter((c: string) => /^chunks\/qrl-/.test(c));
    assert.equal(
      allQrlChunks.length,
      2,
      `expected exactly 1 consolidated qrl-screen chunk per QRL-eligible screen (O(screens), not O(handlers)), got ${JSON.stringify(allQrlChunks)}`,
    );

    if (existsSync(headlessBin)) {
      // 1. Tap "Increment" on /home -> loads ONLY qrl-screen-home (1 single evalChunk! NEVER vendor, app-main, or Home!).
      const homeTap = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Increment'], {
        encoding: 'utf8',
      });
      assert.equal(homeTap.status, 0, homeTap.stderr);
      const homeOut = JSON.parse(homeTap.stdout.trim());
      assert.equal(homeOut.bakedLoaded, true);
      assert.equal(homeOut.viewsCreatedOnAdopt, 0);
      assert.equal(homeOut.chunksLoadedOnBoot, 0);
      assert.deepEqual(homeOut.chunksLoaded, [qrlHomeScreen]);
      assert.ok(homeOut.postTapTexts.includes('Count: 1'), `got ${JSON.stringify(homeOut.postTapTexts)}`);

      // 2. Launch /orders directly and tap "Bump Orders" -> loads ONLY qrl-screen-orders (1 single evalChunk)!
      const ordersTap = spawnSync(
        headlessBin,
        ['--bundle', join(distDir, 'app.hbc'), '--screen', '/orders', '--tap-text', 'Bump Orders'],
        { encoding: 'utf8' },
      );
      assert.equal(ordersTap.status, 0, ordersTap.stderr);
      const ordersOut = JSON.parse(ordersTap.stdout.trim());
      assert.equal(ordersOut.bakedLoaded, true);
      assert.deepEqual(ordersOut.chunksLoaded, [qrlOrdersScreen]);
      assert.deepEqual(ordersOut.postTapTexts, ['Basket', 'Tea', 'Coffee', 'Orders: 11', 'Bump Orders']);

      // 3. Tap "Go Checkout" on /home -> unhandled setScreenGroup escalates cleanly to wake() and navigates!
      const navTap = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Go Checkout'], {
        encoding: 'utf8',
      });
      assert.equal(navTap.status, 0, navTap.stderr);
      const navOut = JSON.parse(navTap.stdout.trim());
      assert.equal(navOut.tapHandled, true);
      assert.ok(navOut.chunksLoaded.includes(checkoutScreen), 'navigation escalation should load Checkout');
      assert.equal(navOut.chunksLoaded.includes(ordersScreen), false, 'unvisited Orders must still never load');
      assert.ok(navOut.postTapTexts.includes('Checkout Ready'), `got ${JSON.stringify(navOut.postTapTexts)}`);
    }
  },
);

test.each(['react', 'octane'])(
  'createRouter on %s tracks focus and selected params across deep links and lazy visits',
  { timeout: 60_000 },
  (renderer) => {
    const react = renderer === 'react';
    const [ext, box] = react ? ['tsx', 'bake-container'] : ['tsrx', 'view'];
    const component = (name: string, props: string, body: string, setup = '') =>
      `export function ${name}(${props}) ${react ? '{ ' + setup + ' return ' + body + '; }' : '@{ ' + setup + ' ' + body + ' }'}`;
    const binding = `@bake-native/${renderer}-router`;
    const { manifest, distDir } = buildProject({
      'package.json': JSON.stringify({
        name: 'memory-router',
        type: 'module',
        dependencies: {
          ['@bake-native/' + renderer]: '*',
          ['@bake-native/' + renderer + '-router']: '*',
          '@bake-native/screens': '*',
          [renderer]: '*',
        },
      }),
      'native/bake-native-screen/BakeNativeScreen.native.ts': readFileSync(
        join(repo, 'packages/screens/src/BakeNativeScreen.native.ts'),
        'utf8',
      ),
      ['src/App.' + ext]: `import { createRouter, route, RouterProvider, useRouter, useRouterState } from '${binding}';
import { Photo } from './Photo';
${component(
  'OpenPhoto', '',
  `<${box} onClick={() => router.replace('/photo/$id', { params: { id: '7' } })}>{state.current.path === '/' && state.index === 0 ? 'Open photo' : 'Wrong root'}</${box}>`,
  'const router = useRouter(); const state = useRouterState();',
)}
${component('Home', '', '<OpenPhoto />')}
const appRouter = createRouter([route('/', { component: Home }), route('/photo/$id', { component: Photo })]);
${component('App', '', '<RouterProvider router={appRouter} />')}
`,
      ['src/Photo.' + ext]: `import { useIsFocused, useRouter, useRouterState } from '${binding}';
${component(
  'Photo', '',
  `<${box} onClick={() => router.reset('/')}>{focused ? 'Photo ' + id : 'Paused'}</${box}>`,
  'const router = useRouter(); const focused = useIsFocused(); const id = useRouterState(s => s.current.params.id);',
)}
`,
    }, false);
    const photo = manifest.chunks?.find((path: string) => path.startsWith('chunks/Photo-'));
    assert.ok(photo, 'Photo must be a separate native chunk');
    if (!existsSync(headlessBin)) return;
    const run = (...args: string[]) => {
      const p = spawnSync(headlessBin, ['--bundle', join(distDir, 'app.hbc'), ...args], { encoding: 'utf8' });
      assert.equal(p.status, 0, p.stderr);
      return JSON.parse(p.stdout);
    };
    const launch = run('--screen', '/photo/42');
    assert.equal(launch.bakedLoaded, true);
    assert.equal(launch.viewsCreatedOnAdopt, 0);
    assert.ok(launch.frame0Texts.includes('Photo 42'));
    // Replacing the root loads a new route without requiring a native navigation controller in bake_headless.
    const reset = run('--screen', '/photo/42', '--tap-text', 'Photo 42');
    assert.equal(reset.tapHandled, true);
    assert.ok(reset.postTapTexts.includes('Open photo'));
    const replacement = run('--tap-text', 'Open photo');
    assert.equal(replacement.viewsCreatedOnAdopt, 0);
    assert.equal(replacement.tapHandled, true);
    assert.equal(replacement.chunksLoadedAfterTap, replacement.chunksLoadedOnBoot + 1);
    assert.ok(replacement.chunksLoaded.includes(photo));
    assert.ok(replacement.postTapTexts.includes('Photo 7'));
  },
);

test.each([
  ['as the last option', "lazy: () => import('./About')", 'export default function About()', true],
  [
    'that picks a named export',
    "bake: false, lazy: () => import('./About').then((m) => ({ default: m.About }))",
    'export function About()',
    false,
  ],
])('a route with `lazy` %s builds and opens', { timeout: 60_000 }, (_, options, about, baked) => {
  const { manifest, distDir } = buildProject({
    'package.json': JSON.stringify({
      name: 'lazy-route',
      type: 'module',
      dependencies: { '@bake-native/react': '*', '@bake-native/react-router': '*', '@bake-native/screens': '*', react: '*' },
    }),
    'src/App.tsx': `import { createRouter, route, RouterProvider, useRouter } from '@bake-native/react-router';
function Home() {
  const router = useRouter();
  return <view onClick={() => router.replace('/about')}><text>Open about</text></view>;
}
const router = createRouter([route('/', { component: Home }), route('/about', { ${options} })]);
export default function App() { return <RouterProvider router={router} />; }
`,
    'src/About.tsx': `${about} { return <text>About ready</text>; }
`,
  }, false);
  const chunk = manifest.chunks?.find((path: string) => path.startsWith('chunks/About-'));
  assert.ok(chunk, 'About must be a separate native chunk');
  assert.equal(Boolean(manifest.screens?.['/about']?.file), baked);
  if (!existsSync(headlessBin)) return;
  // The texts after the tap, once the timers of up to `ms` have run.
  const open = (ms: number) => {
    const args = ['--bundle', join(distDir, 'app.hbc'), '--tap-text', 'Open about', '--post-tap-advance-ms', String(ms)];
    const p = spawnSync(headlessBin, args, { encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    const opened = JSON.parse(p.stdout);
    assert.equal(opened.tapHandled, true);
    assert.ok(opened.chunksLoaded.includes(chunk));
    return opened.postTapTexts;
  };
  // A loader that stays a promise shows the Suspense fallback first. React then holds the next commit back until
  // 300 ms after the fallback, so the text is not there at once. A chunk that is loaded directly shows at once.
  assert.deepEqual({ at0: open(0).includes('About ready'), at500: open(500).includes('About ready') }, { at0: baked, at500: true });
});
