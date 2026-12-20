import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { HANDLER_PRESS, TAG_ID } from '@bake-native/core/host';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { LAZY_CHUNK_RUNTIME, splitNativeChunks } from '../src/native-chunks.ts';
import { buildResumableQrlBootShell, extractOctaneResumablePlan, extractRouteChunkMap } from '@bake-native/compiler';

const label = { kind: TAG_ID.Text, text: '0', children: [] };
const button = { kind: TAG_ID.View, text: 'Add', handlers: HANDLER_PRESS, children: [] };

function extract(slot: string, rows: object[], hook = 'useState') {
  const code = `
    const plan = universalPlan('native', { kind:'host', type:'bake-container', children:[
      {kind:'slot', slot:0},
      {kind:'host', type:'bake-text', children:[{kind:'slot', slot:1}]},
      {kind:'host', type:'bake-container', bindings:[['onClick',2]], children:[{kind:'text', value:'Add'}]}
    ]});
    const App = defineUniversalComponent('native', () => {
      const [count, setCount] = ${hook}(0);
      return universalValue(plan, [${slot}, count, () => setCount(count + 1)]);
    });`;
  const root = { children: [{ kind: TAG_ID.View, children: [...rows, label, button] }] };
  return extractOctaneResumablePlan(code, parseAst, root);
}

test('an empty baked range still depends on captures, including default arguments', () => {
  assert.equal(extract('items.map((item = count) => item)', []), null);
  assert.deepEqual(
    extract('items.map(count => count)', [])?.handlers.map((h) => h.bakedIdx),
    [2],
  );
});

test('a baked range with its own press handler requires the full renderer', () => {
  assert.equal(extract('items', [{ kind: TAG_ID.View, children: [button] }]), null);
});

test('a similarly named helper does not establish a state slot', () => {
  assert.equal(extract('items', [], 'useState$custom'), null);
  assert.equal(extract('items', [], 'other.useState'), null);
});

test('conditional route loaders cannot identify a unique screen to resume', () => {
  const routes = extractRouteChunkMap(
    `
    route('/home', { __bnLoad: () => require("Home") });
    route('/profile', { lazy: () => loggedIn ? require("Me") : require("Login") });
  `,
    parseAst,
  );
  assert.deepEqual([...routes], [['/home', 'Home']]);
});

test.each(['shell', 'qrl'])('%s hands host events to the runtime and its original listener once', (kind) => {
  const split = splitNativeChunks(
    [
      {
        isEntry: true,
        fileName: 'app.js',
        code: `const previous = globalThis.__bnHostEvent;
      globalThis.__bnHostEvent = (name) => { record('runtime:' + name); previous(name); };`,
      },
    ],
    { resumable: true },
  );
  const events: string[] = [];
  const ctx = createContext({
    record: (event: string) => events.push(event),
    __bnHostEvent: (name: string) => events.push(name),
    __bn: {
      hasBakedTree: () => true,
      evalChunk(id: string) {
        runInContext(split.lazyChunkCode!.get(id)!, ctx);
      },
    },
  });
  const code =
    kind === 'qrl' ? buildResumableQrlBootShell(LAZY_CHUNK_RUNTIME, extract('items', [])!, split.chunkMap!) : split.js;
  runInContext(code, ctx);
  ctx.__bnHostEvent('orientationchange');
  ctx.__bnHostEvent('resize');
  assert.deepEqual(events, ['runtime:orientationchange', 'orientationchange', 'runtime:resize', 'resize']);
});
