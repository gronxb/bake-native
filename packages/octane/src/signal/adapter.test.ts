import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';

import { CUSTOM_TYPE, createMockHost, STYLE_KEY, TAG_ID } from '@bake-native/core/host';
import { createOctaneSignalAdapter } from '@bake-native/octane/signal';

function captureWarnings() {
  const warnings: string[] = [];
  const orig = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
  onTestFinished(() => {
    console.warn = orig;
  });
  return warnings;
}

test('Octane direct adapter: fine-grained signal writes directly to Node with viewsCreatedOnAdopt === 0', () => {
  // Phase 1: Bake pass
  const bakerBn = createMockHost();
  const baker = createOctaneSignalAdapter(bakerBn);

  function buildApp(adapter) {
    const label = adapter.createSignal('Price: $100');
    const offset = adapter.createSignal({ tx: 0, ty: 0 });
    const alpha = adapter.createSignal(1.0);
    const active = adapter.createSignal(false);

    const tree = adapter.hydrateRoot(() =>
      adapter.element(
        'View',
        {
          style: () => [{ flex: 1 }, active() && { backgroundColor: '#111827' }],
          transform: offset,
          opacity: alpha,
        },
        () => [
          adapter.element('Text', {
            style: { width: 120, height: 22 },
            text: label,
            onPress: () => label.set('Price: $105'),
          }),
        ],
      ),
    );
    return { tree, label, offset, alpha, active };
  }

  buildApp(baker);
  assert.equal(bakerBn._stats.nodesCreated, 2);

  // Phase 2: Hydrate against baked tree -> viewsCreatedOnAdopt MUST be 0!
  const liveBn = createMockHost({ initialTree: bakerBn.root() });
  const live = createOctaneSignalAdapter(liveBn);
  const { tree, label, offset, alpha } = buildApp(live);

  assert.equal(tree.hydrated, true);
  assert.equal(liveBn._stats.nodesCreated, 0, 'Octane hydration must create 0 views');

  // Phase 3: Direct signal updates bypass tree diff & BakeBuffer
  const viewNode = bakerBn.root().children[0];
  const txtNode = viewNode.children[0];

  label.set('Price: $102');
  assert.equal(txtNode.text, 'Price: $102');

  offset.set({ tx: 24, ty: 8 });
  assert.deepEqual(viewNode.transform, [1, 0, 0, 1, 24, 8]);
  assert.ok(liveBn._stats.transformCalls >= 2);

  alpha.set(0.5);
  assert.equal(viewNode.directOpacity, 0.5);

  // Event dispatch triggers signal
  assert.equal(live.dispatch(liveBn.key(txtNode), 'press', 0), true);
  assert.equal(txtNode.text, 'Price: $105');
  assert.equal(liveBn._stats.nodesCreated, 0);
});

test('a signal list with a poolSize that is no slot count is an error', () => {
  const adapter = createOctaneSignalAdapter(createMockHost());
  for (const poolSize of [0, 1.5, 65535]) {
    assert.throws(
      () => adapter.list({ data: ['a'], poolSize, renderSlot: () => null }),
      /poolSize must be a positive integer/,
    );
  }
});

test('Octane list binds recycled slots directly via signals', () => {
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  const items = Array.from({ length: 1000 }, (_, i) => `Coin ${i}`);

  adapter.hydrateRoot(() =>
    adapter.list({
      data: items,
      itemHeight: 64,
      poolSize: 16,
      renderSlot: (rowSignal, data) => {
        const txtSig = adapter.createSignal(data[rowSignal()]);
        rowSignal.subscribe((idx) => txtSig.set(data[idx]));
        return adapter.element('Text', { text: txtSig, style: { width: 120, height: 20 } });
      },
    }),
  );

  const listNode = bn.root().children[0];
  assert.equal(listNode.children.length, 16);
  assert.equal(listNode.styles.get(STYLE_KEY.listItemCount).value, 1000);
  const slot2Text = listNode.children[2].children[0];
  assert.equal(slot2Text.text, 'Coin 2');

  // Native recycler binds slot 2 -> row 420
  assert.equal(adapter.dispatch(bn.key(listNode), 'bind', 2 * 16777216 + 420), true);
  assert.equal(slot2Text.text, 'Coin 420');
  assert.equal(adapter.dispatch(bn.key(listNode), 'unbind', 2), true);
  assert.equal(adapter.dispatch(bn.key(listNode), 'bind', 2 * 16777216 + 420), true);
  assert.equal(slot2Text.text, 'Coin 420');
  assert.equal(adapter.dispatch(bn.key(listNode), 'bind', 2 * 16777216 + 421), true);
  assert.equal(slot2Text.text, 'Coin 421');
});

test('Octane keeps the adopted parent when a new sibling precedes a retained button and a stale tail disappears', () => {
  const host = createMockHost();
  function mount(tags: string[]) {
    const app = createOctaneSignalAdapter(host);
    app.hydrateRoot(() => app.element('View', {}, () => tags.map((tag) => app.element(tag))));
  }
  mount(['bake-container', 'bake-image']);
  const parent = host.root().children[0];
  const button = parent.children[0];
  host.setHydrationTree(host.root());
  mount(['bake-text', 'bake-container']);
  assert.equal(host.root().children[0], parent);
  assert.equal(parent.children.length, 2);
  assert.equal(parent.children[0].kind, TAG_ID.Text);
  assert.equal(parent.children[1], button);
  assert.equal(host._stats.nodesCreated, 4);
});

test('Octane hydration warns on text mismatch and emits zero warnings on exact match', () => {
  const warnings = captureWarnings();

  // Exact match -> zero warnings
  const bakerA = createMockHost();
  createOctaneSignalAdapter(bakerA).hydrateRoot(() =>
    createOctaneSignalAdapter(bakerA).element('Text', { text: 'Hello' }),
  );
  const liveA = createMockHost({ initialTree: bakerA.root() });
  const adapterA = createOctaneSignalAdapter(liveA);
  adapterA.hydrateRoot(() => adapterA.element('Text', { text: 'Hello' }));
  assert.deepEqual(warnings, []);

  // Text mismatch -> warns and patches to client text
  const bakerB = createMockHost();
  const bakeAdapterB = createOctaneSignalAdapter(bakerB);
  bakeAdapterB.hydrateRoot(() => bakeAdapterB.element('Text', { text: 'Hello' }));
  const liveB = createMockHost({ initialTree: bakerB.root() });
  const liveAdapterB = createOctaneSignalAdapter(liveB);
  liveAdapterB.hydrateRoot(() => liveAdapterB.element('Text', { text: 'World' }));
  assert.equal(bakerB.root().children[0].text, 'World');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Hydration mismatch/i);
  assert.match(warnings[0], /Hello/);
  assert.match(warnings[0], /World/);
});

test('a custom alias only adopts a matching subtype, retaining the next sibling', () => {
  const host = createMockHost();
  const mount = (tags: string[]) => {
    const app = createOctaneSignalAdapter(host);
    app.hydrateRoot(() => app.element('bake-container', {}, () => tags.map((tag) => app.element(tag))));
  };
  mount(['bake-header']);
  const parent = host.root().children[0];
  const header = parent.children[0];
  assert.equal(header.kind, TAG_ID.Custom);
  assert.equal(header.customTypeId, CUSTOM_TYPE.Header);
  host.setHydrationTree(host.root());
  mount(['bake-chart', 'bake-header']);
  assert.equal(parent.children[1], header);
  assert.equal(parent.children[0].customTypeId, CUSTOM_TYPE.Chart);
  assert.equal(host._stats.nodesCreated, 3);
});

test('Octane signal adapter delegates non-canonical and repeated transforms to style attr CSS text', () => {
  const host = createMockHost();
  const app = createOctaneSignalAdapter(host);
  const styleSig = app.createSignal({
    transform: [{ translateX: 10 }, { rotate: '45deg' }, { translateX: 10 }] as unknown,
  });
  app.hydrateRoot(() => app.element('View', { style: styleSig }));

  const node = host.root().children[0];
  assert.equal(node.styles.has(STYLE_KEY.translateX), false);
  assert.equal(node.styles.has(STYLE_KEY.rotate), false);
  assert.equal(node.attrs.get('style'), 'transform:translateX(10px) rotate(45deg) translateX(10px);');

  // Switching to a canonical transform clears style attr and populates direct numeric keys
  styleSig.set({ transform: [{ translateX: 10 }, { rotate: '45deg' }, { scale: 2 }] });
  assert.equal(node.attrs.has('style'), false);
  assert.equal(node.styles.get(STYLE_KEY.translateX)?.value, 10);
  assert.equal(node.styles.get(STYLE_KEY.rotate)?.value, 45);
  assert.equal(node.styles.get(STYLE_KEY.scaleX)?.value, 2);

  // Switching back to a non-canonical transform and then to a plain numeric style clears style attr cleanly
  styleSig.set({ transform: [{ scale: 2 }, { translateX: 10 }] });
  assert.equal(node.attrs.get('style'), 'transform:scale(2) translateX(10px);');
  styleSig.set({ width: 120, height: 48, opacity: 0.9 });
  assert.equal(node.attrs.has('style'), false);
  assert.equal(node.styles.get(STYLE_KEY.width)?.value, 120);
});

test('Octane signal adapter forwards viewBox, data-*, and aria-* attributes (static and reactive)', () => {
  const host = createMockHost();
  const adapter = createOctaneSignalAdapter(host);
  const count = adapter.createSignal('1');

  adapter.hydrateRoot(() =>
    adapter.element('View', { 'data-foo': 'bar', 'data-n': count, 'aria-label': 'Item' }, () => [
      adapter.element('svg', { viewBox: '0 0 24 24', 'data-foo': 'bar', 'aria-label': 'Icon' }),
      adapter.element('Text', { text: 'First', 'data-foo': 'bar', 'aria-label': 'Label' }),
    ]),
  );

  const view = host.root().children[0];
  const [svg, text] = view.children;

  assert.equal(view.attrs.get('data-foo'), 'bar');
  assert.equal(view.attrs.get('data-n'), '1');
  assert.equal(view.attrs.get('aria-label'), 'Item');

  assert.equal(svg.attrs.get('viewBox'), '0 0 24 24');
  assert.equal(svg.attrs.get('data-foo'), 'bar');
  assert.equal(svg.attrs.get('aria-label'), 'Icon');

  assert.equal(text.attrs.get('data-foo'), 'bar');
  assert.equal(text.attrs.get('aria-label'), 'Label');

  count.set('2');
  assert.equal(view.attrs.get('data-n'), '2');
});

test('Octane creates no node for a view the host did not register', () => {
  const g = globalThis as Record<string, unknown>;
  g.__bn = { invokeModule: (_module: string, _method: string, [id]: [number]) => id === 1234 };
  onTestFinished(() => void delete g.__bn);
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  adapter.element('bake-custom', { customTypeId: 1234 });
  assert.throws(() => adapter.element('bake-custom', { customTypeId: 1235 }), /1235 is not registered on this host/);
  assert.equal(bn._stats.nodesCreated, 1);
});
