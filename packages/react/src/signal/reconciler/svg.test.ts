import assert from 'node:assert/strict';
import { createElement as h, Fragment } from 'react';
import { test } from 'vitest';
import { createMockHost, TAG_ID } from '@bake-native/core/host';
import { createRenderer } from '../reconciler.js';
import { svgPayload } from './svg.js';

test('SVG descendants escape text and attributes and leave root opacity to the host', () => {
  const children = h(Fragment, null, h('g', { strokeWidth: 2 }, h('text', null, 'A & B')), h('path', { id: '"<' }));
  assert.equal(
    svgPayload({ style: { opacity: 0.6 }, children }),
    '<svg><g stroke-width="2"><text>A &amp; B</text></g><path id="&quot;&lt;"/></svg>',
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
