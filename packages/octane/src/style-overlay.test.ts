// The Octane case of packages/core/src/signal/style-overlay.test.ts, through the compiled View. The
// StyleSheet is the engine's, as in style.js, which Node cannot load as it is: it reaches a .tsrx file.
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { compileNative, primitiveModule } from '../test/native-templates.ts';

vi.stubGlobal('__BAKE_TARGET__', 'ios');
vi.stubGlobal('__BAKE_DEV__', false);
for (const flag of [
  'DIALOGS',
  'DIRECT',
  'ELEMENT_API',
  'HOST_TEMPLATES',
  'CANVAS',
  'MEDIA',
  'PAGE_ELEMENTS',
  'PHASE_TIMINGS',
  'POPOVER',
  'VIEW_REF',
  'VISIBILITY',
  'WEB_CRYPTO',
  'WEB_FETCH',
]) {
  vi.stubGlobal(`__BAKE_${flag}__`, false);
}

test('one inline value over a StyleSheet style reaches the host, and goes again', async () => {
  const { createMockHost, STYLE_KEY_NAMES } = await import('@bake-native/core/host');
  const host = createMockHost();
  vi.stubGlobal('__bn', host);
  const { mount } = await import('./renderer.js');
  const octane = JSON.stringify(import.meta.resolve('octane/universal/native'));
  const { code } = compileNative(
    `import { useState } from 'octane';
    import { View } from ${JSON.stringify(await primitiveModule('ios', 'view'))};
    import { createStyleEngine } from ${JSON.stringify(import.meta.resolve('@bake-native/core/host'))};
    const { StyleSheet } = createStyleEngine(false);
    const styles = StyleSheet.create({ card: { width: 100, opacity: 0.5 } });
    export let press;
    export function App() @{
      const [pressed, setPressed] = useState(false);
      press = setPressed;
      <View style={[styles.card, pressed && { transform: 'scale(0.98)' }]} />
    }`,
    'style-overlay.tsrx',
  );
  const linked = code.replaceAll("'bake:renderer'", octane).replaceAll("'octane'", octane);
  const app = await import('data:text/javascript,' + encodeURIComponent(linked));
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const styles = () =>
    Object.fromEntries(
      [...host._root.children[0].styles].map(([id, entry]: [number, { value: number }]) => [
        STYLE_KEY_NAMES[id],
        entry.value,
      ]),
    );

  mount(app.App);
  await flush();
  assert.deepEqual(styles(), { width: 100, opacity: 0.5 });
  app.press(true);
  await flush();
  assert.deepEqual(styles(), { width: 100, opacity: 0.5, scaleX: 0.98, scaleY: 0.98 });
  app.press(false);
  await flush();
  assert.deepEqual(styles(), { width: 100, opacity: 0.5 });
});
