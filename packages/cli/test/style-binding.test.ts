// Octane's host-bound style objects: a style object with signal values (`style={{ transform: t$ }}`)
// updates the whole style object incrementally when bound signal keys change, preserves the
// `NO_DIRECT` mark across wrapper copies, and emits updates in batch order.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { compile } from 'octane/compiler';
import { createUniversalRoot } from 'octane/universal/native';
import { NO_DIRECT } from '@bake-native/core/host';

const SOURCE = `import { createScope } from 'octane/signals';
export const scope = createScope({ scopeKey: 'style-binding-test' });
export const t$ = scope.signal$(null, 'translate(0px, 0px)');
export const w$ = scope.signal$(null, '5px');
export const label$ = scope.signal$(null, 'a');
export function App() @{
  <bake-container class="page">
    <bake-container class="cell" style={{ width: w$, height: '5px', transform: t$ }} />
    <bake-text aria-label={label$}>{'x'}</bake-text>
  </bake-container>
}`;
let loads = 0;

// Node loads the sources of the package here, and one of them is an Octane file.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsrx')) return next(url, context);
    const { code } = compile(readFileSync(new URL(url), 'utf8'), url, { mode: 'client', hmr: false });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

async function load(source = SOURCE, links = {}) {
  const linked = Object.entries({ 'octane/signals': import.meta.resolve('octane/signals'), ...links }).reduce(
    (code, [from, to]) => code.replaceAll(`'${from}'`, JSON.stringify(to)),
    compileNative(source, 'style-binding-test/App.tsrx'),
  );
  // A module instance (and signal scope) per test.
  return import(
    moduleUrl(
      linked +
        `
// ${++loads}`,
    )
  );
}

function compileNative(source, file) {
  const { code } = compile(source, file, {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      module: 'bake:renderer',
      target: 'universal',
      text: 'host',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
  return code.replaceAll(`'bake:renderer'`, JSON.stringify(import.meta.resolve('octane/universal/native')));
}

const moduleUrl = (code) => 'data:text/javascript,' + encodeURIComponent(code);

function loadViews() {
  const source = readFileSync(new URL('../../octane/src/view.tsrx', import.meta.url), 'utf8').replaceAll(
    'import.meta.env.BAKE_TARGET',
    "'ios'",
  );
  const hooks = moduleUrl('export function useWebLayout() {} export function useDomStyle() {}');
  const linked = (source, file) =>
    compileNative(source, file)
      .replaceAll("'octane'", JSON.stringify(import.meta.resolve('octane')))
      .replaceAll("'@bake-native/core/host'", JSON.stringify(import.meta.resolve('@bake-native/core/host')))
      .replaceAll("'./host-attributes.js'", JSON.stringify(import.meta.resolve('../../octane/src/host-attributes.js')))
      .replaceAll("'./style-binding.js'", JSON.stringify(import.meta.resolve('../../octane/src/style-binding.js')))
      .replaceAll("'./style.js'", JSON.stringify(import.meta.resolve('../../octane/src/style.js')))
      .replaceAll("'./hooks.tsrx'", JSON.stringify(hooks));
  const web = readFileSync(new URL('../../octane/src/view-web.tsrx', import.meta.url), 'utf8');
  const webModule = moduleUrl(linked(web, 'octane/view-web.tsrx'));
  return moduleUrl(linked(source, 'octane/view.tsrx').replaceAll("'./view-web.tsrx'", JSON.stringify(webModule)));
}

function mount(App, hooks = {}) {
  const batches = [];
  const classified = [];
  const driver = {
    id: 'native',
    capabilities: { text: 'host', visibility: true },
    updates: {
      classify(type, previous, next, changed) {
        classified.push({ type, previous, next, changed });
        return 'update';
      },
    },
    events: { classify: () => null },
    prepareBatch(_container, batch) {
      return { apply: () => batches.push(batch), abort() {} };
    },
    getPublicInstance: (_container, id) => ({ id }),
    ...hooks,
  };
  const root = createUniversalRoot({}, driver, { scheduleMicrotask: (cb) => queueMicrotask(cb) });
  root.render(App, {});
  return { batches, classified };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('Octane SafeAreaView emits one View per call with the selected padding', async () => {
  const { App, ref } = await load(
    `import { SafeAreaView } from './views';
  export const ref = { current: null };
  export function App() @{
    <>
      <SafeAreaView />
      <SafeAreaView edges={[]} style={{ padding: 5 }} />
      <SafeAreaView edges={['top']} style={{ padding: 5, paddingBottom: 8 }} />
      <SafeAreaView edges={['right']} style={{ paddingRight: '10%' }} />
      <SafeAreaView edges={['bottom']} style={{ paddingBottom: 'calc(2px + 3px)' }} />
      <SafeAreaView edges={['left']} ref={ref} style={{ paddingLeft: 'inherit' }}
        testID="box" nativeID="id" class="card" accessibilityLabel="Card" />
    </>
  }`,
    { './views': loadViews() },
  );
  const { batches } = mount(App);
  await tick();
  const viewsCreated = batches.flatMap((batch) => batch.commands).filter((command) => command.op === 'create');
  assert.deepEqual(
    viewsCreated.map((command) => command.type),
    Array(6).fill('bake-container'),
  );
  assert.deepEqual(
    viewsCreated.map((command) => command.props.style),
    [
      {
        paddingTop: 'env(safe-area-inset-top)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
      },
      { padding: 5 },
      { padding: 5, paddingBottom: 8, paddingTop: 'calc(env(safe-area-inset-top) + 5px)' },
      { paddingRight: 'calc(env(safe-area-inset-right) + 10%)' },
      { paddingBottom: 'calc(env(safe-area-inset-bottom) + calc(2px + 3px))' },
      { isolation: 'isolate', paddingLeft: 'env(safe-area-inset-left)' },
    ],
  );
  const { class: className, id, 'aria-label': label, 'data-testid': testID } = viewsCreated[5].props;
  assert.deepEqual({ className, id, label, testID }, { className: 'card', id: 'id', label: 'Card', testID: 'box' });
  assert.equal(typeof ref.current?.setTransform, 'function');
});

test('a signal key of a bound style object updates the whole style incrementally and skips equal writes', async () => {
  const m = await load();
  const { batches, classified } = mount(m.App);
  await tick();
  const first = batches.length;
  assert.ok(first >= 1, 'mounted');

  m.scope.batch(() => m.t$.set('translate(3px, 4px)'));
  await tick();
  assert.equal(batches.length, first + 1);
  const [update] = batches.at(-1).commands;
  assert.equal(update.op, 'update');
  assert.deepEqual(update.props, {
    class: 'cell',
    style: { width: '5px', height: '5px', transform: 'translate(3px, 4px)' },
  });
  assert.deepEqual(classified.at(-1).previous.style, { width: '5px', height: '5px', transform: 'translate(0px, 0px)' });

  // The next write starts from the committed props: another key, then both, then neither.
  m.scope.batch(() => m.w$.set('6px'));
  await tick();
  assert.deepEqual(batches.at(-1).commands[0].props.style, {
    width: '6px',
    height: '5px',
    transform: 'translate(3px, 4px)',
  });

  m.scope.batch(() => {
    m.w$.set('7px');
    m.t$.set('scale(2)');
  });
  await tick();
  assert.deepEqual(batches.at(-1).commands[0].props.style, { width: '7px', height: '5px', transform: 'scale(2)' });

  const before = batches.length;
  m.scope.batch(() => m.t$.set('scale(2)'));
  await tick();
  assert.equal(batches.length, before, 'an equal value sends nothing');

  // A plain prop binding updates only its own prop.
  m.scope.batch(() => m.label$.set('b'));
  await tick();
  assert.deepEqual(batches.at(-1).commands[0].props, { 'aria-label': 'b' });
});

test('updates of one batch keep the order of the writes, style and plain bindings mixed', async () => {
  const m = await load();
  const { batches } = mount(m.App);
  await tick();
  m.scope.batch(() => {
    m.label$.set('c');
    m.t$.set('rotate(9deg)');
  });
  await tick();
  const ops = batches.at(-1).commands.map((c) => [c.op, c.props['aria-label'] ?? c.props.style?.transform]);
  assert.deepEqual(
    ops.map((o) => o[0]),
    ['update', 'update'],
  );
  assert.deepEqual(new Set(ops.map((o) => o[1])), new Set(['c', 'rotate(9deg)']));
});

test('the style copies of Image and of a View with a ref keep the direct.exclude mark', async () => {
  // What bake build wraps each style value of a direct.exclude file in (octane/renderer.js).
  globalThis.__bakeNoDirect = (style) => Object.defineProperty(style, NO_DIRECT, { value: true });
  try {
    const m = await load(
      `import { createScope } from 'octane/signals';
import { Image, View } from 'view';
export const scope = createScope({ scopeKey: 'image-exclude-test' });
export const t$ = scope.signal$(null, 'translate(0px, 0px)');
const ref = { current: null };
export function App() @{
  <bake-container>
    <Image source="a.png" style={__bakeNoDirect({ width: '5px', transform: t$ })} />
    <Image source="b.png" style={{ width: '6px', transform: t$ }} />
    <View ref={ref} style={__bakeNoDirect({ width: '7px', transform: t$ })} />
    <View ref={ref} style={{ width: '8px', transform: t$ }} />
  </bake-container>
}`,
      { view: loadViews() },
    );
    const changes = [];
    mount(m.App, {
      updates: undefined,
      mutations: {
        commitTextUpdate: () => 0,
        commitPropUpdate: () => 0,
        resetAfterCommit() {},
        prepareStyleEntry(_id, source) {
          changes.push([source.style.width, source.style[NO_DIRECT] === true]);
          return source;
        },
        commitStyleEntry: () => false,
      },
    });
    await tick();
    m.scope.batch(() => m.t$.set('translate(1px, 0px)'));
    await tick();
    assert.deepEqual(changes.sort(), [
      ['5px', true],
      ['6px', false],
      ['7px', true],
      ['8px', false],
    ]);
  } finally {
    delete globalThis.__bakeNoDirect;
  }
});
