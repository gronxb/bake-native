// One case of list-place.test.ts without a browser: happy-dom has no layout, so the viewport gets its height
// here, and the test reads only the offset that the List itself writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'vitest';
import { bundle } from './bundle.ts';

const { Window } = createRequire(join(import.meta.dirname, '../../examples/codex-relay/package.json'))('happy-dom');

const list = `<List data={p.data} keyExtractor={(row) => row} itemHeight={50} onScroll={() => {}}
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

for (const name of ['react', 'octane'] as const)
  test(`${name}: a List with onScroll moves by the 2 rows that come above the reader`, async () => {
    await import('data:text/javascript,' + encodeURIComponent(await bundle(name, APPS[name], {})));
    const box = document.body.appendChild(document.createElement('div'));
    const show = (globalThis as any).start(box);
    const rows = Array.from({ length: 60 }, (_, i) => 'r' + i);
    show(rows);
    const list = box.querySelector('[role=list]');
    list.scrollTop = 225;
    list.dispatchEvent(new window.Event('scroll'));
    show(['n0', 'n1', ...rows]);
    assert.equal(list.scrollTop, 325);
  });
