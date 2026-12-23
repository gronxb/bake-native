// pnpm exec vitest run packages/cli/test/octane-hook-reload.test.ts
//
// The app of `octane-plain-hooks.test.ts` through the build and the hot reload of `bake dev`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'vitest';
import { preflight } from '../src/build.ts';
import type { NativeDevState } from '../src/build-hmr.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { sha256 } from '../src/native-chunks.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';
import { createTempProject, mountVm } from './dev-bundle.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const counter = (own: boolean, step: number, extra = '') => `import { useState } from 'octane';
${own ? "import { useWindowDimensions } from '@bake-native/octane';" : ''}
${extra}
export function useCounter(start: number): [number, () => void] {
  ${own ? 'useWindowDimensions();' : ''}
  const [n, set] = useState(start);
  return [n, () => set((v) => v + ${step})];
}
`;
const APP = `import { useCounter } from './counter';
export function App() @{
  const [n, increment] = useCounter(1);
  <view onClick={increment}>{'count ' + n}</view>
}
`;

test.for([
  ['Octane', 'ios'],
  ['Octane', 'android'],
  ['Octane', 'mac'],
  ['Octane', 'windows'],
  ['Octane and @bake-native/octane', 'ios'],
])(
  'a hook in a plain module, with hooks from %s, runs and reloads on %s',
  { timeout: 120_000 },
  async ([from, target]) => {
    const own = from !== 'Octane';
    const { root, write } = createTempProject({ 'src/App.tsrx': APP, 'src/counter.ts': counter(own, 1) });
    const options = {
      command: 'dev',
      root,
      targets: [target],
      hermesc: null,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '393x852',
      json: true,
      locales: [],
      styles: [],
      out: join(root, '.bake/dev'),
    };
    const pre = await preflight(options);
    const round = { ...options, ...pre.opts, hmr: {} };
    const full = await buildNativeSources(round, pre.gen, target, pre.tools);
    const { capabilities, direct, images, loadedModules } = full.bundle;
    let state: NativeDevState = {
      target,
      modules: new Map(full.dev!.modules.map((m) => [m.id, m.hash])),
      css: full.css,
      base: sha256('base'),
      dir: join(root, '.bake/dev', target),
      capabilities,
      incremental: createNativeHmrGraph({
        opts: round,
        target,
        dev: full.dev!,
        stylesSources: full.stylesSources,
        capabilities,
        direct,
        nativeModuleNames: full.support.linked,
        viewTags: full.viewTags,
        hasIntl: false,
        hasWorkers: false,
        assetEntries: images.assets,
        loadedModules,
      }),
    };
    const app = mountVm(full.js, full.css);
    const tap = async () => {
      app.press();
      await sleep(20);
      return app.text();
    };
    await sleep(20);
    assert.equal(app.text(), 'count 1');
    assert.equal(await tap(), 'count 2');

    // The second edit imports a name the first bundle has no use for.
    for (const [step, extra, want] of [
      [10, '', 'count 12'],
      [100, "import { createContext } from 'octane';\nexport const Box = createContext(0);", 'count 112'],
    ] as const) {
      write('src/counter.ts', counter(own, step, extra));
      let reason = '';
      const patch = await tryIncrementalNativeHmr(
        { ...round, changedFiles: ['src/counter.ts'], onIncrementalFallback: (r: string) => (reason = r) },
        target,
        pre.tools,
        state,
      );
      assert.equal(patch?.kind, 'patch', `a hot patch, not a full build (${reason})`);
      if (patch?.kind !== 'patch') return;
      assert.equal(app.patch(patch.hbc.toString('utf8')), 1);
      state = patch.state;
      await sleep(20);
      assert.equal(await tap(), want);
    }
  },
);
