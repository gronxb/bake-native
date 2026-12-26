// Cases of list-place.test.ts without a browser: happy-dom has no layout, so the viewport gets its height
// here, and the test reads only the offset that the List itself writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'vitest';
import { bundle } from './bundle.ts';

const { Window } = createRequire(join(import.meta.dirname, '../../examples/codex-relay/package.json'))('happy-dom');

const list = `<List ref={(list) => { globalThis.list = list; }} data={p.data} keyExtractor={(row) => row} itemHeight={50} onScroll={() => {}}
  style={{ height: 200 }} renderItem={() => null}/>`;
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List } from '@bake-native/react';
const App = (p) => ${list};
globalThis.start = (box) => { const root = createRoot(box); return (data) => flushSync(() => root.render(<App data={data}/>)); };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List } from '@bake-native/octane';
function App(p) @{ ${list} }
globalThis.start = (box) => { const root = createRoot(box); return (data) => flushSync(() => root.render(App, { data })); };`,
};

// The components look for the names of a browser on the global object. Vitest gives this file its own.
const window = new Window();
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 200 });
for (const name of Object.getOwnPropertyNames(window))
  if (!(name in globalThis))
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
const { document } = window;

async function load(name: keyof typeof APPS) {
  await import('data:text/javascript,' + encodeURIComponent(await bundle(name, APPS[name], {})));
  return (globalThis as any).start;
}

const start: Record<string, any> = {};
for (const name of ['react', 'octane'] as const) {
  for (const [type, init] of [
    ['wheel', {}],
    ['touchstart', {}],
    ['keydown', { key: 'PageUp' }],
  ] as const)
    test(`${name}: ${type} ends an animated scrollToIndex where the list is`, async () => {
      start[name] ??= await load(name);
      const box = document.body.appendChild(document.createElement('div'));
      const show = start[name](box);
      const rows = Array.from({ length: 60 }, (_, i) => 'r' + i);
      show(rows);
      const list = box.querySelector('[role=list]');
      const goals: number[] = [];
      list.scrollTo = ({ top }: { top: number }) => goals.push(top);
      (globalThis as any).list.scrollToIndex({ index: 40, animated: true });
      // The browser is on its way, and the reader takes over.
      list.scrollTop = 300;
      list.dispatchEvent(new window.Event('scroll'));
      list.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), init));
      show([...rows, 'later']);
      assert.equal(list.scrollTop, 300);
      list.scrollTop = 200;
      list.dispatchEvent(new window.Event('scroll'));
      show(['n0', 'n1', ...rows]);
      assert.equal(list.scrollTop, 300, 'the 2 rows above');
      assert.deepEqual(goals, [2000]);
    });

  test(`${name}: a List with onScroll moves by the 2 rows that come above the reader`, async () => {
    start[name] ??= await load(name);
    const box = document.body.appendChild(document.createElement('div'));
    const show = start[name](box);
    const rows = Array.from({ length: 60 }, (_, i) => 'r' + i);
    show(rows);
    const list = box.querySelector('[role=list]');
    list.scrollTop = 225;
    list.dispatchEvent(new window.Event('scroll'));
    show(['n0', 'n1', ...rows]);
    assert.equal(list.scrollTop, 325);
  });
}
