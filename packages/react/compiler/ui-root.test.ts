import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';

async function check(jsx: string, target: string, from = '@bake-native/react') {
  const checks = reactChecks(process.cwd(), target);
  // One line, every source column live, as in the identity transform before tree shaking.
  const code = `import {Slider, Picker} from '${from}'; export function App(props) { return ${jsx}; }`;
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

test('a prop that Slider does not have is refused on every target, from the root as from /ui', async () => {
  for (const from of ['@bake-native/react', '@bake-native/react/ui'])
    for (const target of ['ios', 'android', 'mac', 'windows', 'web'])
      for (const prop of [
        'minimumTrackTintColor',
        'thumbTintColor',
        'minimumValue',
        'onSlidingComplete',
        'aria-label',
        'nonsense',
      ]) {
        const errors = await check(`<Slider value={1} ${prop}={props.x} />`, target, from);
        assert.deepEqual(
          errors.map((e) => [e.id, e.subject]),
          [['ui-prop', prop]],
          `${from} ${target} ${prop}`,
        );
        assert.match(
          errors[0].message,
          /does not support [\w-]+\. Use one of .*\bmin, max, step\b.*\baccessibilityLabel\b/,
        );
      }
});

test('the props of Slider, any style and a spread stay allowed from the root', async () => {
  for (const target of ['ios', 'web']) {
    const all =
      '<Slider value={1} min={0} max={9} step={1} disabled accessibilityLabel="a" testID="b" className="c" onValueChange={props.f} style={{ marginTop: 4, flex: 1 }} />';
    assert.deepEqual(await check(all, target), [], target);
    assert.deepEqual(await check('<Slider {...props} />', target), [], target);
  }
});

test('aria-hidden is a prop of Slider on every target, from the root as from /ui', async () => {
  for (const from of ['@bake-native/react', '@bake-native/react/ui'])
    for (const target of ['ios', 'android', 'mac', 'windows', 'web'])
      assert.deepEqual(
        await check('<Slider value={1} aria-hidden={props.x} />', target, from),
        [],
        `${from} ${target}`,
      );
});

test('the browser control of the shared table is refused, because React does not draw it', async () => {
  const subjects = async (jsx: string, from: string) =>
    (await check(jsx, 'web', from)).map((e: any) => [e.id, e.subject]);
  for (const from of ['@bake-native/react', '@bake-native/react/ui'])
    assert.deepEqual(await subjects('<Slider value={1} appearance="native" />', from), [['ui-prop', 'appearance']]);
  const ui = '@bake-native/react/ui';
  assert.deepEqual(await subjects('<Picker selectedValue="a" appearance="native" />', ui), [
    ['ui-value', 'appearance'],
  ]);
  assert.deepEqual(await subjects('<Picker selectedValue="a" appearance="wheel" />', ui), []);
});

test('a class on the Slider of /ui is an error on iOS only, and names both ways out', async () => {
  for (const name of ['class', 'className'])
    for (const jsx of [`<Slider value={1} ${name}="wide" />`, `<Slider value={1} ${name}={props.c} />`]) {
      const found = await check(jsx, 'ios', '@bake-native/react/ui');
      assert.deepEqual(
        found.map((e) => [e.id, e.subject]),
        [['ui-style', name]],
        jsx,
      );
      assert.match(
        found[0].message,
        /`style`, or `Slider` from the root of the package \(@bake-native\/react\) outside a Host/,
      );
      for (const target of ['android', 'mac', 'windows', 'web'])
        assert.deepEqual(await check(jsx, target, '@bake-native/react/ui'), [], target);
      assert.deepEqual(await check(jsx, 'ios'), [], 'the root draws it with CSS');
    }
});

test('Picker takes class, and not className, on every target', async () => {
  const ui = '@bake-native/react/ui';
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    assert.deepEqual(await check('<Picker selectedValue="a" class="wide" />', target, ui), [], target);
    assert.deepEqual(
      (await check('<Picker selectedValue="a" className="wide" />', target, ui)).map((e) => [e.id, e.subject]),
      [['ui-prop', 'className']],
      target,
    );
  }
});
