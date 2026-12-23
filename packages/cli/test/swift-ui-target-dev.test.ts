// SwiftUI components draw only on iOS and macOS, so a SwiftUI component left in an Android or
// Windows bundle fails the build (ui-swift-ui-target). `bake build` decides that after tree
// shaking: a component reached only through a branch on import.meta.env.BAKE_TARGET is not in the
// bundle. `bake dev` bundles every module on its own and keeps React Fast Refresh registrations, so
// it used to report components `bake build` had dropped (React), or nothing at all (Octane). The
// same source must give the same findings in both.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createMockHost } from '@bake-native/core/host';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import type { NativeDevState } from '../src/build-hmr.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-swift-ui-target-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  return { root, write };
}

function options(root: string, mode: 'build' | 'dev', target: string) {
  return {
    command: mode,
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
    out: join(root, '.bake', mode),
  };
}

/** Every finding of one build as `rule@file:line`, sorted; [] when it builds. */
async function findings(root: string, mode: 'build' | 'dev', target: string): Promise<string[]> {
  const opts = options(root, mode, target);
  const pre = await preflight(opts);
  assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
  try {
    await buildNativeSources({ ...opts, ...pre.opts, ...(mode === 'dev' && { hmr: {} }) }, pre.gen, target, pre.tools);
    return [];
  } catch (e: any) {
    if (!e.errors) throw e;
    return [...new Set<string>(e.errors.map((f: any) => `${f.rule}@${f.loc.file}:${f.loc.line}`))].sort();
  }
}

/** Runs a dev bundle on a mock host: the text it renders, and what it logged as an error. */
async function mount(js: string, css: string, platform: string) {
  const host = createMockHost({ platform });
  const errors: string[] = [];
  const context = createContext({
    __bn: host,
    __bnPlatform: platform,
    __bnViewport: { width: 393, height: 852 },
    __bakeAppCss: css,
    __host: { post() {} },
    console: { log() {}, info() {}, debug() {}, warn() {}, error: (...a: unknown[]) => errors.push(a.join(' ')) },
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
  });
  runInContext(js, context, { filename: 'app.js' });
  await new Promise((r) => setTimeout(r, 20));
  const text = (node: any): string => (node.text ?? '') + node.children.map(text).join('');
  return { text: text(host._root).trim(), errors };
}

const react = {
  menu: `import { Host, Text } from '@bake-native/react/ui/swift-ui';
export function CardMenu() {
  return <Host><Text>Apple menu</Text></Host>;
}
`,
  app: (use: string, head = '') => `import { Text } from '@bake-native/react';
import { CardMenu } from './Menu';
${head}
export function App() {
  return <>{${use}}<Text>Settings</Text></>;
}
`,
};

const octane = {
  menu: `import { Host, Text } from '@bake-native/octane/ui/swift-ui';
export function CardMenu() @{
  <Host><Text>Apple menu</Text></Host>
}
`,
  app: (use: string, head = '') => `import { Text } from '@bake-native/octane/ui';
import { CardMenu } from './Menu.tsrx';
${head}
export function App() @{
  <>
    ${use}
    <Text>Settings</Text>
  </>
}
`,
};

const APPLE = `const APPLE = import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'mac';`;
const PLATFORM = `export const APPLE = import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'mac';\n`;

const cases = {
  react: {
    file: 'src/App.tsx',
    menu: 'src/Menu.tsx',
    shapes: {
      // The dogfood app: the guard is at the import site, the SwiftUI component in another file.
      'guarded at the import site': {
        files: { 'src/Menu.tsx': react.menu, 'src/App.tsx': react.app('APPLE ? <CardMenu /> : null', APPLE) },
        expect: [],
      },
      'guarded by a constant from another module': {
        files: {
          'src/platform.ts': PLATFORM,
          'src/Menu.tsx': react.menu,
          'src/App.tsx': react.app('APPLE ? <CardMenu /> : null', `import { APPLE } from './platform';`),
        },
        expect: [],
      },
      'a guarded helper component in the same file': {
        files: {
          'src/App.tsx': `import { Text } from '@bake-native/react';
import { Host, Text as SwiftText } from '@bake-native/react/ui/swift-ui';
${APPLE}
function AppleMenu() {
  return <Host><SwiftText>Apple menu</SwiftText></Host>;
}
export function App() {
  return <>{APPLE ? <AppleMenu /> : null}<Text>Settings</Text></>;
}
`,
        },
        expect: [],
      },
      unguarded: {
        files: { 'src/Menu.tsx': react.menu, 'src/App.tsx': react.app('<CardMenu />') },
        expect: ['ui-swift-ui-target@src/Menu.tsx:3'],
      },
      'guarded once, unguarded once': {
        files: {
          'src/Menu.tsx': react.menu,
          'src/App.tsx': react.app('<>{APPLE ? <CardMenu /> : null}<CardMenu /></>', APPLE),
        },
        expect: ['ui-swift-ui-target@src/Menu.tsx:3'],
      },
    },
  },
  octane: {
    file: 'src/App.tsrx',
    menu: 'src/Menu.tsrx',
    shapes: {
      'guarded at the import site': {
        files: { 'src/Menu.tsrx': octane.menu, 'src/App.tsrx': octane.app('@if (APPLE) { <CardMenu /> }', APPLE) },
        expect: [],
      },
      'guarded by a constant from another module': {
        files: {
          'src/platform.ts': PLATFORM,
          'src/Menu.tsrx': octane.menu,
          'src/App.tsrx': octane.app('@if (APPLE) { <CardMenu /> }', `import { APPLE } from './platform';`),
        },
        expect: [],
      },
      'a guarded helper component in the same file': {
        files: {
          'src/App.tsrx': `import { Text } from '@bake-native/octane/ui';
import { Host, Text as SwiftText } from '@bake-native/octane/ui/swift-ui';
${APPLE}
function AppleMenu() @{
  <Host><SwiftText>Apple menu</SwiftText></Host>
}
export function App() @{
  <>
    @if (APPLE) { <AppleMenu /> }
    <Text>Settings</Text>
  </>
}
`,
        },
        expect: [],
      },
      unguarded: {
        files: { 'src/Menu.tsrx': octane.menu, 'src/App.tsrx': octane.app('<CardMenu />') },
        expect: ['ui-swift-ui-target@src/Menu.tsrx:3'],
      },
      'guarded once, unguarded once': {
        files: {
          'src/Menu.tsrx': octane.menu,
          'src/App.tsrx': octane.app('@if (APPLE) { <CardMenu /> }\n    <CardMenu />', APPLE),
        },
        expect: ['ui-swift-ui-target@src/Menu.tsrx:3'],
      },
    },
  },
};

for (const [renderer, { shapes }] of Object.entries(cases)) {
  for (const [shape, { files, expect }] of Object.entries(shapes)) {
    test(
      `${renderer}: SwiftUI ${shape} gives the same findings in bake dev and bake build`,
      { timeout: 240_000 },
      async () => {
        const { root } = project(
          renderer === 'octane'
            ? { ...files, 'bake.config.ts': `export default { compiler: { strong: true } };\n` }
            : files,
        );
        const cwd = process.cwd();
        onTestFinished(() => process.chdir(cwd));
        process.chdir(root);
        for (const target of ['android', 'windows']) {
          const build = await findings(root, 'build', target);
          const dev = await findings(root, 'dev', target);
          assert.deepEqual({ target, build, dev }, { target, build: expect, dev: expect });
        }
        // On iOS SwiftUI draws: no finding in either.
        assert.deepEqual(await findings(root, 'dev', 'ios'), []);
      },
    );
  }
}

// A hot patch rebuilds only the files that changed, so it cannot tell whether SwiftUI in another
// file renders. Every module that reaches SwiftUI `bake build` decided on rebuilds in full.
for (const [renderer, { file, menu }] of Object.entries(cases)) {
  test(
    `${renderer}: a hot patch near guarded SwiftUI rebuilds in full, and dropping the guard fails`,
    { timeout: 240_000 },
    async () => {
      const source = renderer === 'octane' ? octane : react;
      const label = `export const label = 'Settings';\n`;
      const { root, write } = project({
        ...(renderer === 'octane' && { 'bake.config.ts': `export default { compiler: { strong: true } };\n` }),
        [menu]: source.menu,
        'src/label.ts': label,
        [file]: source.app(
          renderer === 'octane' ? '@if (APPLE) { <CardMenu /> }' : 'APPLE ? <CardMenu /> : null',
          `${APPLE}\nimport { label } from './label';\nconsole.log(label);`,
        ),
      });
      const cwd = process.cwd();
      onTestFinished(() => process.chdir(cwd));
      process.chdir(root);
      const target = 'android';
      const opts = options(root, 'dev', target);
      const pre = await preflight(opts);
      const round = { ...opts, ...pre.opts, hmr: {} };
      const full = await buildNativeSources(round, pre.gen, target, pre.tools);
      // The Android dev bundle loads the SwiftUI module and renders without it.
      assert.deepEqual(await mount(full.js, full.css, target), { text: 'Settings', errors: [] });
      const real = (name: string) => realpathSync(join(root, name)).replaceAll('\\', '/');
      // The SwiftUI module and its importers (the generated entry too), not the module beside them.
      assert.ok(
        full.swiftUiReach.includes(real(menu)) && full.swiftUiReach.includes(real(file)),
        String(full.swiftUiReach),
      );
      assert.ok(!full.swiftUiReach.includes(real('src/label.ts')), String(full.swiftUiReach));
      let state: NativeDevState = {
        target,
        modules: new Map(full.dev!.modules.map((m) => [m.id, m.hash])),
        css: full.css,
        base: 'full',
        dir: join(root, '.bake/dev', target),
        capabilities: full.bundle.capabilities,
        incremental: createNativeHmrGraph({
          opts: round,
          target,
          dev: full.dev!,
          stylesSources: full.stylesSources,
          capabilities: full.bundle.capabilities,
          direct: full.bundle.direct,
          nativeModuleNames: full.support.linked,
          viewTags: full.viewTags,
          swiftUiReach: full.swiftUiReach,
          intl: full.bundle.intl,
          hasWorkers: false,
          assetEntries: full.bundle.images.assets,
          loadedModules: full.bundle.loadedModules,
        }),
      };
      const patch = async (changed: string) => {
        let reason = '';
        const result = await tryIncrementalNativeHmr(
          { ...round, changedFiles: [changed], onIncrementalFallback: (r: string) => (reason = r) },
          target,
          pre.tools,
          state,
        );
        return { result, reason };
      };

      // A module that does not reach SwiftUI still patches.
      write('src/label.ts', `export const label = 'Preferences';\n`);
      const leaf = await patch('src/label.ts');
      assert.equal(leaf.result?.kind, 'patch', leaf.reason);
      state = (leaf.result as any).state;

      // Saving the SwiftUI module, or the module that guards it, rebuilds in full.
      write(menu, source.menu.replace('Apple menu', 'Apple actions'));
      assert.deepEqual(await patch(menu), { result: null, reason: `swift-ui-reach:${menu}` });
      write(file, source.app('<CardMenu />', `import { label } from './label';\nconsole.log(label);`));
      assert.deepEqual(await patch(file), { result: null, reason: `swift-ui-reach:${file}` });
      // ...and the full build reports the component the guard no longer hides.
      assert.deepEqual(await findings(root, 'dev', target), [`ui-swift-ui-target@${menu}:3`]);
    },
  );
}
