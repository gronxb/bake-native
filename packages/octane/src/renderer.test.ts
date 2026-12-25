import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { compile } from 'octane/compiler';
import { createMockHost } from '../../core/src/signal/mock-host.js';
import { STYLE_KEY, TAG_ID, UNIT_POINT } from '../../core/src/signal/style-keys.js';
import { transform } from '../../core/src/transform.js';

function installNativeFlags() {
  for (const flag of [
    'DIALOGS',
    'ELEMENT_API',
    'HOST_TEMPLATES',
    'CANVAS',
    'MATCH_MEDIA',
    'MEDIA',
    'PAGE_ELEMENTS',
    'PHASE_TIMINGS',
    'POPOVER',
    'VIEW_REF',
    'VISIBILITY',
    'WEB_CRYPTO',
    'WEB_FETCH',
  ]) {
    globalThis[`__BAKE_${flag}__`] = false;
  }
  globalThis.__BAKE_DIRECT__ = true;
}

test('a bound translation moves once, then hands its latest position back to the style batch', async () => {
  installNativeFlags();
  const bn = (globalThis.__bn = createMockHost());
  const moves = [];
  bn.tryStyleTranslate = (node, x, y) => {
    moves.push([x, y]);
    node.styles.set(STYLE_KEY.translateX, { value: x, unit: UNIT_POINT });
    node.styles.set(STYLE_KEY.translateY, { value: y, unit: UNIT_POINT });
    return true;
  };
  const { mount } = await import('./renderer.js');
  const source = `import { createScope } from 'octane/signals';
    export const scope = createScope({scopeKey: 'translation'});
    export const pose$ = scope.signal$(null, null);
    export const width$ = scope.signal$(null, 10);
    export const excluded$ = scope.signal$(null, null);
    export function App() @{
      <bake-container>
        <bake-container style={{transform: pose$}}/><bake-container style={{width: width$}}/>
        <bake-container style={globalThis.__bakeNoDirect({transform: excluded$})}/>
      </bake-container>
    }`;
  const { code } = compile(source, 'translation.tsrx', {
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
    .replaceAll("'octane/signals'", JSON.stringify(import.meta.resolve('octane/signals')));
  const { App, scope, pose$, width$, excluded$ } = await import('data:text/javascript,' + encodeURIComponent(linked));
  const move = (x, y) => pose$.set(transform().translate(x, y));
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const initialPose = transform().translate(1, 2);
  pose$.set(initialPose);
  excluded$.set(transform().translate(0, 0));
  mount(App);
  await flush();
  const [ball, sibling, excluded] = bn._root.children[0].children;
  const { commits, styleCalls } = bn._stats;

  move(3, 4);
  await flush();
  assert.deepEqual(moves, [[3, 4]]);
  assert.equal(bn._stats.styleCalls, styleCalls);
  assert.equal(bn._stats.commits, commits);

  // Reverting to the exact initial transform reference in a mixed flush must still update the node
  // after an immediate style entry mutated it in place.
  scope.batch(() => {
    pose$.set(initialPose);
    width$.set(20);
  });
  await flush();
  assert.equal(moves.length, 1);
  assert.equal(ball.styles.get(STYLE_KEY.translateX).value, 1);
  assert.equal(ball.styles.get(STYLE_KEY.translateY).value, 2);
  assert.equal(sibling.styles.get(STYLE_KEY.width).value, 20);
  assert.equal(bn._stats.commits, commits + 1);

  move(5, 6);
  await flush();
  assert.deepEqual(moves.at(-1), [5, 6]);
  pose$.set(null);
  await flush();
  assert.equal(ball.styles.has(STYLE_KEY.translateX), false);
  assert.equal(ball.styles.has(STYLE_KEY.translateY), false);

  excluded$.set(transform().translate(7, 8));
  await flush();
  assert.deepEqual(moves, [
    [3, 4],
    [5, 6],
  ]);
  assert.equal(excluded.styles.get(STYLE_KEY.translateX).value, 7);
});

async function compileApp(source: string, file: string) {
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
    .replaceAll("'octane'", JSON.stringify(import.meta.resolve('octane/universal/native')));
  return import('data:text/javascript,' + encodeURIComponent(linked));
}

test('disjoint sibling state updates commit together in one batch', async () => {
  const { createUniversalRoot } = await import('octane/universal/native');
  const source = `import { useState } from 'octane';
    export const counters = { parent: 0, a: 0, b: 0 };
    export const setters = {};
    function Leaf(props) @{
      const [val, setVal] = useState(0);
      setters[props.name] = setVal;
      counters[props.name]++;
      <bake-text>{props.name + ':' + val}</bake-text>
    }
    export function App() @{
      counters.parent++;
      <bake-container>
        <Leaf name="a" />
        <Leaf name="b" />
      </bake-container>
    }`;
  const { App, counters, setters } = await compileApp(source, 'multi-owner.tsrx');
  const batches = [];
  const root = createUniversalRoot({}, {
    id: 'native',
    capabilities: { text: 'host', visibility: true },
    prepareBatch(_container: any, batch: any) {
      return {
        apply() {
          batches.push(batch);
        },
        abort() {},
      };
    },
  } as any);
  root.render(App, {});
  assert.deepEqual(counters, { parent: 1, a: 1, b: 1 });
  const initialBatches = batches.length;

  setters.a(1);
  setters.b(2);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(counters.a, 2);
  assert.equal(counters.b, 2);
  assert.equal(batches.length, initialBatches + 1, 'both sibling updates commit in one batch');
  const updatedTexts = batches
    .at(-1)
    .commands.filter((c) => c.op === 'update')
    .map((c) => c.props.value)
    .sort();
  assert.deepEqual(updatedTexts, ['a:1', 'b:2']);
  root.unmount();
});

test('host mutations update text, class, style, and chart via __bn.* without prepareBatch and fall back cleanly', async () => {
  const { createUniversalRoot } = await import('octane/universal/native');
  const { createSignalSession } = await import('../../core/src/signal/signal-driver.js');
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const batches = [];
  const source = `import { createScope } from 'octane/signals';
    export const UP = Object.freeze({ color: '#16a34a', fontSize: '16px' });
    export const DOWN = Object.freeze({ color: '#dc2626', fontSize: '16px' });
    export const SPARK = Object.freeze({ width: '96px', height: '32px' });
    export const scope = createScope({ scopeKey: 'direct-bindings' });
    export const priceText$ = scope.signal$(null, '$10.00');
    export const priceStyle$ = scope.signal$(null, UP);
    export const points$ = scope.signal$(null, new Float32Array([1, 2, 3]));
    export const lineColor$ = scope.signal$(null, '#16a34a');
    export const label$ = scope.signal$(null, 'A');
    export const cls$ = scope.signal$(null, 'row');
    export const attr$ = scope.signal$(null, 'open');
    export function App() @{
      <bake-container class={cls$} data-state={attr$}>
        <bake-text style={priceStyle$}>{priceText$}</bake-text>
        <bake-text>{label$} suffix</bake-text>
        <bake-chart points={points$} lineColor={lineColor$} style={SPARK} />
      </bake-container>
    }`;
  const { code } = compile(source, 'direct-bindings.tsrx', {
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
    .replaceAll("'octane/signals'", JSON.stringify(import.meta.resolve('octane/signals')));
  const { App, scope, UP, DOWN, priceText$, priceStyle$, points$, lineColor$, label$, cls$, attr$ } = await import(
    'data:text/javascript,' + encodeURIComponent(linked)
  );
  const root = createUniversalRoot({}, {
    id: 'native',
    capabilities: { text: 'host', visibility: true, mutableBatches: true },
    mutations: session.createHostMutations(true),
    prepareBatch(_container: any, batch: any) {
      return {
        apply() {
          batches.push(batch);
          session.applyBatch(batch, root);
        },
        abort() {},
      };
    },
  } as any);
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  root.render(App, {});
  await flush();
  const container = bn._root.children[0];
  const [priceEl, mixedEl, chartEl] = container.children;
  const batchesAfterMount = batches.length;
  const commitsAfterMount = bn._stats.commits;

  // All direct-eligible updates (text, mixed text, class, frozen style, chart points & lineColor)
  // commit in one bn.commit() without emitting a Universal batch.
  const nextPts = new Float32Array([4, 5, 6, 7]);
  scope.batch(() => {
    cls$.set('row active');
    priceText$.set('$12.34');
    priceStyle$.set(DOWN);
    label$.set('B');
    points$.set(nextPts);
    lineColor$.set('#dc2626');
  });
  await flush();

  assert.equal(batches.length, batchesAfterMount, 'direct updates should bypass prepareBatch');
  assert.equal(bn._stats.commits, commitsAfterMount + 1, 'direct updates should commit once');
  assert.equal(container.className, 'row active');
  assert.equal(priceEl.text, '$12.34');
  assert.equal(mixedEl.text, 'B suffix');
  assert.equal(priceEl.styles.get(STYLE_KEY.color)?.value, 0xffdc2626);
  assert.deepEqual([...chartEl.floats], [4, 5, 6, 7]);
  assert.equal(chartEl.styles.get(STYLE_KEY.lineColor)?.value, 0xffdc2626);

  // Mixed direct + non-direct attribute (data-state) falls back cleanly and commits both together.
  scope.batch(() => {
    priceStyle$.set(UP);
    priceText$.set('$15.00');
    attr$.set('closed');
  });
  await flush();

  assert.equal(batches.length, batchesAfterMount + 1, 'non-direct attribute should emit a batch');
  assert.equal(bn._stats.commits, commitsAfterMount + 2, 'mixed flush should still commit once');
  assert.equal(priceEl.text, '$15.00');
  assert.equal(priceEl.styles.get(STYLE_KEY.color)?.value, 0xff16a34a);
  assert.equal(container.attrs.get('data-state'), 'closed');

  // Clearing style to null falls back cleanly and removes styles.
  priceStyle$.set(null);
  await flush();
  assert.equal(priceEl.styles.has(STYLE_KEY.color), false);

  root.unmount();
});

test('neutral driver.mutations contract supports arbitrary single-key style updates and survives parent re-renders', async () => {
  const { createUniversalRoot } = await import('octane/universal/native');
  const source = `import { useState } from 'octane';
    import { createScope } from 'octane/signals';
    export const scope = createScope({ scopeKey: 'neutral-direct' });
    export const opacity$ = scope.signal$(null, 1);
    export const width$ = scope.signal$(null, 10);
    export const label$ = scope.signal$(null, 'v1');
    export const controls = { rerender: null };
    export function App() @{
      const [tick, setTick] = useState(0);
      controls.rerender = () => setTick((t) => t + 1);
      <bake-container data-tick={tick}>
        <bake-container style={{ opacity: opacity$ }} />
        <bake-container style={{ width: width$ }} />
        <bake-text>{label$}</bake-text>
      </bake-container>
    }`;
  const { code } = compile(source, 'neutral-direct.tsrx', {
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
    .replaceAll("'octane/signals'", JSON.stringify(import.meta.resolve('octane/signals')))
    .replaceAll("'octane'", JSON.stringify(import.meta.resolve('octane/universal/native')));
  const { App, scope, opacity$, width$, label$, controls } = await import(
    'data:text/javascript,' + encodeURIComponent(linked)
  );
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const nodes = new Map<number, any>();
  const directOpacities: Array<[number, number]> = [];
  let commits = 0;
  let batches = 0;

  const root = createUniversalRoot({}, {
    id: 'native',
    capabilities: { text: 'host', visibility: true, mutableBatches: true },
    mutations: {
      prepareStyleEntry(id: number, _source: any, key: string, value: any) {
        return key === 'opacity' && typeof value === 'number' ? id : null;
      },
      commitStyleEntry(id: number, _key: string, value: number) {
        directOpacities.push([id, value]);
        const node = nodes.get(id);
        if (node) node.style = { ...node.style, opacity: value };
        return true;
      },
      commitTextUpdate(id: number, value: string) {
        const node = nodes.get(id);
        if (!node) return 0;
        node.text = value;
        return 1;
      },
      commitPropUpdate(id: number, _type: string, name: string, value: any) {
        const node = nodes.get(id);
        if (!node || name !== 'style') return 0;
        node.style = value;
        return 1;
      },
      resetAfterCommit() {
        commits++;
      },
    },
    prepareBatch(_container: any, batch: any) {
      return {
        apply() {
          batches++;
          for (const c of batch.commands) {
            if (c.op === 'create') nodes.set(c.id, { type: c.type, style: c.props?.style, text: c.props?.value });
            else if (c.op === 'update') {
              const node = nodes.get(c.id);
              if (node) {
                if (c.props?.style !== undefined) node.style = c.props.style;
                if (c.props?.value !== undefined) node.text = c.props.value;
              }
            }
          }
          commits++;
        },
        abort() {},
      };
    },
  } as any);

  root.render(App, {});
  await flush();
  const batchesAfterMount = batches;
  const commitsAfterMount = commits;

  // 1. Pure single-key `opacity` flush takes the commitless direct style prop path.
  opacity$.set(0.5);
  await flush();
  assert.equal(directOpacities.length, 1);
  assert.equal(directOpacities[0][1], 0.5);
  assert.equal(batches, batchesAfterMount);
  assert.equal(commits, commitsAfterMount);

  // 2. Mixed flush returning `opacity` to its initial value `1` syncs via `mutatedKey`/`mutatedValue`.
  scope.batch(() => {
    opacity$.set(1);
    width$.set(25);
  });
  await flush();
  assert.equal(directOpacities.length, 1, 'mixed flush should not run immediate style fast path');
  assert.equal(batches, batchesAfterMount, 'both style updates handled by driver.mutations.commitPropUpdate');
  assert.equal(commits, commitsAfterMount + 1);
  const opacityNode = nodes.get(directOpacities[0][0]);
  assert.equal(opacityNode.style.opacity, 1);

  // 3. Direct text update -> full parent re-render -> another direct text update must not hit frozen props.
  label$.set('v2');
  await flush();
  controls.rerender();
  await flush();
  label$.set('v3');
  await flush();
  const textNode = [...nodes.values()].find((n) => n.type === '#text');
  assert.equal(textNode.text, 'v3');

  root.unmount();
});

test('an Octane mount effect opens its content after the baked frame is adopted', async ({ onTestFinished }) => {
  vi.resetModules();
  installNativeFlags();
  const host = createMockHost();
  const parent = host.create(TAG_ID.View);
  host.insert(host.root(), parent, null);
  vi.stubGlobal('__bn', {
    ...host,
    rect: () => ({ x: 0, y: 0, width: 390, height: 48 }),
    takeHydrationTree: () => ({ children: [{ kind: parent.kind, customType: 0, h: parent, children: [] }] }),
  });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb) => frames.push(cb));
  onTestFinished(() => {
    globalThis.__bakeRoot?.unmount();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const { mount } = await import('./renderer.js');
  const source = `import { useEffect, useState } from 'octane';
    export let close;
    export function App() @{
      const [open, setOpen] = useState(false);
      close = () => setOpen(false);
      useEffect(() => { setOpen(true); }, []);
      const [height, setHeight] = useState(0);
      <bake-container onLayout={(event) => setHeight(event.height)}>{open && <bake-text>{'Menu ' + height}</bake-text>}</bake-container>
    }`;
  const menu = await compileApp(source, 'mount.tsrx');
  mount(menu.App);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(host.root().children[0], parent);
  assert.equal(host._stats.nodesCreated, 1);
  assert.equal(parent.children.length, 0);
  for (const frame of frames.splice(0)) frame(16);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(parent.children.length, 1);
  assert.equal(parent.children[0].text, 'Menu 48');
  menu.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(parent.children.length, 0);
});

test('octaneRenderer forwards onCaughtError when @try/@catch catches a render error during prepare()', async () => {
  const { octaneRenderer } = await import('./octane-renderer.js');
  const source = `
    function BrokenChild() @{
      throw new Error('octane boundary boom');
    }
    export function App() @{
      @try {
        <BrokenChild />
      } @catch (err) {
        <bake-text>{'Fallback: ' + err.message}</bake-text>
      }
    }
  `;
  const { App } = await compileApp(source, 'caught-boundary.tsrx');
  const caught: unknown[] = [];
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      prepareBatch: () => ({ apply() {}, abort() {} }),
    },
    {
      onCaughtError(err: unknown) {
        caught.push(err);
      },
    },
  );
  const attempt = root.prepare(App, {});
  assert.equal(attempt.status, 'prepared');
  assert.equal(caught.length, 1);
  assert.equal((caught[0] as Error).message, 'octane boundary boom');
  root.unmount();
});

test('Octane unmount detaches and destroys the node registered for layout', async () => {
  const { App } = await compileApp(
    'export function App(props) @{ <bake-container onLayout={props.layout} /> }',
    'layout-unmount.tsrx',
  );
  const { root, commands } = createTestRoot();
  root.render(App, { layout() {} });
  const { id } = commands.find((c) => c.op === 'event' && c.type === 'onLayout');
  commands.length = 0;
  root.unmount();
  const teardown = commands.filter((c) => c.id === id);
  assert.deepEqual(
    teardown.map((c) => c.op),
    ['event', 'remove', 'destroy'],
  );
  assert.equal(teardown[0].type, 'onLayout');
  assert.ok(teardown[0].listener == null);
});

test('Octane Switch value takes precedence over aria-checked until removed', async () => {
  const { createSignalSession } = await import('../../core/src/signal/signal-driver.js');
  const { App } = await compileApp(
    'export function App(props) @{ <bake-switch value={props.value} aria-checked={true} /> }',
    'switch-value.tsrx',
  );
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const { root, commands } = createTestRoot();
  const render = (props) => {
    root.render(App, props);
    session.applyBatch({ commands: commands.splice(0) }, root, (id) => ({ id }));
  };
  try {
    render({ value: true });
    const sw = bn.root().children[0];
    assert.equal(sw.attrs.get('checked'), 'true');
    render({ value: false });
    assert.equal(sw.attrs.get('checked'), 'false');
    assert.equal(sw.attrs.get('aria-checked'), 'true');
    render({});
    assert.equal(sw.attrs.has('checked'), false);
    assert.equal(sw.attrs.get('aria-checked'), 'true');
  } finally {
    root.unmount();
    session.dispose();
  }
});
