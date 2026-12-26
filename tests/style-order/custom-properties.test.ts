// CSS custom properties (`--name`) in a style object, from each renderer to the real core (bake-core as
// WebAssembly): the element that declares them, one between, and a grandchild whose class reads them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { afterEach, describe, test, vi } from 'vitest';
import { loadPrimitives } from '../../packages/octane/test/native-templates.ts';

vi.hoisted(() => Object.assign(globalThis, { __BAKE_TARGET__: 'ios' }));

const { createMockHost, createSignalSession } = await import('@bake-native/core/host');
const react = await import('@bake-native/react');
const { reactRenderer } = await import('@bake-native/react/renderer');
const { octaneRenderer } = await import('../../packages/octane/src/octane-renderer.js');
const octane = await loadPrimitives('ios', '../test/custom-properties');

// As in core.test.ts: the docs stage of `pnpm check` names the file it has just built.
const file = process.env.BAKE_CORE_WASM ?? join(import.meta.dirname, '../../docs/public/studio/bake-core.wasm');
const { instance } = await WebAssembly.instantiate(readFileSync(file), { env: { env_measure_text: () => {} } });
const core = instance.exports as any;
const LEAF = '.leaf{width:var(--w,5px);height:10px;background-color:var(--c,#000000)}';

function block(size: number, data: Uint8Array = new Uint8Array(size)): number {
  const at = core.wasm_alloc(size);
  new Uint8Array(core.memory.buffer, at, size).set(data);
  return at;
}
function bytes(text: string): [pointer: number, length: number] {
  const data = new TextEncoder().encode(text);
  return [block(data.length + 1, new Uint8Array([...data, 0])), data.length];
}

/** The recording host, which hands what it gets to the core too. */
function coreHost() {
  const doc = core.bake_doc_new(block(256), 1);
  core.bake_doc_load_stylesheet(doc, ...bytes(LEAF));
  const host: any = createMockHost();
  const nodes = new Map<any, number>([[host.root(), core.bake_doc_root(doc)]]);
  const { create, insert, className, attr, style } = host;
  const sent = { calls: 0, bytes: 0 };
  Object.assign(host, {
    create(kind: number) {
      const node = create(kind);
      nodes.set(node, core.bake_node_create(doc, kind));
      return node;
    },
    insert(parent: any, child: any, before: any) {
      assert.equal(insert(parent, child, before), undefined);
      core.bake_node_insert(nodes.get(parent), nodes.get(child), before ? nodes.get(before) : 0);
    },
    className(node: any, name: string) {
      className(node, name);
      core.bake_node_set_class(nodes.get(node), ...bytes(name));
    },
    attr(node: any, name: string, value: string | null) {
      sent.calls++;
      sent.bytes += value?.length ?? 0;
      attr(node, name, value);
      core.bake_node_set_attr(nodes.get(node), ...bytes(name), ...bytes(value ?? ''));
    },
    style(node: any, key: number, value: number, unit: number) {
      sent.calls++;
      style(node, key, value, unit);
      core.bake_node_set_style(nodes.get(node), key, value, unit);
    },
  });
  const computed = (node: any, name: string) => {
    core.bake_doc_commit(doc, 400, 400, block(256));
    const out = block(128);
    const length = core.bake_node_computed_style(nodes.get(node), ...bytes(name), out, 128);
    return new TextDecoder().decode(new Uint8Array(core.memory.buffer, out, length));
  };
  return { host, sent, computed };
}

const { View, StyleSheet } = react as any;
// The page of packages/octane/test/custom-properties.tsrx.
const ReactApp = ({ style }: { style: unknown }) => h(View, { style }, h(View, null, h(View, { className: 'leaf' })));

const RENDERERS = {
  React: { renderer: reactRenderer, App: ReactApp, StyleSheet },
  Octane: { renderer: octaneRenderer, App: octane.App, StyleSheet: octane.StyleSheet },
} as Record<string, { renderer: any; App: unknown; StyleSheet: any }>;

const close: (() => void)[] = [];
afterEach(() => close.splice(0).forEach((end) => end()));

function mount({ renderer, App }: { renderer: any; App: unknown }) {
  const { host, sent, computed } = coreHost();
  vi.stubGlobal('__bn', host);
  const signal = createSignalSession(host);
  const element = (id: number) => ({ id });
  const root = renderer.createRoot(
    {
      id: 'native',
      signal,
      events: { classify: () => null },
      updates: { classify: () => 'update' },
      getPublicInstance: (_: unknown, id: number) => element(id),
      hasPublicInstance: () => true,
      prepareBatch: (_: unknown, batch: object) => ({
        apply: () => signal.applyBatch(batch, root, element),
        abort() {},
      }),
    },
    { scheduleMicrotask: signal.scheduleAfterCommit },
  );
  signal.setHostContext(root, element);
  close.push(() => {
    root.dispose();
    signal.dispose();
    vi.unstubAllGlobals();
  });
  return {
    render(style: unknown) {
      Object.assign(sent, { calls: 0, bytes: 0 });
      root.render(App, { style });
      return { ...sent };
    },
    leaf() {
      const node = host.root().children[0].children[0].children[0];
      return [computed(node, 'background-color'), computed(node, 'width')];
    },
  };
}

const red = 'rgb(255, 0, 0)';
const blue = 'rgb(0, 0, 255)';
const none = 'rgb(0, 0, 0)';

for (const [name, it] of Object.entries(RENDERERS)) {
  describe(name, () => {
    test('a changed value reaches the grandchild, and a removed name is gone', () => {
      const { render, leaf } = mount(it);
      render({ '--c': '#ff0000', '--w': '40px' });
      assert.deepEqual(leaf(), [red, '40px']);
      render({ '--c': '#0000ff', '--w': '40px' });
      assert.deepEqual(leaf(), [blue, '40px']);
      render({ '--w': '80px' });
      assert.deepEqual(leaf(), [none, '80px']);
      render({ '--c': undefined, '--w': null });
      assert.deepEqual(leaf(), [none, '5px']);
    });

    test('StyleSheet.create takes them, and a later entry of an array wins', () => {
      const { render, leaf } = mount(it);
      const { theme, wide } = it.StyleSheet.create({
        theme: { '--c': '#ff0000', '--w': '40px', padding: 4 },
        wide: { width: 300 },
      });
      render(theme);
      assert.deepEqual(leaf(), [red, '40px']);
      render([theme, { '--c': '#0000ff' }]);
      assert.deepEqual(leaf(), [blue, '40px']);
      render([wide, { '--c': '#ff0000' }]);
      assert.deepEqual(leaf(), [red, '5px']);
      render([wide, { '--c': '#0000ff' }]);
      assert.deepEqual(leaf(), [blue, '5px']);
      render([wide, false]);
      assert.deepEqual(leaf(), [none, '5px']);
    });

    test('a name keeps its letters, and a number has no unit', () => {
      const { render, leaf } = mount(it);
      render({ '--C': '#ff0000', '--c': '#0000ff', '--w': 0 });
      assert.deepEqual(leaf(), [blue, '0px']);
    });

    test('a change of a name that nothing reads is one call with the text', () => {
      const { render } = mount(it);
      render({ '--unused': 1, width: 200, opacity: 0.5 });
      assert.deepEqual(render({ '--unused': 2, width: 200, opacity: 0.5 }), { calls: 1, bytes: '--unused:2;'.length });
      assert.deepEqual(render({ '--unused': 2, width: 200, opacity: 0.5 }), { calls: 0, bytes: 0 });
    });

    test('a value that is no CSS text is an error that names it', () => {
      for (const value of ['rgb(1', '', 'a;b', {}, Number.NaN])
        assert.throws(() => mount(it).render({ '--c': value }), /CSS custom property `--c/, String(value));
    });
  });
}
