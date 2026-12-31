import assert from 'node:assert/strict';
import { test, onTestFinished } from 'vitest';
import { checkElement } from '../markup-support.js';
import { transform } from '../index.js';
import { decodeBaked } from './baked-decode.js';
import { encodeBaked } from './baked-format.js';
import { createMockHost } from './mock-host.js';
import { createPropertyWriter, resolveImageUrl } from './properties.js';
import { createSignalSession } from './signal-driver.js';
import { TAG_ID } from './tags.js';
import { STYLE_KEY, UNIT_POINT, UNIT_DEG, encodePropsStyles } from './style-keys.js';

test('Picker.Item keeps data-value separate from the displayed text', () => {
  let payload;
  const writer = createPropertyWriter(
    { customPayload: (_handle: unknown, json: string) => (payload = JSON.parse(json)) },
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

function mount(type, props) {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  onTestFinished(() => session.dispose());
  const apply = (...commands) => session.applyBatch({ commands }, {}, () => {});
  apply({ op: 'create', id: 1, type, props }, { op: 'insert', id: 1, parent: null });
  return { bn, node: bn.root().children[0], update: (props) => apply({ op: 'update', id: 1, props }) };
}

test('Switch value controls checked even when false, then releases it on removal', () => {
  const { node, update } = mount('bake-switch', { value: true });
  assert.equal(node.attrs.get('value'), 'true');
  assert.equal(node.attrs.get('checked'), 'true');
  update({ value: false, 'aria-checked': true });
  assert.equal(node.attrs.has('value'), false);
  assert.equal(node.attrs.get('checked'), 'false');
  assert.equal(node.attrs.get('aria-checked'), 'true');
  update({ checked: false, value: false });
  assert.equal(node.attrs.has('aria-checked'), false);
  assert.equal(node.attrs.get('checked'), 'false');
  update({ 'aria-checked': true });
  assert.equal(node.attrs.has('checked'), false);
  assert.equal(node.attrs.get('aria-checked'), 'true');
});

test('resolveImageUrl resolves src, string source, and { uri } source in priority order', () => {
  assert.equal(resolveImageUrl({ src: 'https://a.test/1.png', source: 'ignored' }), 'https://a.test/1.png');
  assert.equal(resolveImageUrl({ source: 'https://a.test/2.png' }), 'https://a.test/2.png');
  assert.equal(resolveImageUrl({ source: { uri: 'https://a.test/3.png' } }), 'https://a.test/3.png');
  assert.equal(resolveImageUrl({ source: { uri: 123 } }), null);
  assert.equal(resolveImageUrl({}), null);
});

test('direction changes and image dimensions respect logical styles and shared frozen maps', () => {
  const style = { paddingInlineStart: 24 };
  const { node, update } = mount('bake-container', { dir: 'rtl', style });
  assert.equal(node.attrs.get('dir'), 'rtl');
  assert.equal(node.attrs.get('style'), 'padding-inline-start:24px;');
  update({ dir: 'ltr', style });
  assert.equal(node.attrs.get('dir'), 'ltr');
  update({ style });
  assert.equal(node.attrs.has('dir'), false);
  // The native markup contract accepts image dimensions in style only.
  assert.deepEqual(
    checkElement(
      'bake-image',
      [
        ['width', 24],
        ['height', 24],
      ],
      [],
      'ios',
    ).map((i) => i.id),
    ['attribute-unknown', 'attribute-unknown'],
  );
  const image = mount('bake-image', { style: { height: 24, inlineSize: 48 } });
  assert.equal(image.node.styles.has(STYLE_KEY.width), false);
  assert.equal(image.node.attrs.get('style'), 'height:24px;inline-size:48px;');
  const frozen = Object.freeze({ opacity: 0.75 });
  const cached = encodePropsStyles({ style: frozen });
  image.update({ style: [frozen, { width: 32 }] });
  assert.equal(image.node.styles.get(STYLE_KEY.width).value, 32);
  assert.equal(cached.has(STYLE_KEY.width), false);
  assert.equal(encodePropsStyles({ style: frozen }).has(STYLE_KEY.width), false);
});

test('named colors and transform builders switch from direct slots to ordered CSS on repetition', () => {
  const colors = { backgroundColor: 'maroon', borderColor: 'aqua' };
  const { node, update } = mount('bake-container', {
    style: { ...colors, transform: transform().translate(10, 20).rotate(45).scale(2) },
  });
  for (const [name, value, unit] of [
    ['backgroundColor', 0xff800000, UNIT_POINT],
    ['borderColor', 0xff00ffff, UNIT_POINT],
    ['translateX', 10, UNIT_POINT],
    ['translateY', 20, UNIT_POINT],
    ['rotate', 45, UNIT_DEG],
    ['scaleX', 2, UNIT_POINT],
    ['scaleY', 2, UNIT_POINT],
  ])
    assert.deepEqual(node.styles.get(STYLE_KEY[name]), { value, unit });
  assert.equal(node.attrs.has('style'), false);
  update({ style: { ...colors, transform: transform().translate(10, 0).rotate(45).translate(10, 0) } });
  for (const key of ['translateX', 'translateY', 'rotate', 'scaleX', 'scaleY'])
    assert.equal(node.styles.has(STYLE_KEY[key]), false);
  assert.equal(node.attrs.get('style'), 'transform:translate(10px, 0px) rotate(45deg) translate(10px, 0px);');
});

test('updates replace image sources and clear a removed class', () => {
  const { node, update } = mount('bake-image', { src: 'a.png', className: 'photo' });
  assert.equal(node.imageSrc, 'a.png');
  assert.equal(node.className, 'photo');
  update({ src: 'b.png' });
  assert.equal(node.imageSrc, 'b.png');
  assert.equal(node.className, '');
});

test('hiding a visible Modal calls hideOverlay once', () => {
  const { bn, node, update } = mount('bake-modal', { visible: true });
  assert.equal(node.modalOpen, true);
  update({ visible: false });
  assert.equal(bn._stats.hideOverlayCalls, 1);
  assert.equal(node.modalOpen, false);
});

test('only the built-in Chart forwards top-level points to the chart host', () => {
  const points = [1, 2, 3, 4];
  const custom = mount('bake-custom', { customTypeId: 100, customPayload: { points } });
  assert.equal(custom.node.floats, null);
  assert.deepEqual(JSON.parse(custom.node.customPayload), { points });
  // Plain JavaScript and every renderer write through here: the prop is an error, never dropped.
  const refused = /`points` on an app-registered custom view .* Instead: `customPayload=/;
  assert.throws(() => mount('bake-custom', { customTypeId: 100, points }), refused);
  assert.throws(() => custom.update({ customTypeId: 100, points }), refused);
  assert.doesNotThrow(() => mount('bake-custom', { customTypeId: 100, points: undefined }));
  const chart = mount('bake-chart', { points });
  assert.equal(chart.node.customTypeId, 1);
  assert.deepEqual(chart.node.floats, new Float32Array(points));
});

test('`hidden` in data-bake-attrs comes and goes on the element', () => {
  const { node, update } = mount('bake-container', { role: 'group' });
  assert.equal(node.attrs.has('hidden'), false);
  for (const bag of [{ hidden: true }, { hidden: true, 'data-n': '1' }]) {
    update({ role: 'group', 'data-bake-attrs': bag });
    assert.equal(node.attrs.get('hidden'), 'true');
    update({ role: 'group', 'data-bake-attrs': { 'data-n': '1' } });
    assert.equal(node.attrs.get('hidden'), undefined);
    assert.equal(node.attrs.get('data-n'), '1');
    update({ role: 'group', 'data-bake-attrs': bag });
    assert.equal(node.attrs.get('hidden'), 'true');
    update({ role: 'group' });
    assert.equal(node.attrs.get('hidden'), undefined);
  }
});

test('data-bake-list-full-width forwards to native host, encodes in .baked, and clears on empty or absent', () => {
  const { bn, node, update } = mount('bake-list', {
    listItemCount: 6,
    listItemHeight: 100,
    listFlags: 49,
    'data-bake-list-full-width': '0:3:5',
  });
  assert.equal(node.attrs.get('data-bake-list-full-width'), '0:3:5');

  const decoded = decodeBaked(encodeBaked(bn.root()));
  assert.equal(decoded.nodes[0].attrs['data-bake-list-full-width'], '0:3:5');

  // Empty string clears
  update({
    listItemCount: 6,
    listItemHeight: 100,
    listFlags: 49,
    'data-bake-list-full-width': '',
  });
  assert.equal(node.attrs.get('data-bake-list-full-width'), '');

  // Absent clears via attribute removal
  update({
    listItemCount: 6,
    listItemHeight: 100,
    listFlags: 49,
  });
  assert.equal(node.attrs.has('data-bake-list-full-width'), false);
});
