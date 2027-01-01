// node --test packages/react/src/svg-text.release.test.ts
//
// #580: in a release bundle on a device, SVG text whose tag comes from data does not break the screen.
// It is left out with its children, the rest is drawn, and the console names each tag once.
// The build and development report it as an error: svg-text.test.ts (cli), tags.test.ts (core).
import assert from 'node:assert/strict';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

globalThis.__BAKE_TARGET__ = 'ios';
globalThis.__BAKE_DEV__ = false;
const { Component, createElement: h } = await import('react');
const { createMockHost } = await import('@bake-native/core/host');
const { nativeHost } = await import('../test/native-host.ts');
const { View } = await import('./index.js');

let errors;
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const LEFT_OUT = ['text', 'tspan', 'textPath', 'pattern', 'svg-text'];
const svg = (...children) => h('svg', null, h('path', { d: 'M0 0' }), ...children, h('path', { d: 'M1 1' }));
const DRAWN = '<svg><path d="M0 0"/><path d="M1 1"/></svg>';

class Boundary extends Component<{ children?: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? h(View, { id: 'failed' }) : this.props.children;
  }
}

/** A screen with a menu before and a row after what the data adds. An error would replace it with the boundary's one view. */
function screen() {
  const host = createMockHost();
  const root = nativeHost(host);
  return {
    render: (fromData) =>
      root.render(h(Boundary, null, h(View, null, h(View, { id: 'menu' }), fromData, h(View, { id: 'after' })))),
    shown: () => host.root().children[0].children.map((node) => node.customPayload || 'view'),
  };
}

for (const tag of LEFT_OUT) {
  test(`<${tag}> from data is left out with its children, and the screen stays`, () => {
    const page = screen();
    page.render(null);
    const labels = Array.from({ length: 10 }, (_, i) => h(tag, { key: i, x: i }, `Day ${i}`, h('path', { d: 'M9 9' })));
    page.render(svg(...labels));
    assert.deepEqual(page.shown(), ['view', DRAWN, 'view']);
    page.render(svg(h('circle', { key: 'a', r: 2 })));
    assert.deepEqual(page.shown(), ['view', DRAWN.replace('<path d="M1', '<circle r="2"/><path d="M1'), 'view']);
    page.render(svg(h(tag, { key: 'a' }, 'Tue')));
    assert.deepEqual(page.shown(), ['view', DRAWN, 'view'], 'a node replaced by one that is left out');
    const said = errors.mock.calls.map(([message]) => String(message));
    assert.equal(said.length, 1, 'one message for ten labels and the next update');
    assert.match(said[0], new RegExp(`<${tag}>`));
  });
}

test('a Text primitive in an SVG is left out too', () => {
  const page = screen();
  page.render(svg(h('bake-text', { key: 'a' }, 'Mon')));
  assert.deepEqual(page.shown(), ['view', DRAWN, 'view']);
  assert.equal(errors.mock.calls.length, 1);
});

test('outside an SVG the element is left out, and the views around it stay', () => {
  const page = screen();
  page.render(null);
  page.render(h('tspan', null, 'Mon', h(View)));
  assert.deepEqual(page.shown(), ['view', 'view']);
});
