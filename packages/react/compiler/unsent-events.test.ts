import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';

async function check(jsx: string, target: string) {
  const checks = reactChecks(process.cwd(), target);
  // One line, every source column live, as in the identity transform before tree shaking.
  const code = `import {View, SafeAreaView, Text, Image, Pressable, Switch, ActivityIndicator, ScrollView, List, TextInput, Modal, Overlay, KeyboardAvoidingView, KeyboardStickyView, CustomView, Chart, WebView, KeyboardAwareScrollView, KeyboardToolbar, Slider} from '@bake-native/react'; export function App() { return ${jsx}; }`;
  const map = {
    version: 3,
    sources: ['src/App.tsx'],
    sourcesContent: [code],
    names: [],
    mappings: 'AAAA' + ',CAAC'.repeat(code.length - 1),
  };
  await checks.plugin.generateBundle.call(
    { getModuleIds: () => [], getModuleInfo: () => null },
    { dir: process.cwd() },
    { 'app.js': { type: 'chunk', fileName: 'app.js', code, map } },
  );
  return checks.errors;
}

const UNSENT = {
  onContextMenu: 'onPointerDown with event.button === 2',
  onGotPointerCapture: 'setPointerCapture()',
  onLostPointerCapture: 'onPointerUp',
  onAnimationStart: 'onAnimationEnd',
  onAnimationIteration: 'onAnimationEnd',
  onTransitionRun: 'onTransitionEnd',
  onTransitionStart: 'onTransitionEnd',
  onTransitionCancel: 'onTransitionEnd',
  onToggle: 'onPress',
};

test('a native build reports a handler whose event no host sends, with what works', async () => {
  for (const target of ['ios', 'android', 'mac', 'windows'])
    for (const tag of ['View', 'Pressable', 'bake-container'])
      for (const [handler, instead] of Object.entries(UNSENT)) {
        const errors = await check(`<${tag} ${handler}={() => {}} />`, target);
        assert.deepEqual(
          errors.map((e) => [e.id, e.subject]),
          [['event-target', handler]],
          `${tag} ${handler} ${target}`,
        );
        assert.ok(errors[0].message.includes(instead), errors[0].message);
      }
});

test('a color prop on a Switch is refused on every target with what to do', async () => {
  for (const target of ['ios', 'windows', 'web'])
    for (const prop of ['trackColor', 'thumbColor', 'ios_backgroundColor']) {
      const errors = await check(`<Switch value ${prop}={color} />`, target);
      assert.deepEqual(
        errors.map((e) => [e.id, e.subject]),
        [['react-prop', prop]],
      );
      assert.match(errors[0].message, new RegExp(`its own colors. Instead: remove ${prop}`));
    }
});

// The renderers have the two props before every host has them. No app may use them before that.
test('pull to refresh is refused on all five targets, on a ScrollView and on a List', async () => {
  for (const target of ['ios', 'android', 'mac', 'windows', 'web'])
    for (const prop of ['refreshing={busy}', 'onRefresh={load}']) {
      const [name] = prop.split('=');
      const scroll = await check(`<ScrollView ${prop} />`, target);
      assert.deepEqual(
        scroll.map((e) => [e.id, e.subject]),
        [['react-prop', name]],
        `ScrollView, ${target}`,
      );
      assert.match(scroll[0].message, /not every platform has pull to refresh yet/);
      const list = await check(`<List data={rows} itemHeight={40} renderItem={row} ${prop} />`, target);
      assert.deepEqual(
        list.map((e) => [e.id, e.subject]),
        [['list-prop', name]],
        `List, ${target}`,
      );
    }
});

test('hidesWhenStopped on an ActivityIndicator is refused on every target with what to do', async () => {
  for (const target of ['ios', 'windows', 'web']) {
    const errors = await check('<ActivityIndicator animating={busy} hidesWhenStopped />', target);
    assert.deepEqual(
      errors.map((e) => [e.id, e.subject]),
      [['react-prop', 'hidesWhenStopped']],
    );
    assert.match(errors[0].message, /a stopped indicator renders nothing. Instead: remove hidesWhenStopped/);
  }
});

test('a component prop left out on the target, and the end events, are no error', async () => {
  for (const absent of ['void 0', 'null', 'undefined as any', '(undefined)'])
    assert.deepEqual(await check(`<View onAnimationStart={${absent}} />`, 'ios'), [], absent);
  const cast = await check('<View onAnimationStart={(() => {}) as any} />', 'ios');
  assert.deepEqual(
    cast.map((e) => e.id),
    ['event-target'],
  );
  assert.deepEqual(await check('<View onAnimationEnd={() => {}} onTransitionEnd={() => {}} />', 'ios'), []);
});

test('hidden is taken by the primitives, until-found is refused, and a component without it says what to do', async () => {
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const found = async (jsx: string) => (await check(jsx, target)).map((e) => [e.id, e.subject, e.message]);
    for (const tag of [
      'View',
      'SafeAreaView',
      'Text',
      'Pressable',
      'ScrollView',
      'TextInput',
      'ActivityIndicator',
      'CustomView',
      'KeyboardAvoidingView',
      'KeyboardStickyView',
    ]) {
      for (const value of ['hidden', 'hidden={false}', 'hidden=""', 'hidden="hidden"', 'hidden={off}'])
        assert.deepEqual(await found(`<${tag} ${value} />`), [], `${tag} ${value}, ${target}`);
      const [refused, ...more] = await found(`<${tag} hidden="until-found" />`);
      assert.deepEqual([refused?.slice(0, 2), more], [['react-prop', 'hidden'], []], `${tag}, ${target}`);
      assert.match(refused[2], /Use hidden=\{true\}/);
    }
    for (const [tag, instead] of [
      ['Modal', /visible/],
      ['Overlay', /visible/],
      ['Chart', /<View hidden>/],
      ['WebView', /<View hidden>/],
      ['KeyboardAwareScrollView', /<View hidden>/],
      ['KeyboardToolbar', /<View hidden>/],
    ] as const) {
      const [refused, ...more] = await found(`<${tag} hidden />`);
      assert.deepEqual([refused?.slice(0, 2), more], [['react-prop', 'hidden'], []], `${tag}, ${target}`);
      assert.match(refused[2], instead);
    }
    const list = await found('<List data={rows} itemHeight={20} renderItem={Row} hidden />');
    // These two have a check of all their props.
    const slider = await found('<Slider hidden />');
    assert.deepEqual(
      [...list, ...slider].map((e) => e.slice(0, 2)),
      [
        ['list-prop', 'hidden'],
        ['ui-prop', 'hidden'],
      ],
      target,
    );
  }
});

test('ScrollView accepts paging and drag handlers while other snap props remain unsupported', async () => {
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const props =
      'horizontal pagingEnabled snapToInterval={200} onScrollBeginDrag={start} onScrollEndDrag={lift} onMomentumScrollEnd={end}';
    assert.deepEqual(await check(`<ScrollView ${props} />`, target), [], target);
    const errors = await check(`<ScrollView ${props} snapToOffsets={offsets} />`, target);
    assert.deepEqual(
      errors.map((e) => [e.id, e.subject]),
      [['react-prop', 'snapToOffsets']],
      target,
    );
  }
});

test('List isFullWidth is accepted on masonry and rejected outside masonry or with non-function values', async () => {
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const valid = await check(
      '<List data={rows} layout="masonry" numColumns={2} estimatedItemHeight={150} isFullWidth={(item) => item.header} style={{ flex: 1 }} renderItem={row} />',
      target,
    );
    assert.deepEqual(valid, [], `valid masonry isFullWidth on ${target}`);

    const validSingleCol = await check(
      '<List data={rows} layout="masonry" numColumns={1} itemHeight={48} isFullWidth={checkFn} style={{ flex: 1 }} renderItem={row} />',
      target,
    );
    assert.deepEqual(validSingleCol, [], `valid 1-col masonry isFullWidth on ${target}`);

    const explicitUndef = await check(
      '<List data={rows} itemHeight={48} isFullWidth={undefined} renderItem={row} />',
      target,
    );
    assert.deepEqual(explicitUndef, [], `explicit undefined isFullWidth on ${target}`);

    const nonMasonry = await check(
      '<List data={rows} itemHeight={48} isFullWidth={(item) => item.header} style={{ flex: 1 }} renderItem={row} />',
      target,
    );
    assert.deepEqual(
      nonMasonry.map((e) => [e.id, e.subject]),
      [['list-grid', 'isFullWidth']],
      `non-masonry isFullWidth on ${target}`,
    );

    const listLayout = await check(
      '<List data={rows} layout="list" itemHeight={48} isFullWidth={checkFn} style={{ flex: 1 }} renderItem={row} />',
      target,
    );
    assert.deepEqual(
      listLayout.map((e) => [e.id, e.subject]),
      [['list-grid', 'isFullWidth']],
      `layout="list" isFullWidth on ${target}`,
    );

    const badType = await check(
      '<List data={rows} layout="masonry" estimatedItemHeight={150} isFullWidth={true} style={{ flex: 1 }} renderItem={row} />',
      target,
    );
    assert.deepEqual(
      badType.map((e) => [e.id, e.subject]),
      [['list-prop', 'isFullWidth']],
      `non-function isFullWidth on ${target}`,
    );

    const missingStyle = await check(
      '<List data={rows} layout="masonry" estimatedItemHeight={150} isFullWidth={(item) => item.header} renderItem={row} />',
      target,
    );
    assert.deepEqual(
      missingStyle.map((e) => [e.id, e.subject]),
      [['list-nested-scroll', 'style']],
      `masonry isFullWidth without style on ${target}`,
    );
  }
});
