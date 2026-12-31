import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, vi } from 'vitest';
import { parseAst } from 'vite';
import { parseSync } from 'bake-native/compiler';
import { compile } from 'octane/compiler';
import { globalIssues, markupIssues } from '../../compiler/src/index.ts';
import { createMockHost, createSignalSession, STYLE_KEY, TAG_ID } from '@bake-native/core/host';
import { lowerViews } from '../compiler/lower-views.ts';
import { compileNative, buildNativeTemplates, loadPrimitives, primitiveModule } from '../test/native-templates.ts';
import { createTestRoot } from '../test/host-commands.js';
import { buildFlags } from '../../core/test/build-flags.ts';
import { octaneRenderer } from './octane-renderer.js';
import { pressableChildren } from './pressable-children.js';
import { StyleSheet, mapRole, octaneStyle, wrapNativeLayoutHandler, wrapPressHandler } from './style.js';
import { Alert, AppState, Dimensions, Linking, PixelRatio, Platform, Share } from '@bake-native/core';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

test('Pressable preserves compiled children and passes press state to render props', () => {
  const block = Object.assign(() => assert.fail('only Octane may invoke this block'), {
    [Symbol.for('octane.childrenBlock')]: true,
  });
  assert.equal(pressableChildren(block, true), block);
  assert.equal(
    pressableChildren(({ pressed }) => pressed, false),
    false,
  );
  assert.equal(
    pressableChildren(({ pressed }) => pressed, true),
    true,
  );
  assert.equal(pressableChildren('label', true), 'label');
});

function collectExportNames(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  const parsed = parseSync(file, readFileSync(file, 'utf8'));
  assert.equal(parsed.errors.length, 0, `${file} failed to parse`);
  const names = new Set<string>();
  for (const { entries } of parsed.module.staticExports) {
    for (const entry of entries) {
      if (entry.exportName.kind === 'Name') names.add(entry.exportName.name);
      if (entry.importName.kind === 'AllButDefault') {
        const spec = entry.moduleRequest.value;
        if (spec === '@bake-native/core') {
          const coreFile = file.endsWith('.d.ts')
            ? join(repo, 'packages/core/src/index.d.ts')
            : join(repo, 'packages/core/src/index.js');
          for (const n of collectExportNames(coreFile, seen)) names.add(n);
        }
      }
    }
  }
  return [...names].sort();
}

test('React and Octane share the primitive surface with only the React Tier 1 additions and no ./rn subpath', () => {
  const reactPkg = JSON.parse(readFileSync(join(repo, 'packages/react/package.json'), 'utf8'));
  const octanePkg = JSON.parse(readFileSync(join(repo, 'packages/octane/package.json'), 'utf8'));

  assert.equal(reactPkg.exports['./rn'], undefined, '@bake-native/react must not expose ./rn subpath');
  assert.equal(octanePkg.exports['./rn'], undefined, '@bake-native/octane must not expose ./rn subpath');

  const reactRuntime = collectExportNames(join(repo, 'packages/react/src/index.js'));
  const octaneRuntime = collectExportNames(join(repo, 'packages/octane/src/index.js'));
  const reactTier1 = ['Animated', 'Appearance', 'SectionList', 'StatusBar', 'useColorScheme'];
  assert.deepEqual(reactRuntime, [...octaneRuntime, ...reactTier1].sort());

  const reactTypes = collectExportNames(join(repo, 'packages/react/src/index.d.ts'));
  const octaneTypes = collectExportNames(join(repo, 'packages/octane/src/index.d.ts'));
  assert.deepEqual(octaneTypes, reactTypes, '@bake-native/octane and @bake-native/react type roots must match');

  assert.deepEqual(
    octaneRuntime.filter((name) => name.endsWith('List')),
    ['List'],
  );
  assert.deepEqual(
    reactRuntime.filter((name) => name.endsWith('List')),
    ['List', 'SectionList'],
  );

  for (const name of [
    'View',
    'SafeAreaView',
    'Text',
    'Image',
    'ImageBackground',
    'Pressable',
    'TouchableOpacity',
    'TouchableHighlight',
    'ScrollView',
    'List',
    'TextInput',
    'Switch',
    'ActivityIndicator',
    'Modal',
    'Chart',
    'CustomView',
    'StyleSheet',
    'Platform',
    'Dimensions',
    'PixelRatio',
    'useWindowDimensions',
    'Linking',
    'Share',
    'Alert',
    'AppState',
    'useAlert',
    'useAppState',
  ]) {
    assert.ok(octaneRuntime.includes(name), `missing ${name} from @bake-native/octane root`);
    assert.ok(reactRuntime.includes(name), `missing ${name} from @bake-native/react root`);
  }
});

test('Octane StyleSheet and octaneStyle support RN style objects, conditional arrays, shorthands, and CSS passthrough', () => {
  const styles = StyleSheet.create({
    card: {
      flex: 1,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: '#e5e7eb',
    },
    title: {
      fontSize: 18,
      lineHeight: 24,
      fontFamily: 'System',
      textAlign: 'auto',
      textDecorationLine: 'underline',
    },
    active: {
      backgroundColor: '#111827',
    },
  });

  assert.ok(Object.isFrozen(styles.card));
  assert.equal(StyleSheet.absoluteFillObject.position, 'absolute');
  assert.ok(StyleSheet.hairlineWidth > 0 && StyleSheet.hairlineWidth <= 1);

  const flat = StyleSheet.flatten([styles.card, false, null, styles.active]);
  assert.equal(flat.paddingHorizontal, 16);
  assert.equal(flat.backgroundColor, '#111827');

  const normalized = octaneStyle([styles.card, false, null, styles.active]);
  assert.equal(normalized.flexGrow, 1);
  assert.equal(normalized.flexShrink, 1);
  assert.equal(normalized.flexBasis, 0);
  assert.equal(normalized.paddingLeft, 16);
  assert.equal(normalized.paddingRight, 16);
  assert.equal(normalized.paddingTop, 12);
  assert.equal(normalized.paddingBottom, 12);
  assert.equal(normalized.backgroundColor, '#111827');

  // A component's per-edge defaults lose to any padding the
  // app sets, as in React: the defaults are not the app's own, more specific edges.
  const edgeDefaults = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
  const axes = octaneStyle({ paddingVertical: 14, paddingHorizontal: 20 }, edgeDefaults);
  assert.deepEqual([axes.paddingTop, axes.paddingRight, axes.paddingBottom, axes.paddingLeft], [14, 20, 14, 20]);
  const all = octaneStyle({ padding: 10, paddingTop: 4 }, edgeDefaults);
  assert.deepEqual([all.paddingTop, all.paddingRight, all.paddingBottom, all.paddingLeft], [4, 10, 10, 10]);
  assert.equal(octaneStyle({ paddingLeft: 6 }, edgeDefaults).paddingTop, 0);

  const normalizedText = octaneStyle(styles.title);
  assert.equal(normalizedText.fontSize, '1.125rem');
  assert.equal(normalizedText.lineHeight, '1.5rem');
  assert.equal(normalizedText.fontFamily, 'system-ui');
  assert.equal(normalizedText.textAlign, 'start');
  assert.equal(normalizedText.textDecoration, 'underline');

  // Existing Octane CSS objects (e.g. `background`, `'40px'`) pass through untouched
  const cssObj = { width: '40px', background: '#ef4444' };
  assert.equal(octaneStyle(cssObj), cssObj);
  assert.equal(octaneStyle('color: red'), 'color: red');

  // Helper checks
  assert.equal(mapRole('header'), 'heading');
  assert.equal(mapRole('button'), 'button');
  let pressed = 0;
  const pressFn = wrapPressHandler((e) => {
    assert.equal(e.type, 'press');
    pressed++;
  }, false);
  pressFn?.({ offsetX: 4, offsetY: 8 });
  assert.equal(pressed, 1);
  assert.equal(
    wrapPressHandler(() => {}, true),
    undefined,
  );

  let layout = null;
  const layoutFn = wrapNativeLayoutHandler((e) => {
    layout = e;
  });
  layoutFn?.({ x: 10, y: 20, width: 300, height: 120, target: 7 });
  assert.deepEqual(layout, {
    type: 'layout',
    nativeEvent: { layout: { x: 10, y: 20, width: 300, height: 120 }, target: 7 },
  });

  // Shared RN platform APIs
  assert.ok(['ios', 'android', 'macos', 'windows', 'web'].includes(Platform.OS));
  assert.ok(Dimensions.get('window').width > 0);
  assert.ok(PixelRatio.get() > 0);
  assert.equal(Share.sharedAction, 'sharedAction');
  assert.equal(AppState.currentState, 'active');
  assert.equal(typeof Linking.openURL, 'function');
  assert.equal(typeof Alert.alert, 'function');
});

test('Octane screen importing RN primitives from @bake-native/octane builds cleanly for web', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-octane-primitives-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'octane-primitives', private: true, type: 'module' }),
    );
    writeFileSync(
      join(dir, 'src/App.tsrx'),
      `import { useState } from 'octane';
import {
  ActivityIndicator,
  Chart,
  CustomView,
  Dimensions,
  Image,
  ImageBackground,
  List,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableHighlight,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from '@bake-native/octane';

const ITEMS = [{ id: '1', label: 'BTC' }, { id: '2', label: 'ETH' }];

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#ffffff' },
  title: { fontSize: 18, fontWeight: '700', color: '#111827' },
  btn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: '#111827' },
  btnPressed: { opacity: 0.7 },
});

export function App() @{
  const [count, setCount] = useState(0);
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [open, setOpen] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  const dims = useWindowDimensions();

  <SafeAreaView style={styles.root}>
    <View style={[styles.root, boxWidth > 0 && { opacity: 1 }]} onLayout={(e) => setBoxWidth(e.nativeEvent.layout.width)}>
      <Text style={styles.title} numberOfLines={1}>Octane RN ({Platform.OS}, {Math.round(dims.width)}dp, {Dimensions.get('window').height})</Text>
      <ImageBackground source={{ uri: 'https://example.com/bg.png' }} style={{ height: 60 }}>
        <Text>Overlay</Text>
      </ImageBackground>
      <Image source={{ uri: 'https://example.com/icon.png' }} resizeMode="contain" style={{ width: 24, height: 24 }} />
      <Pressable style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]} onPress={() => setCount(count + 1)}>
        <Text>{'Count: ' + count}</Text>
      </Pressable>
      <TouchableOpacity onPress={() => setOpen(true)}><Text>Open</Text></TouchableOpacity>
      <TouchableHighlight onPress={() => setOpen(false)}><Text>Close</Text></TouchableHighlight>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search" />
      <Switch value={enabled} onValueChange={setEnabled} />
      <ActivityIndicator size="small" />
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
        <Chart points={[1, 2, 3]} lineColor="#16a34a" style={{ width: 80, height: 24 }} />
        <CustomView style={{ width: 20, height: 20 }} />
      </ScrollView>
      <List data={ITEMS} itemHeight={40} renderItem={({ item }) => <Text>{item.label}</Text>} />
      <Modal visible={open} transparent onRequestClose={() => setOpen(false)}>
        <Text>Modal</Text>
      </Modal>
    </View>
  </SafeAreaView>
}
`,
    );
    let out = '';
    try {
      out = execFileSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'web', '--json'], {
        encoding: 'utf8',
      });
    } catch (e: any) {
      assert.fail(`bake build failed:\nSTDOUT:\n${e.stdout}\nSTDERR:\n${e.stderr}`);
    }
    const result = JSON.parse(out);
    assert.equal(result.targets.web.ok, true, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('importing removed @bake-native/react/rn subpath fails closed with a migration message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-removed-rn-subpath-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'removed-rn', private: true, type: 'module' }));
    writeFileSync(
      join(dir, 'src/App.tsx'),
      `import { Text, View } from '@bake-native/react/rn';
export function App() {
  return <View><Text>Hi</Text></View>;
}
`,
    );
    let stderr = '';
    let stdout = '';
    try {
      execFileSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'web', '--json'], {
        encoding: 'utf8',
      });
      assert.fail('expected build to fail on @bake-native/react/rn import');
    } catch (e: any) {
      stdout = String(e.stdout ?? '');
      stderr = String(e.stderr ?? '');
    }
    const combined = stdout + stderr;
    assert.match(combined, /react-rn-subpath-removed/);
    assert.match(combined, /@bake-native\/react/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Octane RN components mount directly onto Signal Engine native host tags (bake-scroll, bake-spinner, bake-switch, bake-modal, Pressable, onLayout)', async () => {
  Object.assign(globalThis, buildFlags());
  const bn = (globalThis.__bn = createMockHost());
  const { mount } = await import('./renderer.js');

  const source = `import { useState } from 'octane';
    export const events = [];
    export function App() @{
      const [count, setCount] = useState(0);
      <bake-container style={{ flexGrow: 1, paddingLeft: 16 }} onParentLayout={(e) => events.push(['layout', e.width])}>
        <bake-scroll style={{ flexGrow: 1 }}>
          <bake-container role="button" onClick={() => { events.push(['press', count]); setCount(count + 1); }}>
            <bake-text>{'Count:' + count}</bake-text>
          </bake-container>
          <bake-spinner role="progressbar" style={{ width: 20, height: 20 }} />
          <bake-switch value={true} checked={true} />
          <bake-textinput placeholder="Search" />
          <bake-modal open={true} visible={true}><bake-text>Dialog</bake-text></bake-modal>
        </bake-scroll>
      </bake-container>
    }`;
  const { code } = compile(source, 'octane-native.tsrx', {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      target: 'universal',
      text: 'host',
      module: 'bake:renderer',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
  const linked = code
    .replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'octane'", JSON.stringify(import.meta.resolve('octane/universal/native')));
  const { App, events } = await import('data:text/javascript,' + encodeURIComponent(linked));
  const flush = () => new Promise((r) => setImmediate(r));

  mount(App);
  await flush();

  const root = bn._root.children[0];
  assert.equal(root.kind, TAG_ID.View);
  assert.equal(root.styles.get(STYLE_KEY.paddingLeft).value, 16);

  const scroll = root.children[0];
  assert.equal(scroll.kind, TAG_ID.ScrollView);
  const [btn, spinner, sw, input, modal] = scroll.children;
  assert.equal(btn.kind, TAG_ID.View);
  assert.equal(btn.attrs.get('role'), 'button');
  assert.equal(spinner.kind, TAG_ID.ActivityIndicator);
  assert.equal(sw.kind, TAG_ID.Switch);
  assert.equal(input.kind, TAG_ID.TextInput);
  assert.equal(modal.kind, TAG_ID.Modal);
  assert.equal(modal.modalOpen, true);

  // Press updates count text in place
  globalThis.__bnDispatch(bn.key(btn), 'press', 0);
  await flush();
  assert.deepEqual(events[0], ['press', 0]);
  assert.equal(btn.children[0].text, 'Count:1');
});

const nativeTargets = ['ios', 'android', 'mac', 'windows'] as const;
test('Octane List passes native fail-closed checks (including element-scroll-write) across all native targets', async () => {
  for (const target of nativeTargets) {
    const scripts = await buildNativeTemplates(target, ['list']);
    assert.equal(scripts.length, 1);
    const [jsChunk] = scripts;
    const ast = parseAst(jsChunk.code);
    const markup = markupIssues(ast, target, { code: jsChunk.code });
    assert.deepEqual(
      markup.issues,
      [],
      `unexpected markup fail-closed issues on ${target}: ${JSON.stringify(markup.issues)}`,
    );
    const globals = globalIssues(ast);
    assert.deepEqual(globals, [], `unexpected global fail-closed issues on ${target}: ${JSON.stringify(globals)}`);
  }
});

test('Octane native components only mount supported elements on each target', async () => {
  for (const target of nativeTargets) {
    const scripts = await buildNativeTemplates(target, [
      'components',
      'keyboard',
      'screen-stack',
      'web-view',
      'ui/header',
      // As ui/header.tsrx and ui/tab-bar.tsrx pick them.
      ...(target === 'ios' || target === 'android'
        ? ['ui/native-header', 'ui/native-tab-bar']
        : ['ui/css-header', 'ui/css-tab-bar']),
      'ui/slider',
      'ui/elements',
    ]);
    for (const { code } of scripts) {
      // The compiler distinguishes reachable templates from unused web plans.
      const { issues } = markupIssues(parseAst(code), target, { code });
      assert.deepEqual(
        issues.filter(
          (issue) => issue.id.startsWith('element-') || issue.id === 'markup-spread' || issue.id === 'event-target',
        ),
        [],
      );
    }
  }
});

const eventNames = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onPointerEnter',
  'onPointerLeave',
  'onAnimationStart',
  'onAnimationEnd',
  'onTransitionEnd',
  'onScroll',
  'onWheel',
  'onKeyDown',
  'onKeyUp',
  'onFocus',
  'onBlur',
  'onClick',
];
const className = 'flex-row p-4 bg-blue-500';
const attrs = {
  id: 'item',
  tabIndex: 0,
  role: 'tab',
  'aria-controls': 'panel',
  'aria-labelledby': 'title',
  'aria-orientation': 'vertical',
  'aria-hidden': 'false',
  'aria-activedescendant': 'child',
  'data-state': 'open',
  'data-testid': 'tab',
  'data-side': 'left',
};

for (const [name, tag, component, attrs] of [
  ['static pressable', 'pressable', 'Pressable', 'class="action"'],
  ['dynamic pressable', 'pressable', 'Pressable', 'class={props.cls} onPress={props.press}'],
  ['pressable ref', 'pressable', 'Pressable', 'ref={props.ref}'],
  ['pressable spread', 'pressable', 'Pressable', '{...props.rest}'],
  ['list', 'list', 'List', 'data={["row"]} itemHeight={40} renderItem={({item}) => item}'],
  ['svg with a title', 'svg', 'Svg', 'width="32"'],
]) {
  test(name + ' emits identical lowered source, Octane code and native host commands', async () => {
    const file = '/app/src/App.tsrx';
    const lower = (name: string) => {
      const child = tag === 'svg' ? '<title>Title</title>' : '';
      const source = `export function App(props) @{ <${name} ${attrs}>${child}</${name}> }`;
      return lowerViews(source, file, 'ios')?.code ?? source;
    };
    const a = lower(tag);
    const b = lower(component);
    assert.equal(a, b);
    const code = compileNative(a, file).code;
    const other = compileNative(b, file).code;
    assert.equal(code, other);
    const primitives = tag === 'svg' ? '' : await primitiveModule('ios', tag === 'list' ? 'list' : 'components');
    // Each root allocates its own listener ID range. Isolate mounts to compare even those IDs verbatim.
    function render(js: string) {
      const linked = js
        .replaceAll('bake:renderer', import.meta.resolve('octane/universal/native'))
        .replaceAll('@bake-native/octane', primitives);
      return execFileSync(process.execPath, ['--input-type=module'], {
        cwd: here,
        input: `
          import assert from 'node:assert/strict';
          import { serialize } from 'node:v8';
          import { createTestRoot } from '../test/host-commands.js';
import { octaneRenderer } from './octane-renderer.js';
          ${linked}
          const { root, commands } = createTestRoot();
          const ref = { current: null };
          root.render(App, { cls: 'dynamic', press() {}, ref, rest: { class: 'spread' } });
          assert.ok(commands.some(c => c.op === 'create'));
          if (${attrs.startsWith('ref=')}) assert.ok(ref.current);
          if (${name === 'dynamic pressable'}) {
            root.render(App, { cls: 'updated', press() {} });
            assert.ok(commands.some(c => c.op === 'update'));
          }
          process.stdout.write(serialize(commands));
          root.unmount();
        `,
      });
    }
    assert.deepEqual(render(code), render(other));
  });
}

for (const target of ['windows', 'web']) {
  test(target + ' TextInput keeps the sizing class alongside app classes', async () => {
    const { TextInput } = await loadPrimitives(target, 'components');
    for (const multiline of [false, true]) {
      const { commands, root } = createTestRoot();
      try {
        root.render(TextInput, { multiline, class: 'field' });
        const host = commands.find((c) => c.op === 'create').props;
        assert.equal(host.class ?? host.className, 'bake-textinput field');
      } finally {
        root.unmount();
      }
    }
  });

  test(target + ' ScrollView leaves flex-shrink to author CSS unless supplied in style', async () => {
    const { ScrollView } = await loadPrimitives(target, 'components');
    for (const style of [undefined, { flexShrink: 0 }, { boxSizing: 'content-box' }]) {
      const { commands, root } = createTestRoot();
      try {
        root.render(ScrollView, { class: 'list', style });
        const host = commands.find((c) => c.op === 'create').props;
        assert.equal(host.style.flexShrink, style?.flexShrink);
        assert.equal(host.style.boxSizing, style?.boxSizing);
        if (target === 'web') assert.equal(host['data-bn-view'], '');
      } finally {
        root.unmount();
      }
    }
  });

  test(
    target + ' KeyboardAwareScrollView applies zero-specificity border-box on web without overriding author box-sizing',
    async () => {
      const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8');
      assert.match(
        css,
        /:where\(\[data-bn-view\]\)\s*\{[^}]*box-sizing:\s*border-box/,
        'primitives.css must apply box-sizing: border-box to [data-bn-view] inside zero-specificity :where()',
      );

      const { KeyboardAwareScrollView } = await loadPrimitives(target, 'keyboard');
      for (const boxSizing of [undefined, 'content-box'] as const) {
        const { commands, root } = createTestRoot();
        try {
          root.render(KeyboardAwareScrollView, {
            class: 'panel',
            contentContainerClass: 'panel-content',
            testID: 'panel',
            style: boxSizing ? { boxSizing } : undefined,
            contentContainerStyle: boxSizing ? { boxSizing } : undefined,
          });
          const creates = commands.filter((c) => c.op === 'create');
          const outer = creates[0];
          const inner = creates[1];
          assert.equal(outer.type, target === 'web' ? 'div' : 'bake-scroll');
          assert.equal(inner.type, target === 'web' ? 'div' : 'bake-container');
          assert.equal(outer.props.class ?? outer.props.className, 'panel');
          assert.equal(inner.props.class ?? inner.props.className, 'panel-content');
          assert.equal(outer.props.style.boxSizing, boxSizing);
          assert.equal(inner.props.style.boxSizing, boxSizing);
          if (target === 'web') {
            assert.equal(outer.props['data-bn-view'], '');
            assert.equal(inner.props['data-bn-view'], '');
          } else {
            assert.equal(outer.props['data-bn-view'], undefined);
            assert.equal(inner.props['data-bn-view'], undefined);
          }
        } finally {
          root.unmount();
        }
      }
    },
  );

  test(target + ' forwards primitive names and role overrides and infers web defaults', async () => {
    const { Image, Text } = await loadPrimitives(target, 'view');
    const { Switch, TextInput } = await loadPrimitives(target, 'components');
    for (const [component, props, role] of [
      [Text, { 'aria-level': 3 }, target === 'web' ? 'heading' : undefined],
      [Text, { 'aria-level': 7 }, undefined],
      [Text, { 'aria-level': 2, role: 'link' }, 'link'],
      [Switch, {}, target === 'web' ? 'switch' : undefined],
      [Switch, { accessibilityRole: 'checkbox' }, 'checkbox'],
      [TextInput, { role: 'searchbox' }, 'searchbox'],
      [Image, { role: 'presentation' }, 'presentation'],
    ] as const) {
      const { commands, root } = createTestRoot();
      try {
        root.render(component, { ...props, 'aria-label': 'Shipping' });
        const host = commands.find((c) => c.op === 'create').props;
        assert.equal(host.role, role);
        assert.equal(host['aria-label'], 'Shipping');
      } finally {
        root.unmount();
      }
    }
  });

  test(target + ' Image keeps the default fit out of inline styles and maps center to scale-down', async () => {
    const { Image } = await loadPrimitives(target, 'view');
    for (const resizeMode of [undefined, 'center']) {
      const { commands, root } = createTestRoot();
      try {
        root.render(Image, { class: 'photo', source: 'photo.png', resizeMode });
        const host = commands.find((c) => c.op === 'create').props;
        assert.equal(host.style?.objectFit, resizeMode ? 'scale-down' : undefined);
        assert.equal(host.class ?? host.className, 'photo');
        assert.equal(host.alt, '');
      } finally {
        root.unmount();
      }
    }
  });

  test(target + ' View keeps shortened transition and animation completions separate', async () => {
    const { View } = await loadPrimitives(target, 'view');
    const { root, commands } = createTestRoot();
    try {
      const seen: [string, number][] = [];
      root.render(View, {
        className: 'box on',
        onTransitionEnd: (event) => seen.push([event.propertyName, event.elapsedTime]),
        onAnimationEnd: (event) => seen.push([event.animationName, event.elapsedTime]),
      });
      const listener = (type: string) => commands.find((c) => c.op === 'event' && c.type === type).listener.id;
      const names = ['translate', 'rotate', 'scale', 'border-top-color', 'box-shadow', 'outline-color'];
      for (const propertyName of names) {
        root.dispatchEvent(listener('onTransitionEnd'), { propertyName, elapsedTime: 0.4 });
      }
      root.dispatchEvent(listener('onAnimationEnd'), { animationName: 'fade', elapsedTime: 0.8 });
      assert.deepEqual(seen, [...names.map((name) => [name, 0.4]), ['fade', 0.8]]);
    } finally {
      root.unmount();
    }
  });

  test(target + ' primitive templates forward attributes and listeners without inline button defaults', async () => {
    const { View, SafeAreaView, Text } = await loadPrimitives(target, 'view');
    const { Pressable } = await loadPrimitives(target, 'components');
    for (const Component of [View, SafeAreaView, Text, Pressable]) {
      const { commands, root } = createTestRoot();
      try {
        const seen = [];
        const handlers = Object.fromEntries(eventNames.map((name) => [name, () => seen.push(name)]));
        const press =
          Component === Pressable
            ? {
                onPressIn: () => seen.push('in'),
                onPressOut: () => seen.push('out'),
                onPress: () => seen.push('press'),
              }
            : {};
        root.render(Component, { ...attrs, className, ...handlers, ...press, accessibilityValue: { now: 4 } });
        const host = commands.find((c) => c.op === 'create').props;
        for (const [key, value] of Object.entries(attrs)) assert.equal(host[key], value, key);
        assert.equal(host['aria-valuenow'], '4');
        if (Component === Pressable) {
          assert.equal(host.style, undefined);
          assert.equal(host.class ?? host.className, target === 'web' ? 'bake-pressable ' + className : className);
        }
        const presses = Component === Pressable && target !== 'web' ? ['onPressIn', 'onPressOut'] : [];
        // No native host sends animationstart, so the native templates do not listen for it.
        const names = target === 'web' ? eventNames : eventNames.filter((name) => name !== 'onAnimationStart');
        assert.equal(
          commands.some((c) => c.op === 'event' && c.type === 'onAnimationStart' && c.listener),
          target === 'web',
        );
        // On the web a press begins at the button and ends in its window.
        const win = new EventTarget();
        const button = Object.assign(new EventTarget(), { ownerDocument: { defaultView: win }, isConnected: true });
        const down = { currentTarget: button, pointerId: 1 };
        for (const name of [...names, ...presses]) {
          const listener = commands
            .slice()
            .reverse()
            .find((c) => c.op === 'event' && c.type === name)?.listener;
          assert.ok(listener, name);
          root.dispatchEvent(listener.id, target === 'web' && name === 'onPointerDown' ? down : {});
        }
        for (const type of ['pointerup', 'click']) win.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 }));
        assert.deepEqual(seen.sort(), [...names, ...(Component === Pressable ? ['in', 'out', 'press'] : [])].sort());
      } finally {
        root.unmount();
      }
    }
  });
}

test('native Pressable follows the press that shows, not the finger', async () => {
  const { Pressable } = await loadPrimitives('android', 'components');
  const { commands, root } = createTestRoot();
  vi.useFakeTimers();
  try {
    const seen = [];
    const props = {
      onPointerDown: () => seen.push('down'),
      onPressIn: () => seen.push('in'),
      onPressOut: () => seen.push('out'),
      onPress: () => seen.push('press'),
      onLongPress: () => seen.push('long'),
      delayLongPress: 140,
      style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }),
    };
    root.render(Pressable, props);
    const fire = (type, payload = {}) => {
      const event = commands.findLast((c) => c.op === 'event' && c.type === type);
      root.dispatchEvent(event.listener.id, payload);
    };
    const opacity = () => commands.findLast((c) => c.props?.style?.opacity !== undefined).props.style.opacity;
    fire('onPointerDown');
    vi.advanceTimersByTime(600);
    assert.deepEqual(seen.splice(0), ['down']);
    // A quick tap in something that scrolls: the click comes before the look ends.
    fire('onPressIn', { heldMs: 40 });
    assert.equal(opacity(), 0.5);
    fire('onClick');
    vi.advanceTimersByTime(600);
    fire('onPressOut', { heldMs: 40 });
    assert.equal(opacity(), 1);
    assert.deepEqual(seen.splice(0), ['in', 'press', 'out']);
    // The long press counts from the touch, not from the look.
    fire('onPressIn', { heldMs: 100, useUp: () => seen.push('used up') });
    vi.advanceTimersByTime(39);
    assert.deepEqual(seen.splice(0), ['in']);
    vi.advanceTimersByTime(1);
    fire('onPressOut', { heldMs: 200 });
    // The core keeps the click of a press that is used up (tests/nested-press).
    assert.deepEqual(seen.splice(0), ['used up', 'long', 'out'], 'a long press is no click');
    // Disabled by its own handler: the look still goes.
    fire('onPressIn', { heldMs: 0 });
    root.render(Pressable, { ...props, disabled: true });
    fire('onPressOut', { heldMs: 10 });
    assert.deepEqual(seen.splice(0), ['in', 'out']);
    assert.equal(opacity(), 1);
  } finally {
    root.unmount();
    vi.useRealTimers();
  }
});

test('native BottomSheet mounts only while presented', async () => {
  const { BottomSheet } = await loadPrimitives('android', 'ui/elements');
  const { root, commands } = createTestRoot();
  const changes = [];
  const props = { children: 'Done', onIsPresentedChange: (value) => changes.push(value) };
  try {
    root.render(BottomSheet, { ...props, isPresented: false });
    assert.ok(!commands.some((c) => c.op === 'create' && c.type === 'bake-modal'));
    root.render(BottomSheet, { ...props, isPresented: true });
    const modal = commands.find((c) => c.op === 'create' && c.type === 'bake-modal');
    assert.equal(modal.props.visible, true);
    assert.equal(modal.props.open, true);
    assert.equal(modal.props['aria-modal'], 'true');
    assert.equal(modal.props['data-bake-listen'], 'true');
    assert.equal(modal.props.style.justifyContent, 'flex-end');
    const dialog = commands.find((c) => c.op === 'create' && c.type === 'bake-container' && c.props.role === 'dialog');
    assert.equal(dialog.props.class, 'bake-ui-sheet');
    const close = commands.find((c) => c.id === modal.id && c.type === 'onRequestClose');
    root.dispatchEvent(close.listener.id, {});
    const pressOutside = commands.find((c) => c.id === modal.id && c.type === 'onPressOutside');
    root.dispatchEvent(pressOutside.listener.id, {});
    assert.deepEqual(changes, [false, false]);
    root.render(BottomSheet, { ...props, isPresented: false });
    assert.ok(commands.some((c) => c.op === 'remove' && c.id === modal.id));
    root.render(BottomSheet, { ...props, isPresented: true });
    assert.equal(commands.filter((c) => c.op === 'create' && c.type === 'bake-modal').length, 2);
  } finally {
    root.unmount();
  }
});

test('native Modal, Pressable and TextInput forward focus scope, tab order and mount focus', async () => {
  const { Modal, Pressable, TextInput } = await loadPrimitives('android', 'components');
  for (const [Component, props, key, value] of [
    [Modal, { visible: true }, 'aria-modal', 'true'],
    [Pressable, { tabIndex: -1 }, 'tabIndex', -1],
    [TextInput, { autoFocus: true, value: 'Pedro' }, 'autoFocus', true],
  ]) {
    const { root, commands } = createTestRoot();
    try {
      root.render(Component, props);
      assert.equal(commands.find((c) => c.op === 'create').props[key], value);
    } finally {
      root.unmount();
    }
  }
});

test('TextInput size reaches the native node of a single-line field, and no other primitive sends one', async () => {
  const { ActivityIndicator, CustomView, TextInput } = await loadPrimitives('ios', 'components');
  for (const [Component, props, size] of [
    [TextInput, { size: 10 }, '10'],
    [TextInput, { size: 10, multiline: true }, undefined],
    [ActivityIndicator, { size: 36 }, undefined],
    [CustomView, { customTypeId: 201, size: 5 }, undefined],
  ]) {
    const session = createSignalSession(createMockHost());
    const { root, commands } = createTestRoot();
    try {
      root.render(Component, props);
      session.applyBatch({ commands }, root, (id: number) => ({ id }));
      const { id } = commands.find((c) => c.op === 'create');
      assert.equal(session.getHandle(id).attrs.get('size'), size);
    } finally {
      root.unmount();
    }
  }
});

test('TextInput drops size when it becomes multiline and takes it back', async () => {
  const { TextInput } = await loadPrimitives('ios', 'components');
  const session = createSignalSession(createMockHost());
  const { root, commands } = createTestRoot();
  try {
    let id;
    for (const [multiline, size] of [
      [false, '10'],
      [true, undefined],
      [false, '10'],
    ]) {
      const from = commands.length;
      root.render(TextInput, { size: 10, multiline });
      session.applyBatch({ commands: commands.slice(from) }, root, (id: number) => ({ id }));
      id ??= commands.find((c) => c.op === 'create').id;
      assert.equal(session.getHandle(id).attrs.get('size'), size, `multiline ${multiline}`);
    }
  } finally {
    root.unmount();
  }
});

test('web TextInput gives its placeholder color to controls.css, once and only when it has one', async () => {
  const { TextInput } = await loadPrimitives('web', 'components');
  for (const multiline of [false, true]) {
    for (const color of ['#33669980', undefined]) {
      const { root, commands } = createTestRoot();
      try {
        root.render(TextInput, { multiline, style: { color: 'red' }, placeholderTextColor: color });
        const host = commands.find((c) => c.op === 'create');
        assert.equal(host.props.style.color, 'red');
        assert.equal(host.props.style['--bake-placeholder-color'], color);
        assert.ok(!('placeholderTextColor' in host.props));
      } finally {
        root.unmount();
      }
    }
  }
});

test('web TextInput passes size to its input and not to a textarea', async () => {
  const { TextInput } = await loadPrimitives('web', 'components');
  for (const [multiline, type, size] of [
    [false, 'input', 10],
    [true, 'textarea', undefined],
  ]) {
    const { root, commands } = createTestRoot();
    try {
      root.render(TextInput, { size: 10, multiline });
      const host = commands.find((c) => c.op === 'create');
      assert.equal(host.type, type);
      assert.equal(host.props.size, size);
    } finally {
      root.unmount();
    }
  }
});

test('native Picker.Item and both Slider hosts use supported attributes', async () => {
  const { PickerItem, Slider } = await loadPrimitives('android', 'ui/elements');
  const { Slider: CssSlider } = await loadPrimitives('windows', 'ui/slider');
  for (const Component of [PickerItem, Slider, CssSlider]) {
    const { root, commands } = createTestRoot();
    try {
      root.render(Component, { label: 'Seven', value: 7, accessibilityLabel: 'Volume' });
      const host = commands.find((c) => c.op === 'create');
      if (Component === PickerItem) {
        assert.equal(host.type, 'bake-text');
        assert.equal(host.props['data-value'], '7');
        assert.ok(!('value' in host.props));
      } else {
        assert.equal(host.props['aria-label'], 'Volume');
      }
    } finally {
      root.unmount();
    }
  }
});

test('web TextInput and Switch leave their size to controls.css: no inline width, height, flex or margin', async () => {
  const { Switch, TextInput } = await loadPrimitives('web', 'components');
  for (const [component, props] of [
    [TextInput, { value: 'a' }],
    [TextInput, { value: 'a', multiline: true }],
    [Switch, { value: true }],
  ]) {
    const { root, commands } = createTestRoot();
    try {
      root.render(component, props);
      const style = commands.find((cmd) => cmd.op === 'create').props.style ?? {};
      const sizing = Object.keys(style).filter((key) => /width|height|^flex|alignSelf|^margin/i.test(key));
      assert.deepEqual(
        sizing.filter((key) => !/^(border|line)/.test(key)),
        [],
      );
    } finally {
      root.unmount();
    }
  }
});

test('web Switch renders an accessible checkbox role="switch" and keeps the control under any role', async () => {
  const { Switch } = await loadPrimitives('web', 'components');
  const cases = [
    {
      props: { value: false, accessibilityLabel: 'Alerts' },
      type: 'checkbox',
      role: 'switch',
      checked: false,
      disabled: undefined,
    },
    {
      props: { value: true, disabled: true, class: 'custom-switch', style: { width: 44 } },
      type: 'checkbox',
      role: 'switch',
      checked: true,
      disabled: true,
    },
    {
      props: { value: true, accessibilityRole: 'radio', name: 'density' },
      type: 'checkbox',
      role: 'radio',
      checked: true,
      disabled: undefined,
    },
    {
      props: { value: true, role: 'radio' },
      type: 'checkbox',
      role: 'radio',
      checked: true,
      disabled: undefined,
    },
    {
      props: { value: false, accessibilityRole: 'checkbox' },
      type: 'checkbox',
      role: 'checkbox',
      checked: false,
      disabled: undefined,
    },
  ];
  for (const c of cases) {
    const { root, commands } = createTestRoot();
    try {
      root.render(Switch, c.props);
      const host = commands.find((cmd) => cmd.op === 'create');
      assert.equal(host.type, 'input');
      assert.equal(host.props.type, c.type);
      assert.equal(host.props['data-bake-switch'], '', 'the mark that controls.css draws a switch for');
      assert.equal(host.props.role, c.role);
      assert.equal(host.props.checked, c.checked);
      assert.equal(host.props.disabled, c.disabled);
      if (c.props.class) assert.equal(host.props.class, c.props.class);
      if (c.props.style) assert.equal(host.props.style.width, 44);
    } finally {
      root.unmount();
    }
  }
});

test('web Modal attaches bake-modal without inline outline or border and preserves author overrides', async () => {
  const { octaneRenderer } = await import('./octane-renderer.js');
  const createModalRoot = () => {
    const commands = [];
    const root = octaneRenderer.createRoot(
      {
        id: 'native',
        events: { classify: (type) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
        updates: { classify: () => 'update' },
        getPublicInstance: () => null,
        prepareBatch: (_, batch) => ({
          apply: () => commands.push(...batch.commands),
          abort() {},
        }),
      },
      { scheduleMicrotask: queueMicrotask },
    );
    return { root, commands };
  };
  const { Modal } = await loadPrimitives('web', 'components');
  const plain = createModalRoot();
  try {
    plain.root.render(Modal, { visible: true });
    const host = plain.commands.find((cmd) => cmd.op === 'create');
    assert.equal(host.type, 'div');
    assert.equal(host.props.class, 'bake-modal');
    assert.equal(host.props.tabIndex, -1);
    assert.equal(host.props.style.outline, undefined);
    assert.equal(host.props.style.border, undefined);
  } finally {
    plain.root.unmount();
  }

  const styled = createModalRoot();
  try {
    styled.root.render(Modal, {
      visible: true,
      class: 'author-modal',
      style: { borderWidth: 2, borderStyle: 'solid', borderColor: '#dc2626', outline: '3px dashed #2563eb' },
    });
    const host = styled.commands.find((cmd) => cmd.op === 'create');
    assert.equal(host.type, 'div');
    assert.equal(host.props.class, 'bake-modal author-modal');
    assert.equal(host.props.style.borderWidth, 2);
    assert.equal(host.props.style.borderStyle, 'solid');
    assert.equal(host.props.style.borderColor, '#dc2626');
    assert.equal(host.props.style.outline, '3px dashed #2563eb');
  } finally {
    styled.root.unmount();
  }
});

test('Octane View, Text, and Pressable refs expose measureInWindow on web and native targets', async () => {
  const { createSignalViewRefs } = await import('../../core/src/signal/view-ref.js');
  const { usesViewRef } = await import('../../compiler/src/index.ts');

  // Compiler enables __BAKE_VIEW_REF__ when a bundle calls only .measureInWindow(.
  const ast = parseAst('export function f(r) { r.current?.measureInWindow((x, y, w, h) => {}); }');
  assert.equal(usesViewRef(ast), true);

  // Native target: View, Text, and Pressable all attach SignalViewRef with window origin & unmount zeros.
  const { View: NativeView, Text: NativeText } = await loadPrimitives('ios', 'view');
  const { Pressable: NativePressable } = await loadPrimitives('ios', 'components');
  const bn = createMockHost();
  bn.rootWindowOrigin = () => ({ x: 10, y: 98 });
  const rectById = new Map<number, { x: number; y: number; width: number; height: number }>();
  bn.rect = (h: any) => rectById.get(h._key) ?? { x: 0, y: 0, width: 0, height: 0 };
  const session = createSignalSession(bn);
  globalThis.__bakeViewRefs = createSignalViewRefs(session);
  try {
    for (const [label, Component, props, expected] of [
      ['View', NativeView, {}, [22, 118, 120, 44]],
      ['Text', NativeText, { children: 'Hello' }, [30, 138, 72, 20]],
      ['Pressable', NativePressable, { children: 'Tap' }, [40, 168, 96, 36]],
    ] as const) {
      const { root, commands } = createTestRoot();
      const ref = { current: null as any };
      try {
        root.render(Component, { ...props, ref });
        session.applyBatch({ commands: commands.splice(0) }, root, (id: number) => ({ id }));
        const created = bn.root().children.at(-1);
        rectById.set(bn.key(created), {
          x: expected[0] - 10,
          y: expected[1] - 98,
          width: expected[2],
          height: expected[3],
        });
        assert.ok(ref.current, `${label} ref attached`);
        const retained = ref.current;
        const out: number[][] = [];
        retained.measureInWindow((x: number, y: number, w: number, h: number) => out.push([x, y, w, h]));
        assert.deepEqual(out, [expected], `${label} measureInWindow includes host rootWindowOrigin`);
        root.unmount();
        session.applyBatch({ commands: commands.splice(0) }, root, (id: number) => ({ id }));
        assert.equal(ref.current, null, `${label} ref cleared on unmount`);
        retained.measureInWindow((x: number, y: number, w: number, h: number) => out.push([x, y, w, h]));
        assert.deepEqual(out.at(-1), [0, 0, 0, 0], `${label} detached ref returns zeros`);
      } finally {
        root.unmount();
      }
    }
    let neverAttachedCalls = 0;
    globalThis.__bakeViewRefs.ref({ id: 9999 }).measureInWindow(() => {
      neverAttachedCalls++;
    });
    assert.equal(neverAttachedCalls, 0, 'never-attached native ref does not invoke callback');
  } finally {
    delete globalThis.__bakeViewRefs;
  }

  // Web target: View, Text, and Pressable attach WebView ViewRef calling getBoundingClientRect().
  const { View: WebViewComp, Text: WebTextComp } = await loadPrimitives('web', 'view');
  const { Pressable: WebPressableComp } = await loadPrimitives('web', 'components');
  const prevTarget = (globalThis as any).__BAKE_TARGET__;
  (globalThis as any).__BAKE_TARGET__ = 'web';
  try {
    for (const [label, Component, props] of [
      ['View', WebViewComp, {}],
      ['Text', WebTextComp, { children: 'Hello' }],
      ['Pressable', WebPressableComp, { children: 'Tap' }],
    ] as const) {
      const ref = { current: null as any };
      const domNodes = new Map<number, any>();
      const root = octaneRenderer.createRoot(
        {
          id: 'native',
          events: { classify: (type) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
          updates: { classify: () => 'update' },
          getPublicInstance: (_, id) => {
            let node = domNodes.get(id);
            if (!node) {
              node = {
                style: {},
                isConnected: true,
                getBoundingClientRect: () => ({ x: 55, y: 77, width: 120, height: 32 }),
              };
              domNodes.set(id, node);
            }
            return node;
          },
          prepareBatch: (_, batch) => ({
            apply() {
              for (const cmd of batch.commands) {
                if (cmd.op === 'remove' || cmd.op === 'destroy') {
                  const node = domNodes.get(cmd.id);
                  if (node) node.isConnected = false;
                }
              }
            },
            abort() {},
          }),
        },
        { scheduleMicrotask: queueMicrotask },
      );
      try {
        root.render(Component, { ...props, ref });
        assert.ok(ref.current, `web ${label} ref attached`);
        const retained = ref.current;
        const out: number[][] = [];
        retained.measureInWindow((x: number, y: number, w: number, h: number) => out.push([x, y, w, h]));
        assert.deepEqual(out, [[55, 77, 120, 32]], `web ${label} measureInWindow`);
        root.unmount();
        retained.measureInWindow((x: number, y: number, w: number, h: number) => out.push([x, y, w, h]));
        assert.deepEqual(out.at(-1), [0, 0, 0, 0], `web ${label} detached ref returns zeros`);
      } finally {
        root.unmount();
      }
    }
  } finally {
    if (prevTarget === undefined) delete (globalThis as any).__BAKE_TARGET__;
    else (globalThis as any).__BAKE_TARGET__ = prevTarget;
  }
});

test('native Octane View, Text, and Svg forward arbitrary data-* (data-n, data-foo), viewBox, and aria-label to signal host attrs', async () => {
  const { View, Text, Svg } = await loadPrimitives('android', 'view');
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const { octaneRenderer } = await import('./octane-renderer.js');

  const mountWithSignal = (Component: any, initialProps: Record<string, any>) => {
    const root = octaneRenderer.createRoot(
      {
        id: 'native',
        events: { classify: (type: string) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
        updates: { classify: () => 'update' },
        getPublicInstance: () => null,
        prepareBatch: (r: any, batch: any) => ({
          apply: () => session.applyBatch(batch, r, () => null),
          abort() {},
        }),
      },
      { scheduleMicrotask: queueMicrotask },
    );
    root.render(Component, initialProps);
    return root;
  };

  // Issue #382: CssC1 `<view role="listitem" class="c1-item" data-n="1">First</view>` (via View)
  const viewRoot = mountWithSignal(View, {
    role: 'listitem',
    class: 'c1-item',
    'data-n': '1',
    'data-foo': 'bar',
    'aria-label': 'Close',
    children: 'First',
  });
  const viewNode = bn.root().children[0];
  assert.equal(viewNode.attrs.get('data-n'), '1', 'View must forward arbitrary data-n attribute to native host');
  assert.equal(viewNode.attrs.get('data-foo'), 'bar', 'View must forward arbitrary data-foo attribute');
  assert.equal(viewNode.attrs.get('aria-label'), 'Close');
  assert.equal(viewNode.attrs.has('data-bake-attrs'), false);

  // Dynamic update of data-n on View
  viewRoot.render(View, {
    role: 'listitem',
    class: 'c1-item',
    'data-n': '2',
    'aria-label': 'Close',
    children: 'First',
  });
  assert.equal(viewNode.attrs.get('data-n'), '2', 'View must update arbitrary data-n attribute dynamically');
  assert.equal(viewNode.attrs.get('data-foo'), undefined, 'View must clear removed data-foo attribute');
  viewRoot.unmount();

  // Text with arbitrary data-* and aria-label
  const textRoot = mountWithSignal(Text, {
    'data-n': '7',
    'data-foo': 'bar',
    'aria-label': 'Notice',
    children: 'Hello',
  });
  const textNode = bn.root().children[0];
  assert.equal(textNode.attrs.get('data-n'), '7', 'Text must forward arbitrary data-n attribute');
  assert.equal(textNode.attrs.get('data-foo'), 'bar', 'Text must forward arbitrary data-foo attribute');
  assert.equal(textNode.attrs.get('aria-label'), 'Notice');
  textRoot.unmount();

  // Issue #434: Svg with viewBox, arbitrary data-*, and aria-label (including false values!)
  const svgRoot = mountWithSignal(Svg, {
    viewBox: '0 0 24 24',
    'data-foo': 'bar',
    'data-open': false,
    'aria-expanded': false,
    'aria-label': 'Alert icon',
  });
  const svgNode = bn.root().children[0];
  assert.equal(svgNode.attrs.get('viewBox'), '0 0 24 24', 'Svg must forward exact-case viewBox to native host');
  assert.equal(svgNode.attrs.get('data-foo'), 'bar', 'Svg must forward arbitrary data-foo attribute');
  assert.equal(svgNode.attrs.get('data-open'), 'false', 'Svg must preserve false on data-*');
  assert.equal(svgNode.attrs.get('aria-expanded'), 'false', 'Svg must preserve false on aria-*');
  assert.equal(svgNode.attrs.get('aria-label'), 'Alert icon');
  assert.equal(svgNode.customPayload.includes('data-bake-attrs'), false, 'Svg XML must not contain data-bake-attrs');
  svgRoot.unmount();
  session.dispose();
});
