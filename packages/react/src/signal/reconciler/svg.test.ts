import assert from 'node:assert/strict';
import { createElement as h, Fragment } from 'react';
import { test } from 'vitest';
import { createMockHost, TAG_ID } from '@bake-native/core/host';
import { createRenderer } from '../reconciler.js';
import { svgPayload } from './svg.js';

for (const [site, props, rule] of [
  ['title attribute', { children: h('title', { numberOfLines: '2' }) }, /numberOfLines.*attribute-unknown/],
  ['path attribute', { children: h('path', { bogus: 'x' }) }, /bogus.*attribute-unknown/],
  ['path handler', { children: h('path', { onMouseEnter() {} }) }, /onMouseEnter.*event-onMouse/],
  ['root attribute', { bogus: true }, /bogus.*attribute-unknown/],
  ['root handler', { onMadeUp() {} }, /onMadeUp.*event-unknown/],
] as const) {
  test(`SVG rejects unsupported ${site} with the native rule ID`, () => {
    assert.throws(() => svgPayload(props), rule);
  });
}

test('supported SVG handlers stay out of the XML', () => {
  const children = h('path', { d: 'M0 0', fillRule: 'evenodd', onClick() {} });
  assert.equal(
    svgPayload({ viewBox: '0 0 8 8', onClick() {}, children }),
    '<svg viewBox="0 0 8 8"><path d="M0 0" fill-rule="evenodd"/></svg>',
  );
});

test('SVG checks nested handlers against the rendering platform', () => {
  const children = h(Fragment, null, h('path', { onWheel() {}, onPointerDown() {} }));
  assert.equal(svgPayload({ children }, 'macos'), '<svg><path/></svg>');
  assert.throws(() => svgPayload({ children }, 'ios'), /onWheel.*event-target/);
});

test('SVG descendants escape text and attributes and leave root opacity to the host', () => {
  const children = h(Fragment, null, h('g', { strokeWidth: 2 }, h('title', null, 'A & B')), h('path', { id: '"<' }));
  assert.equal(
    svgPayload({ style: { opacity: 0.6 }, children }),
    '<svg><g stroke-width="2"><title>A &amp; B</title></g><path id="&quot;&lt;"/></svg>',
  );
  assert.throws(() => svgPayload({ children: h('div') }), /Unsupported SVG child/);
});

test('a direct Svg adopts and updates one handle regardless of its descendants', () => {
  const icon = (fill: string) => h('svg', { width: 12 }, h('g', null, h('circle', { fill })));
  const host = createMockHost();
  createRenderer(host).createRoot().render(icon('red'));
  const node = host.root().children[0];
  assert.equal(node.kind, TAG_ID.Svg);
  assert.equal(node.customPayload, '<svg width="12"><g><circle fill="red"/></g></svg>');
  assert.equal(host._stats.nodesCreated, 1);
  const live = createMockHost({ initialTree: host.root() });
  const root = createRenderer(live).hydrateRoot(icon('red'));
  root.render(icon('blue'));
  assert.equal(node.customPayload, '<svg width="12"><g><circle fill="blue"/></g></svg>');
  assert.equal(live._stats.nodesCreated, 0);
});
