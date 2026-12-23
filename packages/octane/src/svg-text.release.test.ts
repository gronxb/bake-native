// node --test packages/octane/src/svg-text.release.test.ts
//
// #580: in a release bundle on a device, SVG text and a `<pattern>` do not break the screen. They are left
// out with their children and the rest is drawn. `bake build` refuses such markup before, so this compiles
// the app without its checks. Octane itself refuses a tag from data: a component must be compiled.
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { compile } from 'octane/compiler';
import { createMockHost } from '../../core/src/signal/mock-host.js';

test('the screen stays, without the elements that are not drawn', async () => {
  globalThis.__BAKE_DEV__ = false;
  globalThis.__BAKE_DIRECT__ = true;
  for (const flag of ['DIALOGS', 'ELEMENT_API', 'HOST_TEMPLATES', 'CANVAS', 'MEDIA', 'PAGE_ELEMENTS', 'PHASE_TIMINGS'])
    globalThis[`__BAKE_${flag}__`] = false;
  for (const flag of ['POPOVER', 'VIEW_REF', 'VISIBILITY', 'WEB_CRYPTO', 'WEB_FETCH'])
    globalThis[`__BAKE_${flag}__`] = false;
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bn = (globalThis.__bn = createMockHost());
  const { mount } = await import('./renderer.js');
  const source = `export function App() @{
      <bake-container>
        <bake-container/>
        <svg><path d="M0 0"/><text x="1">Mon</text><g><tspan>Tue</tspan></g><pattern><path d="M9 9"/></pattern></svg>
        <bake-container/>
      </bake-container>
    }`;
  const { code } = compile(source, 'svg-text.tsrx', {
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
  const linked = code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(linked));
  mount(App);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    bn._root.children[0].children.map((node) => node.customPayload || 'view'),
    ['view', '<svg><path d="M0 0"/><g></g></svg>', 'view'],
  );
  assert.deepEqual(
    errors.mock.calls.map(([message]) => /<(\w+)>/.exec(message)[1]),
    ['text', 'tspan', 'pattern'],
  );
});
