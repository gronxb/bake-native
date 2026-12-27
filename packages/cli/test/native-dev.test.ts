// pnpm exec vitest run packages/cli/test/native-dev.test.ts
//
// One round of `bake dev` for a native target (buildNativeDev): the first is a whole bundle of
// hmr-runtime.js modules, each later one what the running app lacks. The app runs here as a host
// runs it, on the recording host (signal/mock-host.js) in a VM context: the bundle's app.js first,
// then each round's patch on the same context.
//   level 0   only app.css changed: no JavaScript, hermesc does not run
//   level 1   a patch of the changed modules: React Fast Refresh / Octane's HMR keep the state
//   level 3   a change a patch cannot make (a module outside the app's sources): a whole bundle
// Skipped without hermesc (the patches are Hermes bytecode).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { onTestFinished, test } from 'vitest';
import { createMockHost, HANDLER_PRESS } from '@bake-native/core/host';
import { buildNativeDev, type NativeDevResult, type NativeDevState } from '../src/build.ts';
import { DEV_ONLY_MODULE, devOnlyRead } from '../src/build-hmr.ts';
import { defaultHermesc } from '../src/toolchain.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const hermesc = defaultHermesc();
const skip = !hermesc && 'no hermesc';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tempApp(files: Record<string, string>, { bake = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bake-native-dev-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  let n = 0;
  let state: NativeDevState | undefined;
  return {
    root,
    write,
    /** The next round, as `bake dev` builds it on what the app took (`taken: false`: a round the app never got). */
    async round(taken = true): Promise<NativeDevResult> {
      const out = join(root, '.bake/dev', String(++n));
      const result = await buildNativeDev(
        {
          command: 'dev',
          root,
          out,
          targets: ['windows'],
          hermesc,
          hermescFlags: '-O0',
          aotCheck: true,
          bake,
          viewport: '800x600',
          json: true,
          locales: [],
        },
        'windows',
        state,
      );
      if (taken) state = result.state;
      return Object.assign(result, { out: join(out, 'windows') });
    },
  };
}

/** Runs the bundle in `dir` as a host does. `patch(js)` evaluates a round's patch on the same runtime. */
function runApp(dir: string) {
  const bn = createMockHost({ platform: 'windows' });
  const logs: string[] = [];
  const say = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  const context = createContext({
    __bn: bn,
    __bnPlatform: 'windows',
    __bnViewport: { width: 800, height: 600 },
    __bakeAppCss: readFileSync(join(dir, 'app.css'), 'utf8'),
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
  runInContext(readFileSync(join(dir, 'app.js'), 'utf8'), context, { filename: 'app.js' });
  const walk = (node: any, out: any[] = []) => {
    out.push(node);
    for (const child of node.children) walk(child, out);
    return out;
  };
  return {
    bn,
    logs,
    text: () =>
      walk(bn._root)
        .map((n) => n.text)
        .join(''),
    /** A press on the first element that listens for one. */
    press() {
      const target = walk(bn._root).find((n) => n.handlers & HANDLER_PRESS);
      assert.ok(target, 'an element with a press handler');
      runInContext(`__bnDispatch(${target._key}, 'click', 0, '{"button":0,"pointerId":1}')`, context);
    },
    /** Evaluates a patch. Returns the level its update reached (hmr-runtime.js). */
    patch(js: string): number {
      runInContext(js, context, { filename: 'patch.js' });
      const level = runInContext('globalThis.__bakeHmrLastLevel', context);
      runInContext('globalThis.__bakeHmrLastLevel = undefined', context);
      return level;
    },
    sheets: () => bn._stats.stylesheets as string[],
    eval: (code: string) => runInContext(code, context),
  };
}

const HERMES_BYTECODE = 0x1f1903c103bc1fc6n;

const reactApp = (label: string, extra = '') => `import { useState } from 'react';
import { View, Text, Pressable } from '@bake-native/react';
import { suffix } from './suffix';
${extra}
console.log('module ${label}');

export function App() {
  const [n, setN] = useState(0);
  return (
    <View className="box">
      <Pressable onPress={() => setN(n + 1)}>
        <Text>
          ${label} {suffix} {n}
        </Text>
      </Pressable>
    </View>
  );
}
`;

const octaneApp = (label: string, extra = '') => `import { useState } from 'octane';
import { suffix } from './suffix';
${extra}
console.log('module ${label}');

export function App() @{
  const [n, setN] = useState(0);
  <view class="box" onClick={() => setN(n + 1)}>{'${label} ' + suffix + ' ' + n}</view>
}
`;

for (const [renderer, file, app] of [
  ['react', 'src/App.tsx', reactApp],
  ['octane', 'src/App.tsrx', octaneApp],
] as const)
  test(
    `${renderer}: a round is a stylesheet, a patch of the changed modules, or a whole bundle`,
    { skip, timeout: 240_000 },
    async () => {
      const project = tempApp({
        [file]: app('v1'),
        'src/suffix.ts': `export const suffix = 's1';\n`,
        'src/styles.css': `.box { width: 10px; }\n`,
      });

      // The first round: the whole bundle, as modules behind hmr-runtime.js, and its bytecode.
      const first = await project.round();
      assert.equal(first.kind, 'full');
      assert.ok(first.kind === 'full' && existsSync(join(first.dir, 'app.hbc')), 'app.hbc');
      assert.deepEqual(
        [...first.state.modules.keys()].filter((id) => !id.startsWith('~')).sort(),
        [file, 'src/suffix.ts'].sort(),
      );
      const live = runApp((first as any).dir);
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v1 s1 0');
      assert.ok(
        live.sheets().some((css) => css.includes('.box')),
        'app.css is a stylesheet of the host',
      );
      live.press();
      live.press();
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v1 s1 2', 'two presses');

      // A saved change that changes nothing the app has: nothing to send.
      const same = await project.round();
      assert.equal(same.kind, 'css');
      assert.equal(same.kind === 'css' && same.css, first.state.css);

      // Level 0: the app's stylesheet alone.
      project.write('src/styles.css', `.box { width: 20px; }\n`);
      const styled = await project.round();
      assert.equal(styled.kind, 'css', 'only app.css changed');
      assert.ok(
        styled.kind === 'css' && styled.css.includes('20px') && !styled.css.includes('10px'),
        'the new stylesheet',
      );
      assert.equal(existsSync(join((styled as any).out, 'patch.hbc')), false, 'hermesc did not run');
      assert.deepEqual([...styled.state.modules], [...first.state.modules], 'no module changed');

      // Level 1: the component's module. The mounted component keeps its state.
      project.write(file, app('v2'));
      const patched = await project.round();
      assert.equal(patched.kind, 'patch');
      assert.ok(patched.kind === 'patch');
      assert.deepEqual(patched.modules, [file]);
      assert.equal(patched.hbc.readBigUInt64LE(0), HERMES_BYTECODE, 'the patch is Hermes bytecode');
      assert.equal(patched.css, undefined, 'app.css did not change');
      assert.equal(patched.state.dir, first.state.dir, 'the app still runs the first bundle');
      const before = live.logs.length;
      assert.equal(live.patch(readFileSync(join((patched as any).out, 'patch.js'), 'utf8')), 1);
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v2 s1 2', 'the new component, with the state it had');
      assert.ok(live.logs.slice(before).includes('module v2'), 'the changed module ran again');

      // A module that exports no component: its importer takes the update.
      project.write('src/suffix.ts', `export const suffix = 's2';\n`);
      const dep = await project.round();
      assert.ok(dep.kind === 'patch');
      assert.deepEqual(dep.modules, ['src/suffix.ts']);
      assert.equal(live.patch(readFileSync(join((dep as any).out, 'patch.js'), 'utf8')), 1);
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v2 s2 2');

      // A patch and a stylesheet in one round.
      project.write(file, app('v3'));
      project.write('src/styles.css', `.box { width: 30px; }\n`);
      const both = await project.round();
      assert.ok(both.kind === 'patch');
      assert.ok(both.css?.includes('30px'), 'the patch comes with the stylesheet');
      assert.equal(live.patch(readFileSync(join((both as any).out, 'patch.js'), 'utf8')), 1);
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v3 s2 2');

      // A new module of the app is part of the patch that first imports it.
      project.write('src/more.ts', `export const more = 'm1';\n`);
      project.write(file, app('v4', `import { more } from './more';\nconsole.log('more ' + more);`));
      const added = await project.round();
      assert.ok(added.kind === 'patch');
      assert.deepEqual([...added.modules].sort(), [file, 'src/more.ts'].sort());
      assert.equal(live.patch(readFileSync(join((added as any).out, 'patch.js'), 'utf8')), 1);
      await sleep(20);
      assert.equal(live.text().replace(/\s+/g, ' ').trim(), 'v4 s2 2');
      assert.ok(live.logs.includes('more m1'));

      // A failed round (a fail-closed finding) throws as a build does, and the app's state stays.
      project.write(file, app('v5', `const title = document.title;\nconsole.log(title);`));
      await assert.rejects(
        () => project.round(),
        (e: any) => e.errors?.[0]?.rule === 'global-document',
      );

      // Level 3: a module from node_modules the bundle did not have. A patch cannot add it.
      project.write(
        file,
        app(
          'v6',
          `import { rectToClientRect } from '@floating-ui/core';\nconsole.log('rect ' + rectToClientRect({ x: 1, y: 2, width: 3, height: 4 }).right);`,
        ),
      );
      const whole = await project.round();
      assert.equal(whole.kind, 'full', 'a new module outside the app needs the whole bundle');
      assert.ok(whole.kind === 'full' && whole.dir !== (first as any).dir && existsSync(join(whole.dir, 'app.hbc')));
      const reloaded = runApp((whole as any).dir);
      await sleep(20);
      assert.equal(reloaded.text().replace(/\s+/g, ' ').trim(), 'v6 s2 0', 'a reloaded bundle starts over');
      assert.ok(reloaded.logs.includes('rect 4'));

      // With that module in the running bundle, the next change of the app is a patch again.
      project.write(
        file,
        app(
          'v7',
          `import { rectToClientRect } from '@floating-ui/core';\nconsole.log('rect ' + rectToClientRect({ x: 1, y: 2, width: 3, height: 4 }).bottom);`,
        ),
      );
      const again = await project.round();
      assert.ok(again.kind === 'patch');
      assert.deepEqual(again.modules, [file]);
      assert.equal(reloaded.patch(readFileSync(join((again as any).out, 'patch.js'), 'utf8')), 1);
      await sleep(20);
      assert.equal(reloaded.text().replace(/\s+/g, ' ').trim(), 'v7 s2 0');
      assert.ok(reloaded.logs.includes('rect 6'));
    },
  );

// A baked dev round runs the first render on the bake's traps. React's development build reads the
// clock there (devOnlyRead): those reads are not the app's, so a root that throws in its first render
// fails with its own error at its own place, as `bake build` reports it.
const crash = `if (globalThis) throw new Error('first render crash');`;
for (const [renderer, file, at, app] of [
  [
    'react',
    'src/App.tsx',
    '4:25',
    `import { Text } from '@bake-native/react';

export function App() {
  ${crash}
  return <Text>ok</Text>;
}
`,
  ],
  [
    'octane',
    'src/App.tsrx',
    '2:25',
    `export function App() @{
  ${crash}
  <view>{'ok'}</view>
}
`,
  ],
] as const)
  test(`${renderer}: a dev round whose root throws in its first render reports the error`, { skip }, async () => {
    const project = tempApp({ [file]: app }, { bake: true });
    await assert.rejects(
      () => project.round(),
      (e: any) =>
        e.message.endsWith(
          `\n${file}:${at}: could not evaluate the initial native bundle for the layout check: first render crash`,
        ),
    );
  });

test('octane dev build skips dead web branches in @bake-native/octane/ui Header', { skip }, async () => {
  const project = tempApp({
    'package.json': JSON.stringify({
      name: 'octane-header-dev',
      dependencies: { '@bake-native/core': '0.0.0', '@bake-native/octane': '0.0.0', octane: '0.0.0' },
    }),
    'src/App.tsrx': `import { Header } from '@bake-native/octane/ui';
export function App() @{
  <>
    <Header title="Home" />
    <view>Hello</view>
  </>
}`,
  });
  const out = join(project.root, '.bake/dev/1');
  const result = await buildNativeDev(
    {
      command: 'dev',
      root: project.root,
      out,
      targets: ['ios'],
      hermesc,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '390x844',
      json: true,
      locales: [],
    },
    'ios',
  );
  assert.equal(result.kind, 'full');
  assert.ok(existsSync(join(result.dir, 'app.hbc')));
});

test.for(['ios', 'android'])(
  '%s: a dev build of an Octane app has no browser module of Octane',
  { skip },
  async (target) => {
    const project = tempApp({
      'package.json': JSON.stringify({
        name: 'octane-scroll-dev',
        dependencies: { '@bake-native/core': '0.0.0', '@bake-native/octane': '0.0.0', octane: '0.0.0' },
      }),
      'src/App.tsrx': `import { List, ScrollView } from '@bake-native/octane';
export function App() @{
  <view>
    <ScrollView><view>Hello</view></ScrollView>
    <List style={{ height: 100 }} data={[1]} renderItem={() => null} />
  </view>
}`,
    });
    const out = join(project.root, '.bake/dev/1');
    const built = buildNativeDev(
      {
        command: 'dev',
        root: project.root,
        out,
        targets: [target],
        hermesc,
        hermescFlags: '-O0',
        aotCheck: true,
        bake: false,
        viewport: '390x844',
        json: true,
        locales: [],
      },
      target,
    );
    const refused = await built.then(
      () => [],
      (e) => e.errors?.map((f: any) => `${f.rule} ${f.loc.file}`) ?? [e.message],
    );
    assert.deepEqual(refused, []);
    const code = readFileSync(join((await built).dir, 'app.js'), 'utf8');
    const browser = /[\w./~@+-]*\/octane\/(?:dist\/(?:node\/)?(?:runtime|dom[\w-]*)|src\/web-flush\.js)[\w./-]*/g;
    assert.deepEqual([...new Set(code.match(browser))], []);
  },
);

test('DEV_ONLY_MODULE matches standalone (~node_modules/...) and monorepo (/node_modules/...) dev modules', () => {
  const shouldMatch = [
    '~node_modules/react/cjs/react.development.js',
    '~node_modules/react-dom/cjs/react-dom.development.js',
    '~node_modules/react-reconciler/cjs/react-reconciler.development.js',
    '~node_modules/scheduler/cjs/scheduler.development.js',
    '~node_modules/.pnpm/react@19.1.0/node_modules/react/cjs/react.development.js',
    '~refresh-runtime.js',
    '~refresh-native.js',
    '~../../node_modules/react/cjs/react.development.js',
    '/abs/path/node_modules/react-reconciler/cjs/react-reconciler.development.js',
    '~../../packages/react/src/refresh-runtime.js',
  ];
  for (const id of shouldMatch) {
    assert.equal(DEV_ONLY_MODULE.test(id), true, `expected DEV_ONLY_MODULE to match ${id}`);
  }

  const shouldNotMatch = [
    '~src/App.tsx',
    '~src/my_node_modules/react/index.js',
    '~src/a~node_modules/react/index.js',
    '~src/foo~refresh-runtime.js',
    '~node_modules/lodash/index.js',
    '~node_modules/@bake-native/react/src/index.js',
    '~src/custom-refresh-runtime.js',
  ];
  for (const id of shouldNotMatch) {
    assert.equal(DEV_ONLY_MODULE.test(id), false, `expected DEV_ONLY_MODULE not to match ${id}`);
  }

  assert.equal(
    devOnlyRead('Error\n    at foo (app.js:42:1)', {
      module: (line) => (line === 42 ? '~node_modules/react/cjs/react.development.js' : undefined),
    }),
    true,
  );
  assert.equal(
    devOnlyRead('Error\n    at foo (app.js:42:1)', {
      module: (line) => (line === 42 ? '~src/App.tsx' : undefined),
    }),
    false,
  );
});
