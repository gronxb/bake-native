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

const loaderForms: [string, string][] = [
  ['an arrow', '() => require("./about.js")'],
  ['an arrow around __toESM', '() => __toESM(require("./about.js"))'],
  ['a function', 'function() {\n  return require("./about.js");\n}'],
  ['a function around __toESM', 'function() {\n  return __toESM(require("./about.js"));\n}'],
];
const loaderPlaces: [string, (loader: string) => string][] = [
  ['the only key', (loader) => `{ ${loader} }`],
  ['the last key', (loader) => `{ bake: false, ${loader} }`],
  ['the first key', (loader) => `{ ${loader}, bake: false }`],
  ['the last key in minified code', (loader) => `{bake:!1,${loader}}`],
];
const loaders = ['lazy', '__bnLoad'].flatMap((key) =>
  loaderForms.flatMap(([form, callback]) =>
    loaderPlaces.map(([place, wrap]) => ({ key, form, callback, place, wrap })),
  ),
);

test.each(loaders)('a route loads its chunk at once: $key as $form, $place', ({ key, callback, wrap }) => {
  const options = wrap(`${key}: () => Promise.resolve().then(${callback})`);
  const entry = `const __toESM = (mod) => mod;\nroute("/about", ${options});\nroute("/after", {});`;
  const split = splitNativeChunks([
    { isEntry: true, fileName: 'app.js', code: entry },
    { fileName: 'about.js', name: 'about', code: 'exports.default = "About";' },
  ]);
  const routes = new Map<string, Record<string, () => { default: string }>>();
  const ctx = createContext({
    route: (path: string, options: Record<string, () => { default: string }>) => routes.set(path, options),
    __bn: {
      evalChunk(id: string) {
        runInContext(split.lazyChunkCode!.get(id)!, ctx);
      },
    },
  });
  runInContext(split.js, ctx);
  assert.deepEqual([...routes.keys()], ['/about', '/after']);
  assert.equal(routes.get('/about')![key]!().default, 'About');
  // The source map of the entry counts on every line staying where it was.
  assert.equal(split.rewrittenEntryCode!.split('\n').length, entry.split('\n').length);
});

test.each(['app.js', 'about.js'])('a loader that goes on after its chunk stays a promise, in %s', async (file) => {
  const code = `exports.route = { lazy: () => Promise.resolve().then(() => require("./screen.js")).then((n) => n.about) };`;
  const split = splitNativeChunks([
    {
      isEntry: true,
      fileName: 'app.js',
      code: file === 'app.js' ? code : 'exports.route = require("./about.js").route;',
    },
    { fileName: 'about.js', name: 'about', code: file === 'app.js' ? '' : code },
    { fileName: 'screen.js', name: 'screen', code: 'exports.about = { default: "About" };' },
  ]);
  const ctx = createContext({
    __bn: {
      evalChunk(id: string) {
        runInContext(split.lazyChunkCode!.get(id)!, ctx);
      },
    },
  });
  runInContext(split.js, ctx);
  const mod = await runInContext('__bnChunk.r("app.js").route.lazy()', ctx);
  assert.equal(mod.default, 'About');
});
