import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { onTestFinished, test } from 'vitest';
import { createMockHost, HANDLER_PRESS } from '@bake-native/core/host';
import { parseSync } from '@bake-native/compiler';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { type NativeDevState, devAppModule } from '../src/build-hmr.ts';
import {
  classifyModuleKind,
  createNativeHmrGraph,
  hasUnexportedNamedImport,
  isIncrementalEligibleCssFile,
  isIncrementalEligibleFile,
  pruneBarrelSource,
  rewriteIncrementalChunkBody,
  tryIncrementalNativeHmr,
} from '../src/native-hmr-incremental.ts';
import { sha256 } from '../src/native-chunks.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Tailwind v4's `rounded-full` as `bake dev` gets it: Tailwind folds `calc(infinity * 1px)` to
// 2147483647px only when NODE_ENV is production, and `bake dev` sets development.
const TAILWIND_DEV_ROUNDED_FULL = `@layer utilities {\n  .rounded-full {\n    border-radius: calc(infinity * 1px);\n  }\n}\n`;

test('classifyModuleKind distinguishes CJS-wrapped and ESM chunks', () => {
  assert.equal(
    classifyModuleKind({
      code: 'var require_react = require_runtime.__commonJSMin((exports, module) => {});\nObject.defineProperty(exports, "default", { get() { return require_react(); } });',
      exports: ['default'],
    }),
    'cjs-wrapped',
  );
  assert.equal(
    classifyModuleKind({
      code: 'function Foo() {}\nexports.default = Foo;\nexports.x = 2;\n',
      exports: ['default', 'x'],
    }),
    'esm',
  );
  assert.equal(
    classifyModuleKind({
      code: 'exports.default = function App() {};\n',
      exports: ['default'],
    }),
    'esm',
  );
});

test('isIncrementalEligibleFile allows only app scripts outside config/native/node_modules', () => {
  assert.equal(isIncrementalEligibleFile('src/App.tsx'), true);
  assert.equal(isIncrementalEligibleFile('src/components/Button.ts'), true);
  assert.equal(isIncrementalEligibleFile('src/App.tsrx'), true);
  assert.equal(isIncrementalEligibleFile('src/styles.css'), false);
  assert.equal(isIncrementalEligibleFile('package.json'), false);
  assert.equal(isIncrementalEligibleFile('bake.config.ts'), false);
  assert.equal(isIncrementalEligibleFile('tsconfig.json'), false);
  assert.equal(isIncrementalEligibleFile('node_modules/react/index.js'), false);
  assert.equal(isIncrementalEligibleFile('.bake/native-entry.js'), false);
  assert.equal(isIncrementalEligibleFile('native/clipboard/Clipboard.native.ts'), false);
  assert.equal(isIncrementalEligibleFile('assets/logo.png'), false);

  assert.equal(isIncrementalEligibleCssFile('src/styles.css'), true);
  assert.equal(isIncrementalEligibleCssFile('src/theme/tokens.css'), true);
  assert.equal(isIncrementalEligibleCssFile('node_modules/foo/a.css'), false);
  assert.equal(isIncrementalEligibleCssFile('src/App.tsx'), false);
});

test('pruneBarrelSource drops unreachable re-export lines while preserving non-reexport statements', () => {
  const dir = '/repo/node_modules/lucide-react/dist/esm';
  const barrel = `${dir}/lucide-react.mjs`;
  const lines = [
    '"use strict";',
    '/* license */',
    "import * as index from './icons/index.mjs';",
    'export { index as icons };',
  ];
  for (let i = 0; i < 60; i++) {
    lines.push(`export { default as Icon${i} } from './icons/icon-${i}.mjs';`);
  }
  const source = lines.join('\n') + '\n';
  const idByAbsPath = new Map([
    [resolve(dir, './icons/icon-5.mjs').replaceAll('\\', '/'), '~lucide/icon-5.mjs'],
    [resolve(dir, './icons/icon-42.mjs').replaceAll('\\', '/'), '~lucide/icon-42.mjs'],
  ]);

  const pruned = pruneBarrelSource(barrel, source, idByAbsPath, new Set());
  assert.ok(pruned !== null);
  assert.ok(pruned.includes('"use strict";'));
  assert.ok(pruned.includes("import * as index from './icons/index.mjs';"));
  assert.ok(pruned.includes("export { default as Icon5 } from '~lucide/icon-5.mjs';"));
  assert.ok(pruned.includes("export { default as Icon42 } from '~lucide/icon-42.mjs';"));
  assert.equal(pruned.includes('Icon0'), false);
  assert.equal(pruned.includes('Icon59'), false);

  // Small barrels (< 40 lines) and non-node_modules barrels are left untouched.
  assert.equal(pruneBarrelSource(barrel, "export { a } from './a.mjs';\n", idByAbsPath, new Set()), null);
  assert.equal(pruneBarrelSource('/repo/src/components/index.ts', source, idByAbsPath, new Set()), null);

  // `export *` lines are preserved verbatim (never dropped).
  const withStar = source + "export * from './icons/star-extra.mjs';\n";
  const prunedWithStar = pruneBarrelSource(barrel, withStar, idByAbsPath, new Set());
  assert.ok(prunedWithStar && prunedWithStar.includes("export * from './icons/star-extra.mjs';"));
});

test('rewriteIncrementalChunkBody unwraps CJS externals, preserves line counts, skips local CJS, and handles comma decls', () => {
  const code = [
    'const require_runtime = require("./_virtual/_rolldown/runtime.js");',
    'let _react = require("~node_modules/react/index.js");',
    '_react = require_runtime.__toESM(_react);',
    'let dep = require("src/dep.ts"), dep2 = require("src/dep2.ts");',
    'dep = require_runtime.__toESM(dep);',
    'dep2 = require_runtime.__toESM(dep2);',
    'const localCjs = require("./local.js").default;',
    'const more = require("./more.js");',
    'console.log(_react.default, dep.default, dep2.x, localCjs, more.y);',
  ].join('\n');

  const res = rewriteIncrementalChunkBody(code, {
    chunkDir: 'src',
    localIdByFileName: new Map([
      ['src/more.js', 'src/more.ts'],
      ['src/local.js', 'src/local.cjs'],
    ]),
    moduleKind: new Map([
      ['~node_modules/react/index.js', 'cjs-wrapped'],
      ['src/local.cjs', 'cjs-wrapped'],
      ['src/dep.ts', 'esm'],
      ['src/dep2.ts', 'esm'],
    ]),
    runtimeFileName: 'src/_virtual/_rolldown/runtime.js',
    runtimeTargetId: '~_virtual/_rolldown/runtime.js',
  });

  assert.equal(res.ok, true);
  // Line count must stay identical so dev source-map line numbers remain 1:1 aligned!
  assert.equal(res.body.split('\n').length, code.split('\n').length);
  assert.ok(res.body.includes('require("~_virtual/_rolldown/runtime.js")'));
  assert.ok(res.body.includes('let _react = require("~node_modules/react/index.js").default;'));
  assert.ok(res.body.includes('_react = require_runtime.__toESM(_react);'));
  assert.equal(res.body.includes('dep = require_runtime.__toESM(dep)'), false);
  assert.equal(res.body.includes('dep2 = require_runtime.__toESM(dep2)'), false);
  // Local CJS chunk must NOT get a double `.default.default` unwrap.
  assert.ok(res.body.includes('const localCjs = require("src/local.cjs").default;'));
  assert.equal(res.body.includes('.default.default'), false);
  assert.ok(res.body.includes('const more = require("src/more.ts");'));
});

test('hasUnexportedNamedImport detects tree-shaken barrel imports, namespace imports, and export * while ignoring type-only and CJS', () => {
  const src = `
    import type { Ghost } from './barrel';
    import React, { useState } from 'react';
    import Foo, { present, missing } from './barrel';
  `;
  const { program } = parseSync('src/App.tsx', src, { lang: 'tsx' });
  const extMap = new Map([
    ['react', '~react'],
    ['./barrel', 'src/barrel.ts'],
  ]);
  const moduleKind = new Map([
    ['~react', 'cjs-wrapped' as const],
    ['src/barrel.ts', 'esm' as const],
  ]);

  assert.equal(
    hasUnexportedNamedImport(
      program,
      extMap,
      new Map([['src/barrel.ts', new Set(['default', 'present'])]]),
      moduleKind,
    ),
    true,
  );
  assert.equal(
    hasUnexportedNamedImport(
      program,
      extMap,
      new Map([['src/barrel.ts', new Set(['default', 'present', 'missing'])]]),
      moduleKind,
    ),
    false,
  );

  // Namespace import and `export *` on an externalized ESM module trigger fallback.
  const nsProg = parseSync('src/App.tsx', `import * as ns from './barrel'; console.log(ns);`, { lang: 'tsx' }).program;
  assert.equal(
    hasUnexportedNamedImport(nsProg, extMap, new Map([['src/barrel.ts', new Set(['present'])]]), moduleKind),
    true,
  );
  const starProg = parseSync('src/App.tsx', `export * from './barrel';`, { lang: 'tsx' }).program;
  assert.equal(
    hasUnexportedNamedImport(starProg, extMap, new Map([['src/barrel.ts', new Set(['present'])]]), moduleKind),
    true,
  );
});

function createTempProject(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-inc-hmr-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  return { root, write };
}

function mountVm(js: string, css: string) {
  const bn = createMockHost({ platform: 'ios' });
  const logs: string[] = [];
  const say = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  const context = createContext({
    __bn: bn,
    __bnPlatform: 'ios',
    __bnViewport: { width: 393, height: 852 },
    __bakeAppCss: css,
    __host: { post() {} },
    console: { log: say, info: say, debug: say, warn: say, error: say },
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
  const walk = (node: any, out: any[] = []) => {
    out.push(node);
    for (const child of node.children) walk(child, out);
    return out;
  };
  return {
    logs,
    text: () =>
      walk(bn._root)
        .map((n) => n.text)
        .join(''),
    press() {
      const target = walk(bn._root).find((n) => n.handlers & HANDLER_PRESS);
      assert.ok(target, 'an element with a press handler');
      runInContext(`__bnDispatch(${target._key}, 'click', 0, '{"button":0,"pointerId":1}')`, context);
    },
    patch(patchJs: string): number {
      runInContext(patchJs, context, { filename: 'patch.js' });
      const level = runInContext('globalThis.__bakeHmrLastLevel', context);
      runInContext('globalThis.__bakeHmrLastLevel = undefined', context);
      return level;
    },
  };
}

const reactApp = (label: string, extra = '') => `import React, { useState } from 'react';
import { View, Text, Pressable } from '@bake-native/react';
import defSuffix, { suffix } from './suffix';
${extra}
export function App() {
  const [n, setN] = useState(0);
  return (
    <View className="box">
      <Pressable onPress={() => setN(n + 1)}>
        <Text>
          ${label} {defSuffix} {suffix} {n}
        </Text>
      </Pressable>
    </View>
  );
}
`;

const octaneApp = (label: string, extra = '') => `import { useState } from 'octane';
import defSuffix, { suffix } from './suffix';
${extra}
export function App() @{
  const [n, setN] = useState(0);
  <bake-container class="box" onClick={() => setN(n + 1)}>{'${label} ' + defSuffix + ' ' + suffix + ' ' + n}</bake-container>
}
`;

for (const [renderer, file, app] of [
  ['react', 'src/App.tsx', reactApp],
  ['octane', 'src/App.tsrx', octaneApp],
] as const) {
  test(
    `${renderer}: incremental single-module HMR applies live patches, preserves state, fails closed, and falls back when needed`,
    { timeout: 120_000 },
    async () => {
      const project = createTempProject({
        [file]: app('v1'),
        'src/suffix.ts': `export default 'd1';\nexport const suffix = 's1';\n`,
        'src/styles.css': `.box { width: 10px; }\n${TAILWIND_DEV_ROUNDED_FULL}`,
      });
      const outBase = join(project.root, '.bake/dev');
      const baseOpts = {
        command: 'dev',
        root: project.root,
        targets: ['ios'],
        hermesc: null,
        hermescFlags: '-O0',
        aotCheck: true,
        bake: false,
        viewport: '393x852',
        json: true,
        locales: [],
        styles: [],
      };

      // 1. Initial full source build (produces full HMR bundle + incremental graph snapshot).
      const pre1 = await preflight({ ...baseOpts, out: join(outBase, '1') });
      assert.equal(pre1.report.ok, true);
      const round1Opts = { ...baseOpts, ...pre1.opts, out: join(outBase, '1'), hmr: {} };
      const fullSources = await buildNativeSources(round1Opts, pre1.gen, 'ios', pre1.tools);
      assert.ok(fullSources.dev);
      // Build 1 of `bake dev` takes Tailwind's development output, as `bake build` takes its production output.
      assert.match(fullSources.css, /border-radius: 2147483647px/);
      assert.doesNotMatch(fullSources.css, /infinity/);

      const graph = createNativeHmrGraph({
        opts: round1Opts,
        target: 'ios',
        dev: fullSources.dev,
        stylesSources: fullSources.stylesSources,
        capabilities: fullSources.bundle.capabilities,
        direct: fullSources.bundle.direct,
        nativeModuleNames: fullSources.support.linked,
        viewTags: fullSources.viewTags,
        hasIntl: Boolean(fullSources.bundle.intl),
        hasWorkers: (fullSources.bundle.workerChunks?.length ?? 0) > 0,
        assetEntries: fullSources.bundle.images.assets,
        loadedModules: fullSources.bundle.loadedModules,
      });
      let state: NativeDevState = {
        target: 'ios',
        modules: new Map(fullSources.dev.modules.map((m) => [m.id, m.hash])),
        css: fullSources.css,
        base: sha256('full-base'),
        dir: join(outBase, '1/ios'),
        capabilities: fullSources.bundle.capabilities,
        incremental: graph,
      };

      // Mount in VM & increment state to 2.
      const vm = mountVm(fullSources.js, fullSources.css);
      await sleep(20);
      assert.equal(vm.text().replace(/\s+/g, ' ').trim(), 'v1 d1 s1 0');
      vm.press();
      vm.press();
      await sleep(20);
      assert.equal(vm.text().replace(/\s+/g, ' ').trim(), 'v1 d1 s1 2');

      // 2. No-op edit returns kind: 'css' immediately without compiling.
      const noop = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '2'), changedFiles: [file] },
        'ios',
        pre1.tools,
        state,
      );
      assert.ok(noop && noop.kind === 'css');

      // 3. Single-file component edit: fast incremental patch keeps state (n=2) and default/named ESM+CJS interop!
      project.write(file, app('v2'));
      let fallbackReason = '';
      const p1 = await tryIncrementalNativeHmr(
        {
          ...round1Opts,
          out: join(outBase, '3'),
          changedFiles: [file],
          onIncrementalFallback: (r: string) => (fallbackReason = r),
        },
        'ios',
        pre1.tools,
        state,
      );
      assert.ok(p1 && p1.kind === 'patch', `expected fast incremental patch (fallback: ${fallbackReason})`);
      assert.deepEqual(p1.modules, [file]);
      assert.equal(vm.patch(p1.hbc.toString('utf8')), 1);
      await sleep(20);
      assert.equal(vm.text().replace(/\s+/g, ' ').trim(), 'v2 d1 s1 2');
      state = p1.state;

      // 4. Editing imported helper module updates consumers cleanly.
      project.write('src/suffix.ts', `export default 'd2';\nexport const suffix = 's2';\n`);
      const p2 = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '4'), changedFiles: ['src/suffix.ts'] },
        'ios',
        pre1.tools,
        state,
      );
      assert.ok(p2 && p2.kind === 'patch');
      assert.deepEqual(p2.modules, ['src/suffix.ts']);
      assert.equal(vm.patch(p2.hbc.toString('utf8')), 1);
      await sleep(20);
      assert.equal(vm.text().replace(/\s+/g, ' ').trim(), 'v2 d2 s2 2');
      state = p2.state;

      // 5. Adding a brand-new app module is bundled directly into the incremental patch!
      project.write('src/more.ts', `export const more = 'm1';\n`);
      project.write(file, app('v3', `import { more } from './more';\nconsole.log('more ' + more);`));
      const p3 = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '5'), changedFiles: [file, 'src/more.ts'] },
        'ios',
        pre1.tools,
        state,
      );
      assert.ok(p3 && p3.kind === 'patch');
      assert.deepEqual([...p3.modules].sort(), [file, 'src/more.ts'].sort());
      assert.equal(vm.patch(p3.hbc.toString('utf8')), 1);
      await sleep(20);
      assert.equal(vm.text().replace(/\s+/g, ' ').trim(), 'v3 d2 s2 2');
      assert.ok(vm.logs.includes('more m1'));
      state = p3.state;

      // 6. Fail-closed violation still throws immediately on the incremental path!
      project.write(file, app('v4', `const title = document.title;\nconsole.log(title);`));
      await assert.rejects(
        () =>
          tryIncrementalNativeHmr(
            { ...round1Opts, out: join(outBase, '6'), changedFiles: [file] },
            'ios',
            pre1.tools,
            state,
          ),
        (e: any) => e.errors?.[0]?.rule === 'global-document',
      );

      // 7. New node_modules import falls back cleanly (`null`) so buildNative runs a full Level-3 reload!
      project.write(
        file,
        app('v5', `import { rectToClientRect } from '@floating-ui/core';\nconsole.log(rectToClientRect);`),
      );
      const fallbackDep = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '7'), changedFiles: [file] },
        'ios',
        pre1.tools,
        state,
      );
      assert.equal(fallbackDep, null, 'new node_modules dependency must fall back to full build');

      // 8. New runtime capability (`WebSocket`) falls back cleanly (`null`) when not enabled in full build!
      project.write(file, app('v6', `console.log(typeof WebSocket);`));
      const fallbackCap = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '8'), changedFiles: [file] },
        'ios',
        pre1.tools,
        state,
      );
      assert.equal(fallbackCap, null, 'new runtime capability must fall back to full build');

      // 9. CSS-only edit runs fast incremental CSS rebuild without re-bundling JS, and still fails closed!
      project.write(file, app('v3', `import { more } from './more';\nconsole.log('more ' + more);`));
      project.write('src/styles.css', `.box { width: 20px; }\n.pill { border-radius: calc(infinity * 1px); }\n`);
      const cssOnly = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '9'), changedFiles: ['src/styles.css'] },
        'ios',
        pre1.tools,
        state,
      );
      assert.ok(cssOnly && cssOnly.kind === 'css', 'CSS edit should return fast kind: css result');
      assert.ok(cssOnly.css.includes('width: 20px'), 'incremental CSS rebuild should emit updated stylesheet');
      assert.match(cssOnly.css, /\.pill \{ border-radius: 2147483647px; \}/);
      state = cssOnly.state;

      // Fail-closed CSS rule violation still throws on the incremental CSS path!
      project.write('src/styles.css', `.box { float: left; }\n`);
      await assert.rejects(
        () =>
          tryIncrementalNativeHmr(
            { ...round1Opts, out: join(outBase, '10'), changedFiles: ['src/styles.css'] },
            'ios',
            pre1.tools,
            state,
          ),
        (e: any) => Array.isArray(e.errors) && e.errors.length > 0,
      );

      // 10. `host?.emit(...)` fail-closed violation throws immediately on the incremental path!
      project.write('src/styles.css', `.box { width: 20px; }\n`);
      project.write(file, app('v7', `const host: any = null; host?.emit('ping');`));
      await assert.rejects(
        () =>
          tryIncrementalNativeHmr(
            { ...round1Opts, out: join(outBase, '11'), changedFiles: [file] },
            'ios',
            pre1.tools,
            state,
          ),
        (e: any) => Array.isArray(e.errors) && e.errors.length > 0,
      );

      // 11. Structural edits and unindexed changed scripts fall back cleanly (`null`) instead of no-oping!
      project.write(file, app('v3', `import { more } from './more';\nconsole.log('more ' + more);`));
      const fallbackStructural = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '12'), structural: true, changedFiles: [file] },
        'ios',
        pre1.tools,
        state,
      );
      assert.equal(fallbackStructural, null, 'structural edits must fall back to full build');

      const fallbackUnindexed = await tryIncrementalNativeHmr(
        { ...round1Opts, out: join(outBase, '13'), changedFiles: ['src/other.worker.ts'] },
        'ios',
        pre1.tools,
        state,
      );
      assert.equal(fallbackUnindexed, null, 'unindexed changed scripts must fall back instead of no-oping');
    },
  );
}
