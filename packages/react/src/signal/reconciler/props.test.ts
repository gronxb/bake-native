import assert from 'node:assert/strict';
import React from 'react';
import { Text } from '../../primitives.js';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'vitest';
import { transform } from '@bake-native/core';
import {
  createMockHost,
  CUSTOM_TYPE,
  encodePropsStyles,
  STYLE_KEY,
  TAG_ID,
  UNIT_DEG,
  UNIT_POINT,
  UNIT_UNSET,
} from '@bake-native/core/host';
import { createRenderer } from '../reconciler.js';
import {
  applyHtmlSizeAttrs,
  applyInitialOrHydratedProps,
  applyUpdatedProps,
  buildRangePayload,
  buildTextInputPayload,
  syncAttributes,
  syncInputPayload,
} from './props.js';
import { createRendererState } from './state.js';
import {
  inlineCssHost,
  invalidStyles,
  initialStyle,
  rejectedStyle,
  recoveredStyle,
  assertApplied,
} from '../../../../core/test/inline-css-host.ts';

for (const tag of ['bake-text', Text] as const) {
  test.each(invalidStyles)(
    `React ${tag === Text ? 'Text' : 'bake-text'} checks %s on mount and update`,
    (key, value) => {
      for (const update of [false, true]) {
        const { host, writes } = inlineCssHost();
        const errors: Error[] = [];
        const root = createRenderer(host).createRoot({ onUncaughtError: (error) => errors.push(error) });
        const render = (style) => root.render(React.createElement(tag, { style }));
        if (update) {
          render({ textAlign: 'center' });
          assert.deepEqual(writes, ['textAlign=1']);
        }
        render({ [key]: value });
        assert.match(errors[0]?.message ?? '', tag === Text ? new RegExp(key) : /css-value|backgroudColor/);
        assert.ok(!writes.join('').includes(value));
        root.unmount();
      }
    },
  );
}
function createStubBn() {
  let nextKey = 1;
  const keys = new WeakMap();
  const log: Array<any[]> = [];
  return {
    log,
    key(h: any) {
      if (!keys.has(h)) keys.set(h, nextKey++);
      return keys.get(h);
    },
    attr: (h: any, k: string, v: any) => log.push(['attr', k, v]),
    className: (h: any, c: string) => log.push(['className', c]),
    style: (h: any, k: number, v: number, u: number) => log.push(['style', k, v, u]),
    text: (h: any, t: string) => log.push(['text', t]),
    image: (h: any, s: string) => log.push(['image', s]),
    chart: (h: any, pts: Float32Array) => log.push(['chart', [...pts]]),
    customPayload: (h: any, p: string) => log.push(['customPayload', p]),
    showModal: () => log.push(['showModal']),
    hideOverlay: () => log.push(['hideOverlay']),
    handlers: (h: any, m: number) => log.push(['handlers', m]),
  };
}

test('buildRangePayload computes defaults, initial defaultValue, and step', () => {
  assert.deepEqual(buildRangePayload({}, true), { min: 0, max: 1, value: 0 });
  assert.deepEqual(buildRangePayload({ min: 10, max: 50, defaultValue: 25, step: 5 }, true), {
    min: 10,
    max: 50,
    value: 25,
    step: 5,
  });
  // On updates (isInitial = false), defaultValue is ignored in favor of min when value is omitted
  assert.deepEqual(buildRangePayload({ min: 10, max: 50, defaultValue: 25 }, false), {
    min: 10,
    max: 50,
    value: 10,
  });
});

test('buildTextInputPayload infers keyboardType, secureTextEntry, spellCheck, and lowercase HTML aliases', () => {
  const pw = buildTextInputPayload(
    {
      type: 'password',
      placeholder: 'Secret',
      defaultValue: 'abc',
      maxLength: '12',
      readOnly: true,
      enterkeyhint: 'done',
      autocapitalize: 'none',
      autocorrect: 'off',
      spellcheck: 'false',
      autocomplete: 'current-password',
    },
    true,
    'password',
  );
  assert.equal(pw.secure, true);
  assert.deepEqual(pw.payload, {
    placeholder: 'Secret',
    value: 'abc',
    defaultValue: 'abc',
    secureTextEntry: true,
    type: 'password',
    readOnly: true,
    maxLength: 12,
    enterKeyHint: 'done',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    autoComplete: 'current-password',
    returnKeyType: 'done',
  });

  assert.equal(buildTextInputPayload({ type: 'email' }, true, 'email').payload.keyboardType, 'email-address');
  assert.equal(buildTextInputPayload({ inputmode: 'numeric' }, true, '').payload.keyboardType, 'number-pad');
  assert.equal(buildTextInputPayload({ inputMode: 'decimal' }, true, '').payload.keyboardType, 'decimal-pad');
  assert.equal(buildTextInputPayload({ type: 'tel' }, true, 'tel').payload.keyboardType, 'phone-pad');
  assert.equal(buildTextInputPayload({ type: 'url' }, true, 'url').payload.keyboardType, 'url');
  assert.equal(
    buildTextInputPayload({ type: 'email', keyboardType: 'ascii-capable' }, true, 'email').payload.keyboardType,
    'ascii-capable',
  );
});

test('syncInputPayload skips non-text inputs and deduplicates unchanged payloads', () => {
  const bn = createStubBn();
  const state = createRendererState();
  const handle = {};
  const meta = state.getMeta(handle);

  syncInputPayload(bn, handle, meta, 'bake-switch', {}, true);
  assert.equal(bn.log.length, 0);

  syncInputPayload(bn, handle, meta, 'bake-slider', { min: 0, max: 10, value: 4 }, true);
  assert.deepEqual(bn.log, [['customPayload', '{"min":0,"max":10,"value":4}']]);

  // Identical payload is not re-sent
  syncInputPayload(bn, handle, meta, 'bake-slider', { min: 0, max: 10, value: 4 }, false);
  assert.equal(bn.log.length, 1);

  // Initial defaultValue sets value attr and password sets secureTextEntry attr
  const pwHandle = {};
  const pwMeta = state.getMeta(pwHandle);
  bn.log.length = 0;
  syncInputPayload(bn, pwHandle, pwMeta, 'bake-textinput', { type: 'password', defaultValue: 'init' }, true);
  assert.deepEqual(bn.log.slice(0, 2), [
    ['attr', 'value', 'init'],
    ['attr', 'secureTextEntry', 'true'],
  ]);
});

test('syncAttributes handles passthrough/data-/aria-, dialog open, Switch value, and removals', () => {
  const bn = createStubBn();
  const state = createRendererState();
  const dialog = {};
  const dialogMeta = state.getMeta(dialog);
  dialogMeta.kind = TAG_ID.Modal;

  syncAttributes(bn, dialog, dialogMeta, {
    id: 'dlg',
    open: true,
    'data-role': 'modal',
    'aria-hidden': true,
    ignoredProp: 'nope',
    disabled: false,
  });
  assert.deepEqual(bn.log, [
    ['attr', 'id', 'dlg'],
    ['attr', 'open', ''],
    ['attr', 'data-role', 'modal'],
    ['attr', 'aria-hidden', 'true'],
  ]);

  // Removing open clears attr without touching unchanged attrs
  bn.log.length = 0;
  syncAttributes(bn, dialog, dialogMeta, { id: 'dlg', 'data-role': 'modal', 'aria-hidden': true });
  assert.deepEqual(bn.log, [['attr', 'open', null]]);

  // Switch maps boolean value to checked and keeps __switchChecked across updates
  const sw = {};
  const swMeta = state.getMeta(sw);
  swMeta.kind = TAG_ID.Switch;
  bn.log.length = 0;
  syncAttributes(bn, sw, swMeta, { value: true });
  assert.deepEqual(bn.log, [
    ['attr', 'value', 'true'],
    ['attr', 'checked', 'true'],
  ]);
  bn.log.length = 0;
  syncAttributes(bn, sw, swMeta, { value: false });
  assert.deepEqual(bn.log, [
    ['attr', 'value', null],
    ['attr', 'checked', 'false'],
  ]);
});

test('applyHtmlSizeAttrs applies width/height only on img, Image, svg when missing from styleMap', () => {
  const map = new Map();
  applyHtmlSizeAttrs('bake-container', { width: 100, height: 50 }, map, '');
  assert.equal(map.size, 0);

  applyHtmlSizeAttrs('bake-image', { width: 100, height: 50 }, map, '');
  assert.deepEqual(map.get(STYLE_KEY.width), { value: 100, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.height), { value: 50, unit: UNIT_POINT });

  // Does not overwrite existing styleMap entries
  const existing = new Map([[STYLE_KEY.width, { value: 200, unit: UNIT_POINT }]]);
  applyHtmlSizeAttrs('svg', { width: 10, height: 20 }, existing, '');
  assert.equal(existing.get(STYLE_KEY.width)?.value, 200);
  assert.equal(existing.get(STYLE_KEY.height)?.value, 20);
});

test('applyInitialOrHydratedProps and applyUpdatedProps diff styles, className, images, charts, and modals', () => {
  const bn = createStubBn();
  const state = createRendererState();

  const img = {};
  applyInitialOrHydratedProps(state, bn, img, 'bake-image', {
    className: 'hero',
    width: 120,
    src: 'https://a.test/a.png',
    style: { opacity: 0.5 },
  });
  assert.ok(bn.log.some(([op, c]) => op === 'className' && c === 'hero'));
  assert.ok(bn.log.some(([op, s]) => op === 'image' && s === 'https://a.test/a.png'));
  assert.ok(bn.log.some(([op, k, v]) => op === 'style' && k === STYLE_KEY.width && v === 120));

  bn.log.length = 0;
  applyUpdatedProps(
    state,
    bn,
    img,
    'bake-image',
    { className: 'hero', width: 120, src: 'https://a.test/a.png', style: { opacity: 0.5 } },
    { src: 'https://a.test/b.png', style: {} },
  );
  assert.ok(bn.log.some(([op, c]) => op === 'className' && c === ''));
  assert.ok(bn.log.some(([op, s]) => op === 'image' && s === 'https://a.test/b.png'));
  assert.ok(bn.log.some(([op, k, _v, u]) => op === 'style' && k === STYLE_KEY.opacity && u === UNIT_UNSET));

  // Chart floats diffing
  const chart = {};
  Object.assign(state.getMeta(chart), { kind: TAG_ID.Custom, customType: CUSTOM_TYPE.Chart });
  bn.log.length = 0;
  applyInitialOrHydratedProps(state, bn, chart, 'bake-chart', { points: [1, 2, 3] });
  assert.ok(bn.log.some(([op, pts]) => op === 'chart' && pts.length === 3));
  bn.log.length = 0;
  applyUpdatedProps(state, bn, chart, 'bake-chart', { points: [1, 2, 3] }, { points: [1, 2, 3] });
  assert.equal(
    bn.log.some(([op]) => op === 'chart'),
    false,
  );
  applyUpdatedProps(state, bn, chart, 'bake-chart', { points: [1, 2, 3] }, { points: [4, 5] });
  assert.ok(bn.log.some(([op, pts]) => op === 'chart' && pts.length === 2));

  // Point data on a different custom view belongs to that view, never the chart host.
  const other = {};
  Object.assign(state.getMeta(other), { kind: TAG_ID.Custom, customType: 201 });
  bn.log.length = 0;
  applyInitialOrHydratedProps(state, bn, other, 'bake-custom', { points: [1, 2] });
  applyUpdatedProps(state, bn, other, 'bake-custom', { points: [1, 2] }, { points: [3, 4] });
  assert.equal(
    bn.log.some(([op]) => op === 'chart'),
    false,
  );

  // Modal open/close transitions
  const modal = {};
  bn.log.length = 0;
  applyInitialOrHydratedProps(state, bn, modal, 'Modal', { visible: true });
  assert.ok(bn.log.some(([op]) => op === 'showModal'));
  bn.log.length = 0;
  applyUpdatedProps(state, bn, modal, 'Modal', { visible: true }, { visible: false });
  assert.ok(bn.log.some(([op]) => op === 'hideOverlay'));
});

test('direct reconciler forwards dir attr, skips HTML width/height overridden by inlineSize/blockSize, and never mutates frozen style caches', () => {
  const bn = createStubBn();
  const state = createRendererState();

  // `dir` attribute forwards on initial mount, updates dynamically, and clears when removed
  const dirNode = {};
  applyInitialOrHydratedProps(state, bn, dirNode, 'bake-container', { dir: 'rtl', style: { paddingInlineStart: 24 } });
  assert.ok(bn.log.some(([op, k, v]) => op === 'attr' && k === 'dir' && v === 'rtl'));
  assert.ok(bn.log.some(([op, k, v]) => op === 'attr' && k === 'style' && v === 'padding-inline-start:24px;'));

  bn.log.length = 0;
  applyUpdatedProps(
    state,
    bn,
    dirNode,
    'bake-container',
    { dir: 'rtl', style: { paddingInlineStart: 24 } },
    { dir: 'ltr', style: { paddingInlineStart: 24 } },
  );
  assert.ok(bn.log.some(([op, k, v]) => op === 'attr' && k === 'dir' && v === 'ltr'));

  bn.log.length = 0;
  applyUpdatedProps(
    state,
    bn,
    dirNode,
    'bake-container',
    { dir: 'ltr', style: { paddingInlineStart: 24 } },
    { style: { paddingInlineStart: 24 } },
  );
  assert.ok(bn.log.some(([op, k, v]) => op === 'attr' && k === 'dir' && v === null));

  // `<img width={24} height={24} style={{ inlineSize: 48 }} />` does not inject numeric STYLE_KEY.width
  const imgLogical = {};
  bn.log.length = 0;
  applyInitialOrHydratedProps(state, bn, imgLogical, 'bake-image', {
    width: 24,
    height: 24,
    style: { inlineSize: 48 },
  });
  assert.equal(
    bn.log.some(([op, k]) => op === 'style' && k === STYLE_KEY.width),
    false,
  );
  assert.ok(bn.log.some(([op, k, v]) => op === 'style' && k === STYLE_KEY.height && v === 24));
  assert.ok(bn.log.some(([op, k, v]) => op === 'attr' && k === 'style' && v === 'inline-size:48px;'));

  // Shared frozen style Map returned by `encodePropsStyles` must not be mutated by HTML size attrs
  const frozenStyle = Object.freeze({ opacity: 0.75 });
  const cachedBefore = encodePropsStyles({ style: frozenStyle });
  assert.equal(cachedBefore.has(STYLE_KEY.width), false);

  const imgFrozen = {};
  bn.log.length = 0;
  applyInitialOrHydratedProps(state, bn, imgFrozen, 'bake-image', { width: 32, style: frozenStyle });
  assert.ok(bn.log.some(([op, k, v]) => op === 'style' && k === STYLE_KEY.width && v === 32));
  assert.equal(cachedBefore.has(STYLE_KEY.width), false);
  assert.equal(encodePropsStyles({ style: frozenStyle }).has(STYLE_KEY.width), false);
});

test('direct reconciler encodes Transform builder instances and all 5 newly added RN named colors', () => {
  const bn = createStubBn();
  const state = createRendererState();
  const handle = {};
  applyInitialOrHydratedProps(state, bn, handle, 'bake-container', {
    style: {
      backgroundColor: 'maroon',
      borderColor: 'aqua',
      transform: transform().translate(10, 20).rotate(45).scale(2),
    },
  });
  assert.ok(
    bn.log.some(
      ([op, k, v, u]) => op === 'style' && k === STYLE_KEY.backgroundColor && v === 0xff800000 && u === UNIT_POINT,
    ),
  );
  assert.ok(
    bn.log.some(
      ([op, k, v, u]) => op === 'style' && k === STYLE_KEY.borderColor && v === 0xff00ffff && u === UNIT_POINT,
    ),
  );
  assert.ok(
    bn.log.some(([op, k, v, u]) => op === 'style' && k === STYLE_KEY.translateX && v === 10 && u === UNIT_POINT),
  );
  assert.ok(
    bn.log.some(([op, k, v, u]) => op === 'style' && k === STYLE_KEY.translateY && v === 20 && u === UNIT_POINT),
  );
  assert.ok(bn.log.some(([op, k, v, u]) => op === 'style' && k === STYLE_KEY.rotate && v === 45 && u === UNIT_DEG));
  assert.ok(bn.log.some(([op, k, v, u]) => op === 'style' && k === STYLE_KEY.scaleX && v === 2 && u === UNIT_POINT));
  assert.ok(bn.log.some(([op, k, v, u]) => op === 'style' && k === STYLE_KEY.scaleY && v === 2 && u === UNIT_POINT));
  assert.equal(
    bn.log.some(([op, k]) => op === 'attr' && k === 'style'),
    false,
  );

  // Updating to a repeated/reordered transform unsets direct STYLE_KEY transform slots and emits ordered CSS text
  bn.log.length = 0;
  applyUpdatedProps(
    state,
    bn,
    handle,
    'bake-container',
    {
      style: {
        backgroundColor: 'maroon',
        borderColor: 'aqua',
        transform: transform().translate(10, 20).rotate(45).scale(2),
      },
    },
    {
      style: {
        backgroundColor: 'maroon',
        borderColor: 'aqua',
        transform: transform().translate(10, 0).rotate(45).translate(10, 0),
      },
    },
  );
  assert.ok(bn.log.some(([op, k, _v, u]) => op === 'style' && k === STYLE_KEY.translateX && u === UNIT_UNSET));
  assert.ok(bn.log.some(([op, k, _v, u]) => op === 'style' && k === STYLE_KEY.rotate && u === UNIT_UNSET));
  assert.ok(bn.log.some(([op, k, _v, u]) => op === 'style' && k === STYLE_KEY.scaleX && u === UNIT_UNSET));
  assert.ok(
    bn.log.some(
      ([op, k, v]) =>
        op === 'attr' && k === 'style' && v === 'transform:translate(10px, 0px) rotate(45deg) translate(10px, 0px);',
    ),
  );
});

test('syncAttributes forwards viewBox, data-*, and aria-* on svg, view, and text with update/removal tracking', () => {
  const bn = createStubBn();
  const state = createRendererState();

  const svg = {};
  const svgMeta = state.getMeta(svg);
  svgMeta.kind = TAG_ID.Svg;
  syncAttributes(bn, svg, svgMeta, {
    viewBox: '0 0 24 24',
    preserveAspectRatio: 'xMidYMid meet',
    strokeWidth: 2,
    opacity: '0.5',
    'data-foo': 'bar',
    'aria-label': 'Alert icon',
  });
  assert.deepEqual(bn.log, [
    ['attr', 'viewBox', '0 0 24 24'],
    ['attr', 'preserveAspectRatio', 'xMidYMid meet'],
    ['attr', 'data-foo', 'bar'],
    ['attr', 'aria-label', 'Alert icon'],
  ]);

  // Updating and removing SVG attributes forwards exact names and clears removed ones.
  bn.log.length = 0;
  syncAttributes(bn, svg, svgMeta, {
    viewBox: '0 0 16 16',
    'data-foo': 'baz',
  });
  assert.deepEqual(bn.log, [
    ['attr', 'viewBox', '0 0 16 16'],
    ['attr', 'data-foo', 'baz'],
    ['attr', 'preserveAspectRatio', null],
    ['attr', 'aria-label', null],
  ]);

  // View and Text forward arbitrary data-* and aria-* attributes cleanly.
  for (const kind of [TAG_ID.View, TAG_ID.Text]) {
    const h = {};
    const m = state.getMeta(h);
    m.kind = kind;
    bn.log.length = 0;
    syncAttributes(bn, h, m, { 'data-n': '1', 'data-foo': 'bar', 'aria-label': 'Close' });
    assert.deepEqual(bn.log, [
      ['attr', 'data-n', '1'],
      ['attr', 'data-foo', 'bar'],
      ['attr', 'aria-label', 'Close'],
    ]);
  }
});

test('React direct reconciler matches real react-dom/server for data-* and aria-* across false/true/0/""/null/undefined', () => {
  const parseAttr = (html: string, name: string) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = html.match(new RegExp(`\\b${escaped}="([^"]*)"`));
    return m ? m[1] : undefined;
  };
  const values = [
    ['false', false],
    ['true', true],
    ['0', 0],
    ['empty', ''],
    ['null', null],
    ['undefined', undefined],
  ] as const;

  for (const [label, val] of values) {
    const domDiv = renderToStaticMarkup(
      React.createElement('div', {
        'data-open': val as any,
        'aria-expanded': val as any,
        'aria-hidden': val as any,
        disabled: val as any,
      }),
    );
    const domSvg = renderToStaticMarkup(
      React.createElement('svg', {
        viewBox: '0 0 24 24',
        'data-open': val as any,
        'aria-hidden': val as any,
      }),
    );

    const host = createMockHost();
    const renderer = createRenderer(host);
    const root = renderer.createRoot();
    root.render(
      React.createElement(
        'bake-container',
        { 'data-open': val, 'aria-expanded': val, 'aria-hidden': val, disabled: val },
        React.createElement('svg', { viewBox: '0 0 24 24', 'data-open': val, 'aria-hidden': val }),
      ),
    );
    const viewNode = host.root().children[0];
    const svgNode = viewNode.children[0];

    assert.equal(viewNode.attrs.get('data-open'), parseAttr(domDiv, 'data-open'), `React View data-open (${label})`);
    assert.equal(
      viewNode.attrs.get('aria-expanded'),
      parseAttr(domDiv, 'aria-expanded'),
      `React View aria-expanded (${label})`,
    );
    assert.equal(
      viewNode.attrs.get('aria-hidden'),
      parseAttr(domDiv, 'aria-hidden'),
      `React View aria-hidden (${label})`,
    );
    if (val === false || val === null || val === undefined) {
      assert.equal(viewNode.attrs.has('disabled'), false, `React View disabled (${label}) must be omitted`);
    }

    assert.equal(svgNode.attrs.get('data-open'), parseAttr(domSvg, 'data-open'), `React Svg data-open (${label})`);
    assert.equal(
      svgNode.attrs.get('aria-hidden'),
      parseAttr(domSvg, 'aria-hidden'),
      `React Svg aria-hidden (${label})`,
    );
    assert.equal(
      parseAttr(svgNode.customPayload, 'data-open'),
      parseAttr(domSvg, 'data-open'),
      `React Svg XML data-open (${label})`,
    );
    assert.equal(
      parseAttr(svgNode.customPayload, 'aria-hidden'),
      parseAttr(domSvg, 'aria-hidden'),
      `React Svg XML aria-hidden (${label})`,
    );
  }
});

test('React reconciler forwards disabled/checked alongside aria-disabled/aria-checked in both prop orders on mount and update', () => {
  // Mirrors bake-core `attributes.rs` precedence so we verify the exact host attr stream + resolved state.
  const resolveHostState = (attrs: Map<string, string>) => {
    const disAttr = attrs.get('disabled');
    const ariaDis = attrs.get('aria-disabled');
    const disabled =
      disAttr !== undefined ? disAttr !== 'false' : ariaDis === 'true' || ariaDis === '1' || ariaDis === '';
    const chkAttr = attrs.get('checked');
    const ariaChk = attrs.get('aria-checked');
    const checked =
      chkAttr !== undefined
        ? chkAttr !== 'false'
        : ariaChk !== undefined
          ? ariaChk !== 'false' && ariaChk !== '0'
          : false;
    return { disabled, checked };
  };

  for (const [label, initialProps] of [
    ['disabled/checked first', { disabled: true, 'aria-disabled': false, checked: true, 'aria-checked': false }],
    ['aria-* first', { 'aria-disabled': false, disabled: true, 'aria-checked': false, checked: true }],
  ] as const) {
    const host = createMockHost();
    const renderer = createRenderer(host);
    const root = renderer.createRoot();

    // Initial mount: both native and aria-* attrs reach the host; native disabled/checked win.
    root.render(React.createElement('bake-switch', initialProps as any));
    const sw = host.root().children[0];
    assert.equal(sw.attrs.get('disabled'), 'true', `${label}: disabled attr sent`);
    assert.equal(sw.attrs.get('aria-disabled'), 'false', `${label}: aria-disabled="false" preserved`);
    assert.equal(sw.attrs.get('checked'), 'true', `${label}: checked attr sent`);
    assert.equal(sw.attrs.get('aria-checked'), 'false', `${label}: aria-checked="false" preserved`);
    assert.deepEqual(resolveHostState(sw.attrs), { disabled: true, checked: true }, `${label}: initial precedence`);

    // Update: removing `disabled` and `checked` clears native attrs so `aria-*` takes over cleanly.
    root.render(React.createElement('bake-switch', { 'aria-disabled': false, 'aria-checked': false } as any));
    assert.equal(sw.attrs.has('disabled'), false, `${label}: disabled cleared on removal`);
    assert.equal(sw.attrs.get('aria-disabled'), 'false', `${label}: aria-disabled retained`);
    assert.equal(sw.attrs.has('checked'), false, `${label}: checked cleared on removal`);
    assert.equal(sw.attrs.get('aria-checked'), 'false', `${label}: aria-checked retained`);
    assert.deepEqual(resolveHostState(sw.attrs), { disabled: false, checked: false }, `${label}: fallback to aria-*`);

    // Update: `aria-*="true"` works once native `disabled`/`checked` are absent.
    root.render(React.createElement('bake-switch', { 'aria-disabled': true, 'aria-checked': true } as any));
    assert.deepEqual(resolveHostState(sw.attrs), { disabled: true, checked: true }, `${label}: aria-* true fallback`);

    // Update: Switch `value={false}` writes explicit `checked="false"` which wins over `aria-checked="true"`.
    root.render(React.createElement('bake-switch', { value: false, 'aria-checked': true } as any));
    assert.equal(sw.attrs.get('checked'), 'false', `${label}: Switch value=false writes checked="false"`);
    assert.equal(sw.attrs.get('aria-checked'), 'true');
    assert.deepEqual(
      resolveHostState(sw.attrs),
      { disabled: false, checked: false },
      `${label}: Switch value=false wins`,
    );
  }
});

test('React retries the same rejected style and recovers on the same handle', () => {
  const { host } = inlineCssHost();
  const state = createRendererState();
  const handle = host.create(TAG_ID.Text);
  const props = { style: initialStyle };
  applyInitialOrHydratedProps(state, host, handle, 'bake-text', props);
  const update = (style) => applyUpdatedProps(state, host, handle, 'bake-text', props, { style });
  for (let i = 0; i < 2; i++) {
    assert.throws(() => update(rejectedStyle), /css-value/);
    assertApplied(handle, initialStyle);
  }
  update(recoveredStyle);
  assertApplied(handle, recoveredStyle);
});

test('the image reconciler checks CSS before applying size attributes', () => {
  const { host } = inlineCssHost();
  const state = createRendererState();
  const handle = host.create(TAG_ID.Image);
  const apply = (style) => applyInitialOrHydratedProps(state, host, handle, 'bake-image', { style, width: 50 });
  for (let i = 0; i < 2; i++) {
    assert.throws(() => apply(rejectedStyle), /css-value/);
    assert.equal(handle.styles.size, 0);
  }
  apply({ fontFamily: 'serif' });
  assert.equal(handle.styles.get(STYLE_KEY.width).value, 50);
});

test('React reuses checked CSS when only a numeric value changes', () => {
  const { host, seen } = inlineCssHost();
  const state = createRendererState();
  const handle = host.create(TAG_ID.Text);
  const props = { style: initialStyle };
  applyInitialOrHydratedProps(state, host, handle, 'bake-text', props);
  applyUpdatedProps(state, host, handle, 'bake-text', props, { style: { ...initialStyle, width: 11 } });
  assert.deepEqual(seen, ['font-family:monospace;']);
  assert.equal(handle.styles.get(STYLE_KEY.width).value, 11);
});
