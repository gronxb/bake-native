// pnpm exec vitest run packages/cli/test/octane-plain-hooks.test.ts
//
// A hook in a plain `.ts` or `.js` module runs on the renderer's runtime, as one in `.tsrx` does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';
import { onTestFinished, test } from 'vitest';
import { nativeDefines, rendererModule } from '../src/build-bundle.ts';
import { loadBuildTools } from '../src/build-tools.ts';
import { octaneClientFile, useNativeRuntime } from '../src/octane-runtime.ts';
import { NATIVE_RENDERER } from '../src/toolchain.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const NAMES = new Set(['useState', 'useEffect', 'hookSlots']);
const CASES: [string, string, string | null][] = [
  [
    'hooks',
    "import { useState, hookSlots as h } from 'octane';",
    'import { useState, hookSlots as h } from "bake:renderer";',
  ],
  [
    'a name only the DOM runtime has',
    "import { useState as s, isChildrenBlock as b } from 'octane';",
    'import { useState as s } from "bake:renderer";import { isChildrenBlock as b } from "octane";',
  ],
  [
    'an import over several lines, which keeps its lines',
    "import {\n  useState,\n  isChildrenBlock,\n} from 'octane';\nlast();",
    'import { useState } from "bake:renderer";import { isChildrenBlock } from "octane";\n\n\n\nlast();',
  ],
  ['a re-export', "export { useState as state } from 'octane';", 'export { useState as state } from "bake:renderer";'],
  ['a namespace', "import * as O from 'octane';", 'import * as O from "bake:renderer";'],
  ['a namespace export', "export * as O from 'octane';", 'export * as O from "bake:renderer";'],
  [
    'an export of everything',
    "export * from 'octane';",
    'export * from \'octane\';;export { useState, useEffect, hookSlots } from "bake:renderer";',
  ],
  ['no name of the native runtime', "import { isChildrenBlock } from 'octane';", null],
  ['another module', "import { useState } from 'octane/signals'; const text = \"from 'octane'\";", null],
];
test.for(CASES)('points a plain module at the native runtime: %s', ([, source, want]) => {
  assert.equal(useNativeRuntime(source, parseAst(source), NAMES), want);
});

test("Octane's own imports: a native app is no server, so it takes the file that browsers take", () => {
  const signals = join(realpathSync(resolve(repo, 'packages/octane/node_modules/octane')), 'dist/signals');
  const file = (name: string) => octaneClientFile(name, join(signals, 'engine.js'));
  assert.equal(file('#octane/dist/signals/server-reads'), join(signals, 'server-reads-elsewhere.js'));
  assert.equal(file('#octane/dist/signals/node-storage'), undefined);
});

const NO_CAPABILITIES = {
  webFetch: false,
  elementApi: false,
  canvas: false,
  media: false,
  viewRef: false,
  webCrypto: false,
  webSocket: false,
  dialogs: false,
  matchMedia: false,
  visibility: false,
};

/** Bundles `files` as a native build does, runs the result and returns the JSON it prints. */
async function run(files: Record<string, string>, hmr: false | 'vite' = false): Promise<any> {
  const root = mkdtempSync(join(tmpdir(), 'bake-plain-hooks-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries({
    'package.json': JSON.stringify({ name: 'plain-hooks', type: 'module', dependencies: { octane: '*' } }),
    ...files,
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const name of ['octane', '@bake-native/octane'])
    symlinkSync(
      resolve(repo, name === 'octane' ? 'packages/octane/node_modules/octane' : 'packages/octane'),
      join(root, 'node_modules', name),
      'junction',
    );
  const { build, octane } = await loadBuildTools(root);
  const [{ output }] = [
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      define: nativeDefines('android', { root }, NO_CAPABILITIES, false, false),
      plugins: [
        rendererModule,
        octane({ hmr, renderers: { registry: { native: NATIVE_RENDERER }, default: 'native' } }),
      ],
      build: {
        write: false,
        minify: false,
        lib: { entry: join(root, 'src/entry.js'), formats: ['es'] },
        rolldownOptions: { external: /^node:/ },
      },
    }),
  ].flat();
  writeFileSync(join(root, 'bundle.js'), output[0].code);
  // In a process of its own: the runtime replaces the global timers with the host's.
  const { stdout, stderr } = spawnSync(process.execPath, [join(root, 'bundle.js')], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(stderr, '');
  return JSON.parse(stdout);
}

// Taps and prints the texts on the screen before and after each.
const ENTRY = `import { setTimeout } from 'node:timers/promises';
import { createUniversalRoot } from 'bake:renderer';
import { add, App } from './App.tsrx';
const texts = {};
const root = createUniversalRoot({}, {
  id: 'native',
  capabilities: { text: 'host', visibility: true },
  prepareBatch: (_, batch) => ({
    apply() { for (const c of batch.commands) if (c.props?.value !== undefined) texts[c.id] = c.props.value; },
    abort() {},
  }),
});
root.render(App, {});
const seen = [Object.values(texts)];
for (const taps of [['a'], ['b', 'a']]) {
  for (const name of taps) add[name]();
  await setTimeout(20);
  seen.push(Object.values(texts));
}
console.log(JSON.stringify(seen));
process.exit();
`;
const APP = `import { useCounter } from './counter';
export const add = {};
function Row(props) @{
  const [count, increment] = useCounter(props.start);
  add[props.name] = increment;
  <bake-text>{props.name + ' ' + count}</bake-text>
}
export function App() @{
  <bake-container><Row name="a" start={1} /><Row name="b" start={10} /></bake-container>
}
`;
const BODY = `
function useNumber(start: number) {
  const [value, set] = useState(start);
  return [value, set];
}
export function useCounter(start: number) {
  const [ones, setOnes] = useNumber(start);
  const [tens, setTens] = useNumber(0);
  return [ones + tens * 10, () => { setOnes((n) => n + 1); setTens((n) => n + 1); }];
}
`;

test.for<[string, string, false | 'vite']>([
  ['octane', "import { useState } from 'octane';", false],
  ['octane, for hot reload', "import { useState } from 'octane';", 'vite'],
  ['a module that re-exports it', "import { useState } from './hooks.js';", false],
  [
    '@bake-native/octane beside it',
    "import { useState } from 'octane';\nimport { useWindowDimensions } from '@bake-native/octane';",
    false,
  ],
])(
  'a custom hook in a plain module keeps its state, with a hook from %s',
  { timeout: 120_000 },
  async ([form, imports, hmr]) => {
    const own = form.startsWith('@bake-native')
      ? BODY.replace('{\n  const [ones', '{\n  useWindowDimensions();\n  const [ones')
      : BODY;
    const seen = await run(
      {
        'src/entry.js': ENTRY,
        'src/App.tsrx': APP,
        'src/counter.ts': `${imports}\n${own}`,
        'src/hooks.js': "export { useState } from 'octane';\n",
      },
      hmr,
    );
    assert.deepEqual(seen, [
      ['a 1', 'b 10'],
      ['a 12', 'b 10'],
      ['a 23', 'b 21'],
    ]);
  },
);
