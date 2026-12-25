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
  for (const flag of [
    'DIALOGS',
    'ELEMENT_API',
    'HOST_TEMPLATES',
    'CANVAS',
    'MATCH_MEDIA',
    'MEDIA',
    'PAGE_ELEMENTS',
    'PHASE_TIMINGS',
  ])
    globalThis[`__BAKE_${flag}__`] = false;
  for (const flag of ['POPOVER', 'VIEW_REF', 'VISIBILITY', 'WEB_CRYPTO', 'WEB_FETCH'])
    globalThis[`__BAKE_${flag}__`] = false;
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bn = (globalThis.__bn = createMockHost());
  const { mount } = await import('./renderer.js');
  const source = `import { useState } from 'octane';
    export const page = {};
    export function App() @{
      const [step, setStep] = useState(0);
      page.show = setStep;
      @try {
        <bake-container>
          <bake-container/>
          <svg>
            <path d="M0 0"/>
            @if (step === 1) {
              <g>
                @for (const day of page.days; key day) {
                  <text x={day}>{'Day ' + day}</text>
                }
                <g><tspan>Tue</tspan></g>
                <pattern><path d="M9 9"/></pattern>
              </g>
            } @else {
              <circle r={step}/>
            }
            <path d="M1 1"/>
          </svg>
          <bake-container/>
        </bake-container>
      } @catch (error) {
        <bake-spinner/>
      }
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
  const runtime = JSON.stringify(import.meta.resolve('octane/universal/native'));
  const linked = code.replaceAll("'bake:renderer'", runtime).replaceAll("'octane'", runtime);
  const { App, page } = await import('data:text/javascript,' + encodeURIComponent(linked));
  page.days = Array.from({ length: 10 }, (_, day) => day);
  const shown = () => bn._root.children[0].children.map((node) => node.customPayload || 'view');
  const show = async (step) => {
    page.show(step);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const drawn = (middle) => ['view', `<svg><path d="M0 0"/>${middle}<path d="M1 1"/></svg>`, 'view'];
  mount(App);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(shown(), drawn('<circle r="0"/>'));
  await show(1);
  assert.deepEqual(shown(), drawn('<g><g></g></g>'), 'the rest of the update is drawn, and @catch is not');
  await show(2);
  assert.deepEqual(shown(), drawn('<circle r="2"/>'), 'the next update is complete');
  await show(1);
  assert.deepEqual(shown(), drawn('<g><g></g></g>'));
  assert.deepEqual(
    errors.mock.calls.map(([message]) => /<(\w+)>/.exec(message)[1]),
    ['text', 'tspan', 'pattern'],
    'one message for each tag name, not for each of ten labels',
  );
});
