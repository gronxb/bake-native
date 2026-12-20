import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { compile } from 'octane/compiler';
import {
  cleanup,
  emitHostEvent,
  fireEvent,
  mockNativeModule,
  octaneTestPlugin,
  render,
  screen,
  waitFor,
} from './index.js';

afterEach(cleanup);

async function compileOctaneComponent(source: string, file: string) {
  const { code } = compile(source, file, {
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
    .replaceAll("'octane'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'@bake-native/core'", JSON.stringify(import.meta.resolve('@bake-native/core')));
  return import('data:text/javascript,' + encodeURIComponent(linked));
}

test('mounts an Octane .tsrx component virtually, simulates events, and mocks native modules', async () => {
  const haptics = mockNativeModule('Haptics', {
    impact: (kind: string) => kind,
  });

  const { Counter } = await compileOctaneComponent(
    `import { useState } from 'octane';
     import { invoke, host, Platform } from '@bake-native/core';
     export function Counter(props) @{
       const [count, setCount] = useState(props.start ?? 0);
       const [banner, setBanner] = useState('idle');
       const off = host.on('banner', (msg) => setBanner(msg));
       <bake-container data-testid="card">
         <bake-text data-testid="os">{Platform.OS}</bake-text>
         <bake-text data-testid="count">{'Count: ' + count}</bake-text>
         <bake-text data-testid="banner">{banner}</bake-text>
         <bake-container role="button" onClick={() => { setCount(count + 1); invoke('Haptics', 'impact', 'light'); }}>
           <bake-text>Increment</bake-text>
         </bake-container>
       </bake-container>
     }`,
    'Counter.tsrx',
  );

  const view = render(Counter, { props: { start: 5 }, platform: 'ios' });
  assert.equal(screen.getByTestId('os').textContent, 'ios');
  assert.equal(view.getByTestId('count').textContent, 'Count: 5');

  fireEvent.press(view.getByRole('button', { name: 'Increment' }));
  await waitFor(() => {
    assert.equal(view.getByTestId('count').textContent, 'Count: 6');
  });
  assert.deepEqual(haptics.calls.impact, [['light']]);

  emitHostEvent('banner', 'synced');
  await waitFor(() => {
    assert.equal(view.getByTestId('banner').textContent, 'synced');
  });
});

test('octaneTestPlugin compiles .tsrx files with scoped <style> and resolves @bake-native/octane components', async () => {
  const plugin = octaneTestPlugin();
  const virtualId = plugin.resolveId('bake:renderer');
  assert.equal(virtualId, '\0bake:renderer');
  assert.equal(plugin.resolveId('octane'), '\0bake:renderer');
  const virtualCode = plugin.load(virtualId!);
  assert.ok(virtualCode?.includes('registerUniversalStyles'));
  assert.ok(virtualCode?.includes('octane/universal/native'));

  const octaneEntry = plugin.resolveId('@bake-native/octane');
  assert.ok(octaneEntry?.replaceAll('\\', '/').endsWith('packages/octane/src/index.js'));
  assert.equal(plugin.resolveId('./other'), null);
  assert.equal(await plugin.transform('export const x = 1;', '/app/src/util.ts'), null);

  const styled = await plugin.transform(
    'export function Hello() @{ <div><p class="title">Hi</p><style>.title { color: red; }</style></div> }',
    '/app/src/Hello.tsrx?import',
  );
  assert.ok(styled && typeof styled.code === 'string');
  assert.ok(styled.code.includes('registerUniversalStyles'));
  assert.ok(styled.code.includes("'bake:renderer'"));
});

test('provides the native requestAnimationFrame / cancelAnimationFrame globals, like testing-react', async () => {
  assert.equal(typeof requestAnimationFrame, 'function');
  assert.equal(typeof cancelAnimationFrame, 'function');
  const times: number[] = [];
  const dropped = requestAnimationFrame(() => times.push(-1));
  cancelAnimationFrame(dropped);
  requestAnimationFrame((time) => times.push(time));
  await waitFor(() => assert.equal(times.length, 1));
  assert.ok(times[0] >= 0, 'the callback receives a performance.now() timestamp');
});
