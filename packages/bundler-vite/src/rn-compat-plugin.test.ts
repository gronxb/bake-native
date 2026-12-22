import assert from 'node:assert/strict';
import type { Rolldown } from 'vite';
import { describe, test } from 'vitest';
import { checkRnCompatImports, createViteTools, rnCompatPlugin } from './index.ts';

const enabled = { reactNativeCompat: true };
const id = '/src/App.tsx';
const tier1 = "import { View, Text, SectionList, Animated, StyleSheet, Appearance, StatusBar } from 'react-native';";

describe('checkRnCompatImports', () => {
  test('checks removed keyboard calls before bundling both renderers', () => {
    for (const file of ['app.tsx', 'app.tsrx']) {
      const code = "import { Keyboard as K } from '@bake-native/core'; K.setAvoidanceMode('auto')";
      assert.equal(checkRnCompatImports(code, file, enabled).diagnostics[0]?.code, 'keyboard-avoidance-removed');
    }
  });

  test('allows Tier 1 names, original names behind local aliases, and named re-exports', () => {
    for (const code of [
      tier1 + 'export const App = () => <View />;',
      "import { View as NativeModules } from 'react-native';",
      "export { Text as Label, View as default } from 'react-native';",
      "import { type ViewProps, View } from 'react-native';",
    ]) {
      assert.deepEqual(checkRnCompatImports(code, id, enabled), { diagnostics: [], shouldAlias: true });
    }
  });

  test('collects rejected source names in order, including renamed re-exports', () => {
    const code = [
      "export { UIManager as Text } from 'react-native';",
      "import { View, NativeModules as Safe, UIManager } from 'react-native';",
    ].join('\n');
    const { diagnostics, shouldAlias } = checkRnCompatImports(code, id, enabled);
    assert.equal(shouldAlias, false);
    assert.deepEqual(
      diagnostics.map((issue) => issue.rejectedSymbols),
      [['UIManager'], ['NativeModules', 'UIManager']],
    );
    assert.equal(diagnostics[1].code, 'rn-compat-unsupported-symbol');
    assert.equal(diagnostics[1].message, 'Unsupported react-native imports: NativeModules, UIManager');
    assert.match(diagnostics[1].instead, /Tier 1 named imports/);
  });

  test('ignores erased types, comments, strings and unrelated dependencies', () => {
    const code = `
      import type { ViewProps } from 'react-native';
      export type { TextProps } from 'react-native';
      import { View } from '@bake-native/react';
      export { default as React } from 'react';
      // import RN from 'react-native';
      const example = "export * from 'react-native'";
    `;
    assert.deepEqual(checkRnCompatImports(code, id, { reactNativeCompat: false }), {
      diagnostics: [],
      shouldAlias: false,
    });
  });

  test('rejects namespace, default and wildcard access', () => {
    for (const clause of [
      'import * as RN',
      'import RN',
      'import RN, { View }',
      'import { default as RN }',
      'export *',
      'export * as RN',
      'export { default as RN }',
    ]) {
      const result = checkRnCompatImports(`${clause} from 'react-native';`, id, enabled);
      assert.equal(result.diagnostics[0].code, 'rn-compat-namespace', clause);
      assert.match(result.diagnostics[0].instead, /Use named imports/);
    }
  });

  test('uses decoded module names and ignores a local export without a source', () => {
    const code = String.raw`import { UIManager as Manager } from 'react\u002dnative'; export { Manager };`;
    const { diagnostics } = checkRnCompatImports(code, id, enabled);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].source, 'react-native');
    assert.equal(diagnostics[0].start, code.indexOf("'"));
    assert.deepEqual(diagnostics[0].rejectedSymbols, ['UIManager']);
  });
});

describe('rnCompatPlugin', () => {
  const context = {
    error(issue: { message: string }): never {
      throw new Error(issue.message);
    },
  } as unknown as Rolldown.TransformPluginContext;
  function hooks(options?: { reactNativeCompat: boolean }) {
    const { resolveId, transform } = rnCompatPlugin(options);
    assert.ok(typeof resolveId === 'function' && typeof transform === 'function');
    return {
      resolveId: (source: string, importer: string) =>
        Promise.resolve(resolveId.call(context, source, importer, { isEntry: false })),
      transform: (code: string, file: string) => transform.call(context, code, file, { moduleType: 'js' }),
    };
  }
  test('only redirects the bare package to the compatibility module', async () => {
    const plugin = hooks(enabled);
    assert.equal(plugin.transform(tier1, id), null);
    assert.equal(await plugin.resolveId('react-native', id), '\0bake:react-native-compat');
    for (const name of ['@bake-native/react', 'react', './react-native', 'react-native-other']) {
      assert.equal(await plugin.resolveId(name, id), null);
    }
  });

  test('checks application modules before Vite removes unused imports', () => {
    const plugin = hooks(enabled);
    const code = "import { NativeModules } from 'react-native';";
    for (const ext of ['ts', 'tsx', 'js', 'jsx', 'mjs', 'tsx?import']) {
      assert.throws(() => plugin.transform(code, `/app/index.${ext}`), /rn-compat-unsupported-symbol.*NativeModules/);
    }
    for (const path of ['/node_modules/lib/index.js', 'C:\\app\\node_modules\\lib\\index.ts', '/app/style.css']) {
      assert.equal(plugin.transform(code, path), null);
    }
  });

  for (const [source, error] of [
    ['react-native/Libraries/Utilities/Platform', /rn-compat-subpath.*Libraries.*public named imports/],
    ['react-native-reanimated', /rn-compat-third-party.*react-native-reanimated.*Use Animated/],
    ['expo-camera', /rn-compat-third-party.*expo-camera.*registry module/],
    ['@gorhom/bottom-sheet', /rn-compat-third-party.*Modal and Animated/],
  ] as const) {
    test(`rejects ${source} with compiler guidance in both hooks`, async () => {
      const plugin = hooks(enabled);
      assert.throws(() => plugin.transform(`import Animated from '${source}';`, id), error);
      await assert.rejects(plugin.resolveId(source, id), error);
    });
  }

  test('fails closed by default and when explicitly disabled', async () => {
    for (const plugin of [hooks(), hooks({ reactNativeCompat: false })]) {
      const error = /rn-compat-disabled.*Enable reactNativeCompat: true/;
      assert.throws(() => plugin.transform(tier1, id), error);
      await assert.rejects(plugin.resolveId('react-native', id), error);
    }
  });
});

async function build(code: string, options = {}) {
  const { defineConfig } = await import(new URL('../../cli/src/config.ts', import.meta.url).href);
  const vite = { define: { __BAKE_TARGET__: '"android"', 'process.env.NODE_ENV': '"production"' } };
  const config = defineConfig({ vite, ...options });
  assert.deepEqual(config.vite.define, vite.define);
  const tools = await createViteTools(config.vite);
  const [result] = await tools.build({
    logLevel: 'silent',
    plugins: [
      {
        name: 'fixture',
        enforce: 'pre',
        resolveId(source) {
          if (source.endsWith('entry.ts')) return 'entry.ts';
        },
        load(source) {
          if (source === 'entry.ts') return code;
        },
      },
    ],
    build: { write: false, lib: { entry: 'entry.ts', formats: ['es'] } },
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.output[0].code).toString('base64'));
}

test('defineConfig forwards the policy to Vite before tree shaking and preserves user options', async () => {
  const { defineConfig } = await import(new URL('../../cli/src/config.ts', import.meta.url).href);
  assert.throws(() => defineConfig({ reactNativeCompat: 'false' }), /must be a boolean/);
  await assert.rejects(build("export { View } from 'react-native';"), /rn-compat-disabled/);
  await assert.rejects(
    build("import { FlatList } from 'react-native';", enabled),
    /rn-compat-unsupported-symbol.*FlatList/,
  );
  await assert.rejects(build("import { UIManager } from 'react-native';", enabled), /rn-compat-unsupported-symbol/);
});

test('only the react-native alias supplies author styles to components and native JSX host calls', async () => {
  const app = await build(
    `
    export { View as Direct, StyleSheet as DirectSheet } from '@bake-native/react';
    export { View, Text, Image, SafeAreaView, Pressable, StyleSheet } from 'react-native';
  `,
    enabled,
  );
  const defaults = {
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
    alignContent: 'flex-start',
    borderWidth: 0,
    borderStyle: 'solid',
    borderColor: '#000000',
  };
  assert.equal(app.StyleSheet, app.DirectSheet);
  assert.equal(app.Direct({}).props.style, undefined);
  assert.equal(app.Direct.$$bakeAsWritten({}).style, undefined);
  // Plain non-compat View with borderWidth alone does NOT inject borderStyle: 'solid'.
  assert.deepEqual(app.Direct({ style: { borderWidth: 4 } }).props.style, { borderWidth: 4 });
  assert.equal(app.Direct.$$bakeHost({ style: { borderWidth: 4 } }).style.borderStyle, undefined);
  for (const Component of [app.View, app.Text, app.Image, app.SafeAreaView, app.Pressable]) {
    const props = Component === app.Image ? { source: { uri: 'image.png' } } : {};
    const element = Component(props);
    assert.deepEqual(element.props.style, defaults);
    const host = Component.$$bakeHost(props);
    for (const [key, value] of Object.entries(defaults)) assert.equal(host.style[key], value);
    assert.equal(Component.$$bakeHost({ ...props, style: { flexShrink: 1 } }).style.flexShrink, 1);
    const withBorder = Component.$$bakeHost({ ...props, style: { borderWidth: 4 } }).style;
    assert.equal(withBorder.borderWidth, 4);
    assert.equal(withBorder.borderStyle, 'solid');
    assert.equal(withBorder.borderColor, '#000000');
  }
  const divider = app.View.$$bakeHost({ style: { borderBottomWidth: 1, borderBottomColor: '#cbd5e1' } }).style;
  assert.equal(divider.borderWidth, 0);
  assert.equal(divider.borderStyle, 'solid');
  assert.equal(divider.borderBottomWidth, 1);
  assert.equal(divider.borderBottomColor, '#cbd5e1');
  const style = [{ flexShrink: 1 }, [false, { minWidth: 12 }]];
  const view = app.View({ style, children: 'hello' });
  assert.equal(view.type, app.Direct);
  assert.deepEqual(view.props.style, [defaults, style]);
  assert.deepEqual(view.type(view.props).props.style, { ...defaults, flexShrink: 1, minWidth: 12 });
  for (const Component of [app.View, app.Text]) {
    assert.deepEqual(Component.$$bakeAsWritten({ style: { flexShrink: 1 } }).style, { ...defaults, flexShrink: 1 });
  }
  const button = app.Pressable({ style: ({ pressed }: { pressed: boolean }) => pressed && { minHeight: 32 } });
  assert.deepEqual(button.props.style({ pressed: false }), defaults);
  assert.deepEqual(button.props.style({ pressed: true }), [defaults, { minHeight: 32 }]);
});
