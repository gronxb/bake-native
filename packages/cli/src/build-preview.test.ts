import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile as compileOctane } from 'octane/compiler';
import { build } from 'vite';
import { onTestFinished, test } from 'vitest';
import { emitFrames, framePlan } from './build-frames.ts';
import { formatCaughtError, previewCommit, previewScreens } from './build-preview.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const NATIVE_DEFINES: Record<string, string> = {
  __BAKE_DEV__: 'false',
  __BAKE_DIRECT__: 'false',
  __BAKE_HOST_TEMPLATES__: 'false',
  __BAKE_FRAME_EXCLUDED__: 'false',
  __BAKE_WEB_FETCH__: 'false',
  __BAKE_WEB_SOCKET__: 'false',
  __BAKE_WEB_CRYPTO__: 'false',
  __BAKE_DIALOGS__: 'false',
  __BAKE_MATCH_MEDIA__: 'false',
  __BAKE_VISIBILITY__: 'false',
  __BAKE_VIEW_REF__: 'false',
  __BAKE_ELEMENT_API__: 'false',
  __BAKE_CANVAS__: 'false',
  __BAKE_MEDIA__: 'false',
  __BAKE_PHASE_TIMINGS__: 'false',
  'process.env.NODE_ENV': '"production"',
};

async function bundleReactApp(appSource: string, defines: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-preview-react-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/App.tsx'), appSource);
  writeFileSync(
    join(dir, 'entry.tsx'),
    `import { mount } from '@bake-native/react/renderer';\nimport { App } from './src/App.tsx';\nmount(App);\n`,
  );
  const out = (await build({
    root: dir,
    mode: 'production',
    logLevel: 'silent',
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { ...NATIVE_DEFINES, ...defines },
    resolve: {
      alias: {
        '@bake-native/core/host-runtime': join(repo, 'packages/core/src/host-runtime.js'),
        '@bake-native/core/host': join(repo, 'packages/core/src/host.js'),
        '@bake-native/core': join(repo, 'packages/core/src/index.js'),
        '@bake-native/react-router': join(repo, 'packages/react-router/src/index.js'),
        '@bake-native/react/ui': join(repo, 'packages/react/src/ui/index.js'),
        '@bake-native/react/screens': join(repo, 'packages/react/src/screen-stack.js'),
        '@bake-native/react/renderer': join(repo, 'packages/react/src/renderer.js'),
        '@bake-native/react': join(repo, 'packages/react/src/index.js'),
      },
    },
    build: {
      write: false,
      minify: false,
      sourcemap: true,
      rollupOptions: {
        input: join(dir, 'entry.tsx'),
        output: { format: 'iife', entryFileNames: 'app.js' },
      },
    },
  })) as any;
  const output = Array.isArray(out) ? out[0].output : out.output;
  const chunk = output.find((c: any) => c.type === 'chunk');
  return { root: dir, code: chunk.code as string, chunk };
}

async function bundleOctaneApp(tsrxSource: string) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-preview-octane-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/App.tsrx'), tsrxSource);
  const compiled = compileOctane(tsrxSource, join(dir, 'src/App.tsrx'), {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      target: 'universal',
      text: 'host',
      module: 'octane/universal/native',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
  writeFileSync(join(dir, 'src/App.compiled.js'), compiled.code);
  writeFileSync(
    join(dir, 'entry.js'),
    `import { mount } from '@bake-native/octane/renderer';\nimport { App } from './src/App.compiled.js';\nmount(App);\n`,
  );
  const out = (await build({
    root: dir,
    mode: 'production',
    logLevel: 'silent',
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: NATIVE_DEFINES,
    resolve: {
      alias: {
        '@bake-native/core/host-runtime': join(repo, 'packages/core/src/host-runtime.js'),
        '@bake-native/core/host': join(repo, 'packages/core/src/host.js'),
        '@bake-native/core': join(repo, 'packages/core/src/index.js'),
        '@bake-native/octane/renderer': join(repo, 'packages/octane/src/renderer.js'),
        '@bake-native/octane': join(repo, 'packages/octane/src/index.js'),
      },
    },
    build: {
      write: false,
      minify: false,
      sourcemap: true,
      rollupOptions: {
        input: join(dir, 'entry.js'),
        output: { format: 'iife', entryFileNames: 'app.js' },
      },
    },
  })) as any;
  const output = Array.isArray(out) ? out[0].output : out.output;
  const chunk = output.find((c: any) => c.type === 'chunk');
  return { root: dir, code: chunk.code as string, chunk };
}

test('React ErrorBoundary (getDerivedStateFromError) catching a render error is reported by previewCommit and fails closed during first-frame bake', async () => {
  const { root, code, chunk } = await bundleReactApp(`
import { Component, type ReactNode } from 'react';

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) return <bake-container>Fallback: {this.state.error.message}</bake-container>;
    return this.props.children;
  }
}

function BrokenWidget() {
  throw new Error('render boom in widget');
}

export function App() {
  return (
    <AppErrorBoundary>
      <BrokenWidget />
    </AppErrorBoundary>
  );
}
`);

  const preview = previewCommit(code, 'src/App.tsx', '', 'ios', true);
  assert.equal(preview.caughtErrors.length, 1);
  assert.equal(preview.caughtErrors[0].message, 'render boom in widget');
  assert.equal(preview.caughtErrors[0].boundary, 'AppErrorBoundary');

  assert.throws(
    () =>
      previewScreens(
        { root, baked: true },
        'ios',
        { react: { reactRootParams: () => null }, parseAst: () => null, postcss: null } as any,
        {
          js: code,
          css: '',
          chunks: [chunk],
          dev: false,
          lintTarget: { target: 'ios' },
          bundle: { errors: [] },
        } as any,
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /First-screen bake failed for ios/);
      assert.match(err.message, /AppErrorBoundary/);
      assert.match(err.message, /render boom in widget/);
      assert.match(err.message, /src\/App\.tsx:/);
      return true;
    },
  );
});

test('React ErrorBoundary (componentDidCatch only) catching a render error is reported and fails closed during first-frame bake', async () => {
  const { root, code, chunk } = await bundleReactApp(`
import { Component, type ReactNode } from 'react';

class DidCatchOnlyBoundary extends Component<{ children: ReactNode }> {
  componentDidCatch() {}
  render() {
    return this.props.children;
  }
}

function BrokenSection() {
  throw new Error('componentDidCatch only boom');
}

export function App() {
  return (
    <bake-container>
      <bake-text>Header</bake-text>
      <DidCatchOnlyBoundary>
        <BrokenSection />
      </DidCatchOnlyBoundary>
    </bake-container>
  );
}
`);

  const preview = previewCommit(code, 'src/App.tsx', '', 'ios', true);
  assert.equal(preview.caughtErrors.length, 1);
  assert.equal(preview.caughtErrors[0].message, 'componentDidCatch only boom');
  assert.equal(preview.caughtErrors[0].boundary, 'DidCatchOnlyBoundary');

  assert.throws(
    () =>
      previewScreens(
        { root, baked: true },
        'ios',
        { react: { reactRootParams: () => null }, parseAst: () => null, postcss: null } as any,
        {
          js: code,
          css: '',
          chunks: [chunk],
          dev: false,
          lintTarget: { target: 'ios' },
          bundle: { errors: [] },
        } as any,
      ),
    /DidCatchOnlyBoundary.*componentDidCatch only boom/,
  );
});

test('Octane @try/@catch boundary catching a render error is reported by previewCommit, fails closed when baked, and skips frame.baked with a warning when unbaked', async () => {
  const { root, code, chunk } = await bundleOctaneApp(`
function BrokenChild() @{
  throw new Error('octane render boom');
}

export function App() @{
  @try {
    <BrokenChild />
  } @catch (err) {
    <bake-text>{'Fallback: ' + err.message}</bake-text>
  }
}
`);

  const bakedPreview = previewCommit(code, 'src/App.tsrx', '', 'ios', true);
  assert.equal(bakedPreview.caughtErrors.length, 1);
  assert.equal(bakedPreview.caughtErrors[0].message, 'octane render boom');

  assert.throws(
    () =>
      previewScreens(
        { root, baked: true },
        'ios',
        { react: null, parseAst: () => null, postcss: null } as any,
        {
          js: code,
          css: '',
          chunks: [chunk],
          dev: false,
          lintTarget: { target: 'ios' },
          bundle: { errors: [] },
        } as any,
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /First-screen bake failed for ios/);
      assert.match(err.message, /octane render boom/);
      return true;
    },
  );

  // Unbaked (plain Octane build without --bake): does not throw in previewScreens,
  // but emitFrames refuses to bake the error fallback into frame.baked and emits a warning.
  const unbakedPreviews = previewScreens(
    { root, baked: false },
    'ios',
    { react: null, parseAst: () => null, postcss: null } as any,
    { js: code, css: '', chunks: [chunk], dev: false, lintTarget: { target: 'ios' }, bundle: { errors: [] } } as any,
  );
  const outDir = mkdtempSync(join(tmpdir(), 'bake-preview-octane-out-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const plan = framePlan(unbakedPreviews, []);
  const emitted = emitFrames(
    { target: 'ios', outDir, appCss: '', hbcFnv: '0', hbcIdentity: 0n, bake: false, excluded: false },
    unbakedPreviews,
    plan,
  );
  assert.equal(existsSync(join(outDir, 'frame.baked')), false);
  assert.equal(emitted.metadata.frame, null);
  assert.ok(emitted.warnings.length >= 1);
  assert.match(emitted.warnings[0], /octane render boom/);
});

test('a clean React app wrapped in an ErrorBoundary still bakes normally with zero caughtErrors', async () => {
  const { root, code, chunk } = await bundleReactApp(`
import { Component, type ReactNode } from 'react';

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) return <bake-container>Fallback</bake-container>;
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <bake-container>Healthy first frame</bake-container>
    </AppErrorBoundary>
  );
}
`);

  const previews = previewScreens(
    { root, baked: true },
    'ios',
    { react: { reactRootParams: () => null }, parseAst: () => null, postcss: null } as any,
    { js: code, css: '', chunks: [chunk], dev: false, lintTarget: { target: 'ios' }, bundle: { errors: [] } } as any,
  );
  assert.equal(previews.preview.hasCommit, true);
  assert.deepEqual(previews.preview.caughtErrors, []);
});

test('root componentDidCatch-only ErrorBoundary reports the caught render error instead of a generic empty-frame error', async () => {
  const { root, code, chunk } = await bundleReactApp(`
import { Component, type ReactNode } from 'react';

class RootDidCatchBoundary extends Component<{ children: ReactNode }> {
  componentDidCatch() {}
  render() {
    return this.props.children;
  }
}

function ExplodingRootChild() {
  throw new Error('root child boom');
}

export function App() {
  return (
    <RootDidCatchBoundary>
      <ExplodingRootChild />
    </RootDidCatchBoundary>
  );
}
`);

  const preview = previewCommit(code, 'src/App.tsx', '', 'ios', true);
  assert.equal(preview.caughtErrors.length, 1);
  assert.equal(preview.caughtErrors[0].message, 'root child boom');
  assert.equal(preview.caughtErrors[0].boundary, 'RootDidCatchBoundary');

  assert.throws(
    () =>
      previewScreens(
        { root, baked: true },
        'ios',
        { react: { reactRootParams: () => null }, parseAst: () => null, postcss: null } as any,
        {
          js: code,
          css: '',
          chunks: [chunk],
          dev: false,
          lintTarget: { target: 'ios' },
          bundle: { errors: [] },
        } as any,
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /RootDidCatchBoundary/);
      assert.match(err.message, /root child boom/);
      return true;
    },
  );
});

test('excluded (bake: false) previews do not capture or emit first-frame baking warnings for caught errors', async () => {
  const { root, code, chunk } = await bundleOctaneApp(`
function BrokenChild() @{
  throw new Error('excluded render boom');
}

export function App() @{
  @try {
    <BrokenChild />
  } @catch (err) {
    <bake-text>{'Fallback: ' + err.message}</bake-text>
  }
}
`);

  const previews = previewScreens(
    { root, baked: false, excluded: true },
    'ios',
    { react: null, parseAst: () => null, postcss: null } as any,
    {
      js: code,
      css: '',
      chunks: [chunk],
      dev: false,
      lintTarget: { target: 'ios' },
      bundle: { errors: [] },
    } as any,
  );
  assert.deepEqual(previews.warnings, []);
  assert.deepEqual(previews.preview.caughtErrors, []);
});

test('formatCaughtError ignores framework/runtime frames and falls back to non-src app frames or entry', () => {
  const stack = [
    'Error: boom',
    '    at reconciler (app.js:10:1)',
    '    at core (app.js:20:1)',
    '    at gen (app.js:30:1)',
    '    at bundle (app.js:40:1)',
    '    at Widget (app.js:50:1)',
  ].join('\n');
  const map = new Map<number, { file: string; line: number; column: number }>([
    [10, { file: 'packages/react/src/native-reconciler.js', line: 100, column: 5 }],
    [20, { file: 'node_modules/react/index.js', line: 12, column: 3 }],
    [30, { file: '.bake/entry.tsx', line: 4, column: 1 }],
    [40, { file: 'app.js', line: 40, column: 1 }],
    [50, { file: 'app/Widget.tsx', line: 7, column: 9 }],
  ]);
  const msg = formatCaughtError({ message: 'boom', stack, boundary: 'AppBoundary' }, 'src/App.tsx', '', (line) =>
    map.get(line),
  );
  assert.equal(
    msg,
    'app/Widget.tsx:7:9: ErrorBoundary "AppBoundary" caught a render error during first-frame baking: boom',
  );

  // When only framework/runtime frames map, fall back to entry:1:1.
  const onlyRuntime = formatCaughtError(
    { message: 'boom', stack, boundary: 'AppBoundary' },
    'src/App.tsx',
    'home',
    (line) => (line < 50 ? map.get(line) : undefined),
  );
  assert.equal(
    onlyRuntime,
    'screen "home": src/App.tsx:1:1: ErrorBoundary "AppBoundary" caught a render error during first-frame baking: boom',
  );
});

test('a first render may read the color scheme, which it sees as light, and no other media query', async () => {
  const app = (body: string) =>
    bundleReactApp(`import { useColorScheme } from '@bake-native/react';\nexport function App() {\n  ${body}\n}\n`, {
      __BAKE_MATCH_MEDIA__: 'true',
    });
  const [hook, plain, wide, none] = await Promise.all([
    app('return <bake-container>{useColorScheme()}</bake-container>;'),
    app("return <bake-container>{String(matchMedia('( PREFERS-color-scheme:DARK )').matches)}</bake-container>;"),
    app("return <bake-container>{String(matchMedia('(min-width: 600px)').matches)}</bake-container>;"),
    app('return <bake-container>{String(typeof useColorScheme)}</bake-container>;'),
  ]);
  const text = (p: any): string => {
    const texts: string[] = [];
    const walk = (node: any) => (node.text && texts.push(node.text), node.children.forEach(walk));
    walk(p.mockBn._root);
    return texts.join('');
  };
  const bake = ({ code }: { code: string }) => previewCommit(code, 'src/App.tsx', '', 'ios', true);

  for (const [bundle, shown] of [
    [hook, 'light'],
    [plain, 'false'],
  ] as const) {
    const preview = bake(bundle);
    assert.equal(preview.reads, undefined, JSON.stringify(preview.reads));
    assert.equal(text(preview), shown);
    assert.equal(preview.mockBn._stats.readsColorScheme, true);
  }
  assert.deepEqual(
    bake(wide).reads?.map((read) => read.what),
    ["matchMedia('(min-width: 600px)').matches"],
  );
  assert.equal(bake(none).mockBn._stats.readsColorScheme, false);
});

/** The iOS bake of a React app, given the source of `src/App.tsx`. */
async function bakeReactApp(appSource: string) {
  const { root, code, chunk } = await bundleReactApp(appSource, { __BAKE_TARGET__: '"ios"' });
  return previewScreens(
    { root, baked: true },
    'ios',
    { react: { reactRootParams: () => null }, parseAst: () => null, postcss: null } as any,
    { js: code, css: '', chunks: [chunk], dev: false, lintTarget: { target: 'ios' }, bundle: { errors: [] } } as any,
  );
}

/** An app with a route `/`, which it opens, and a second route `/settings` that draws `Settings`. */
const withSettingsRoute = (settings: string, options = '') => `
import { createRouter, route, RouterProvider } from '@bake-native/react-router';
${settings}
const router = createRouter([
  route('/', { component: () => <bake-text>Home</bake-text> }),
  route('/settings', { component: Settings${options} }),
]);
export function App() {
  return <RouterProvider router={router} />;
}
`;

test('a Picker with a class in a Host stops the iOS build in the first frame of every baked screen, and only there', async () => {
  const picker = '<Picker class="wide" selectedValue="a"><Picker.Item value="a" label="A" /></Picker>';
  const component = (name: string, jsx: string) =>
    `import { Host, Picker } from '@bake-native/react/ui';\nexport function ${name}() { return ${jsx}; }\n`;
  const refused =
    /First-screen bake failed for ios[^]*src\/App\.tsx:[^]*`class` on `<Picker>` inside a Host does nothing on ios/;
  await assert.rejects(bakeReactApp(component('App', `<Host>${picker}</Host>`)), refused);
  assert.equal((await bakeReactApp(component('App', picker))).preview.hasCommit, true);

  const settings = component('Settings', `<Host>${picker}</Host>`);
  await assert.rejects(bakeReactApp(withSettingsRoute(settings)), (error: Error) => {
    assert.match(error.message, refused);
    assert.match(error.message, /screen "\/settings"/);
    return true;
  });
  const unbaked = await bakeReactApp(withSettingsRoute(settings, ', bake: false'));
  assert.deepEqual([...unbaked.screenPreviews.keys()], ['/']);
});

test('useWindowDimensions stops the build in the first frame of every baked screen, and not with bake: false', async () => {
  const settings = `import { useWindowDimensions } from '@bake-native/react';
function Settings() { return <bake-text>{String(useWindowDimensions().width)}</bake-text>; }`;
  await assert.rejects(bakeReactApp(withSettingsRoute(settings)), (error: any) => {
    assert.deepEqual(
      error.errors.map((e: any) => [e.rule, e.loc.file]),
      [['first-screen-read', 'src/App.tsx']],
    );
    return true;
  });
  const unbaked = await bakeReactApp(withSettingsRoute(settings, ', bake: false'));
  assert.deepEqual([...unbaked.screenPreviews.keys()], ['/']);
});
