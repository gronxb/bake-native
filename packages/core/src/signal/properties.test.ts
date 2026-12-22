import assert from 'node:assert/strict';
import { test } from 'vitest';
import { decodeBaked } from './baked-decode.js';
import { encodeBaked } from './baked-format.js';
import { createMockHost } from './mock-host.js';
import { createPropertyWriter } from './properties.js';
import { createSignalSession } from './signal-driver.js';
import { TAG_ID } from './tags.js';

test('Picker.Item keeps data-value separate from the displayed text', () => {
  let payload;
  const writer = createPropertyWriter(
    { customPayload: (_handle: unknown, json: string) => (payload = JSON.parse(json)) },
    null,
    null,
  );
  const item = (label: string, props: object) => ({
    kind: TAG_ID.Text,
    type: 'bake-text',
    props,
    children: [{ type: '#text', textValue: label }],
  });
  writer.dirtySelects.add({
    handle: 1,
    children: [
      item('English', { 'data-value': 'en' }),
      item('Zero', { value: 0, 'data-value': 'ignored' }),
      item('Empty', { 'data-value': '' }),
      item('Other', {}),
    ],
  });
  writer.flushDirtySelects();
  assert.deepEqual(payload, {
    value: 'en',
    options: [
      { label: 'English', value: 'en' },
      { label: 'Zero', value: '0' },
      { label: 'Empty', value: '' },
      { label: 'Other', value: 'Other' },
    ],
  });
});

test('signal session forwards SVG viewBox/data-*/aria-* and unpacks data-bake-attrs cleanly', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const apply = (...commands: object[]) => session.applyBatch({ commands }, {}, () => {});

  apply(
    {
      op: 'create',
      id: 1,
      type: 'svg',
      props: {
        viewBox: '0 0 24 24',
        preserveAspectRatio: 'xMidYMid meet',
        strokeWidth: 2,
        'data-foo': 'bar',
        'aria-label': 'Alert icon',
      },
    },
    {
      op: 'create',
      id: 2,
      type: 'bake-container',
      props: {
        role: 'listitem',
        'data-bake-attrs': { 'data-n': '1', 'data-foo': 'bar' },
        'aria-label': 'First',
      },
    },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
  );

  const [svgNode, viewNode] = bn.root().children;
  assert.equal(svgNode.attrs.get('viewBox'), '0 0 24 24');
  assert.equal(svgNode.attrs.get('preserveAspectRatio'), 'xMidYMid meet');
  // Paint/animated SVG presentation attrs stay in SVG XML payload rather than duplicating into bn.attr.
  assert.equal(svgNode.attrs.has('stroke-width'), false);
  assert.equal(svgNode.customPayload.includes('stroke-width="2"'), true);
  assert.equal(svgNode.attrs.get('data-foo'), 'bar');
  assert.equal(svgNode.attrs.get('aria-label'), 'Alert icon');

  assert.equal(viewNode.attrs.get('data-n'), '1');
  assert.equal(viewNode.attrs.get('data-foo'), 'bar');
  assert.equal(viewNode.attrs.get('aria-label'), 'First');
  assert.equal(viewNode.attrs.has('data-bake-attrs'), false, 'internal attribute bag must never leak to bn.attr');

  // Binary `.baked` preserves exact-case `viewBox` on `<svg>` and `data-n` on `<view>`.
  const bakedBytes = encodeBaked(bn.root());
  const decoded = decodeBaked(bakedBytes);
  const svgAttrs = decoded.nodes[0].attrs;
  const viewAttrs = decoded.nodes[1].attrs;
  assert.equal(svgAttrs.viewBox, '0 0 24 24');
  assert.equal(svgAttrs.viewbox, undefined);
  assert.equal(viewAttrs['data-n'], '1');
  assert.equal(viewAttrs['data-foo'], 'bar');

  // Dynamic updates & removals via both direct SVG props and `data-bake-attrs`.
  apply(
    { op: 'update', id: 1, props: { viewBox: '0 0 16 16', 'data-foo': 'baz' } },
    { op: 'update', id: 2, props: { role: 'listitem', 'data-bake-attrs': { 'data-n': '9' } } },
  );
  assert.equal(svgNode.attrs.get('viewBox'), '0 0 16 16');
  assert.equal(svgNode.attrs.get('data-foo'), 'baz');
  assert.equal(svgNode.attrs.get('aria-label'), undefined);
  assert.equal(viewNode.attrs.get('data-n'), '9');
  assert.equal(viewNode.attrs.get('data-foo'), undefined);
  session.dispose();
});
