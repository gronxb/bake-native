import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';

async function check(jsx: string, target: string) {
  const checks = reactChecks(process.cwd(), target);
  // One line, every source column live, as in the identity transform before tree shaking.
  const code = `import {View, Pressable, Switch, ActivityIndicator} from '@bake-native/react'; export function App() { return ${jsx}; }`;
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
