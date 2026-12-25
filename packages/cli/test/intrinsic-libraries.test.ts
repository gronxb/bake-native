import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { build, optimizeDeps, resolveConfig } from 'vite';
import { buildNativeBundle } from '@bake-native/bundler-vite';
import { lowerViews } from '../../react/compiler/intrinsics.ts';
import { lowerViews as octaneViews } from '../../octane/compiler/lower-views.ts';
import { builtInViews } from '../src/build-plugins.ts';
import { libraryIntrinsics } from '../src/intrinsic-libraries.ts';

function fixture(fields: object) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bake-library-')));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  // Neither the app nor its renderer is an ancestor of the library in the store.
  const root = join(dir, 'app');
  const lib = join(dir, 'store/node_modules/widget');
  mkdirSync(lib, { recursive: true });
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  symlinkSync(lib, join(root, 'node_modules/widget'), 'junction');
  writeFileSync(join(lib, 'package.json'), JSON.stringify({ name: 'widget', ...fields }));
  return { root, lib };
}

test('rejects incompatible and malformed contract ranges with the library name', () => {
  for (const intrinsics of ['^2', 'invalid', '^01', '1.0.0-', '1.0.0-rc.1', '', 1, undefined]) {
    const { root, lib } = fixture({ exports: { 'bake-react': './box.jsx' }, bakeNative: { intrinsics } });
    const transform = builtInViews('ios', lowerViews, { root, renderer: 'react' }, true).transform.handler;
    assert.throws(
      () => transform('export const Box = () => <view/>', join(lib, 'box.jsx')),
      /widget.*bakeNative.intrinsics.*1\.0\.0/,
    );
  }
});

test('renderer peers opt in to their own tags, leaving ordinary JSX alone', () => {
  const { root, lib } = fixture({ peerDependencies: { '@bake-native/react': '^0.12' } });
  const jsx = 'export const Box = () => <view/>';
  const react = builtInViews('web', lowerViews, { root, renderer: 'react' }, true).transform.handler;
  assert.match(react(jsx, join(lib, 'box.jsx'))!.code, /<View/);
  const other = fixture({ peerDependencies: { '@bake-native/octane': '^0.12' } });
  assert.throws(() => react(jsx, join(other.lib, 'box.jsx')), /"widget".*"@bake-native\/react"/);
  assert.equal(react('export const Box = () => <div/>', join(other.lib, 'box.jsx')), null);
  const octane = builtInViews('web', octaneViews, { root: other.root, renderer: 'octane' }).transform.handler;
  assert.match(octane('export function Box() @{ <view/> }', join(other.lib, 'box.tsrx'))!.code, /<div/);
});

test('a library peer must match the selected renderer by name', () => {
  const { lib } = fixture({ peerDependencies: { '@bake-native/example': '^1' } });
  const file = join(lib, 'box.tsx');
  assert.equal(libraryIntrinsics(file, 'example'), true);
  assert.equal(libraryIntrinsics(file, 'react'), false);
});

function reactLibrary() {
  const { root, lib } = fixture({
    exports: { '.': { 'bake-react': './box.jsx', default: './fallback.js' } },
    bakeNative: { intrinsics: '^1' },
    peerDependencies: { react: '^19' },
  });
  for (const name of ['react', 'react-dom', '@bake-native/react']) {
    const path = join(root, 'node_modules', name);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(dirname(fileURLToPath(import.meta.resolve(name + '/package.json'))), path, 'junction');
  }
  writeFileSync(
    join(lib, 'box.jsx'),
    "import label from 'label'; export const Box = () => <view><text>{label()}</text></view>",
  );
  writeFileSync(join(lib, 'fallback.js'), "export const Box = () => 'wrong entry'");
  const cjs = join(lib, 'node_modules/label');
  mkdirSync(cjs, { recursive: true });
  writeFileSync(join(cjs, 'index.js'), "module.exports = () => 'From CommonJS'");
  return root;
}

test('native builds select the JSX export and resolve its primitives from the app', async () => {
  const root = reactLibrary();
  const entryFile = join(root, 'entry.js');
  writeFileSync(
    entryFile,
    `import { Box } from 'widget';
    import { View } from '@bake-native/react';
    export const matches = Box().type === View;`,
  );
  const output = await buildNativeBundle(build, {
    root,
    entryFile,
    rendererEntry: '@bake-native/react/renderer',
    target: 'ios',
    isReact: true,
    hmr: false,
    plugins: [builtInViews('ios', lowerViews, { root, renderer: 'react' }, true)],
    define: { __BAKE_TARGET__: '"ios"', 'process.env.NODE_ENV': '"production"' },
  });
  const app = output.find((o) => o.fileName === 'app.js');
  assert.ok(app?.type === 'chunk');
  const path = join(root, 'app.cjs');
  writeFileSync(path, app.code);
  assert.equal((await import(pathToFileURL(path).href)).default.matches, true);
});

test('dev prebundles preserved JSX and its nested CommonJS dependency into real React DOM', async () => {
  const root = reactLibrary();
  const config = await resolveConfig(
    {
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [builtInViews('web', lowerViews, { root, renderer: 'react' }, true)],
      optimizeDeps: { include: ['widget', 'react-dom/server.browser'], entries: [] },
    },
    'serve',
  );
  assert.equal(config.resolve.conditions[0], 'bake-react');
  const { optimized } = await optimizeDeps(config, true);
  const load = (name: string) => import(pathToFileURL(optimized[name].file).href);
  const { Box } = await load('widget');
  const { renderToStaticMarkup } = await load('react-dom/server.browser');
  const html = renderToStaticMarkup(Box());
  assert.match(html, /<div.*<span.*>From CommonJS<\/span><\/div>/);
  assert.doesNotMatch(html, /<view\b/);
});
