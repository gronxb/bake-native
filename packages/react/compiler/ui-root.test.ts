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
