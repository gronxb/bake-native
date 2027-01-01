import { test, onTestFinished } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import React, { createElement as h, useLayoutEffect, useState } from 'react';
import {
  createMockHost,
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_KEY,
  HANDLER_PRESS,
  HANDLER_SUBMIT,
  HANDLER_INPUT,
  STYLE_KEY,
  TAG_ID,
} from '@bake-native/core/host';
import { nativeHost } from '../test/native-host.ts';
import {
  ActivityIndicator,
  CustomView,
  Dimensions,
  KeyboardAvoidingView,
  KeyboardStickyView,
  KeyboardToolbar,
  List,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from './index.js';

test('React adopts baked tree with viewsCreatedOnAdopt === 0 and dispatches press updates', async () => {
  // Phase 1: Bake pass
  const bakerBn = createMockHost();
  const baker = nativeHost(bakerBn);

  function CounterApp() {
    const [n, setN] = useState(0);
    return React.createElement(
      View,
      { style: [{ flex: 1 }, { paddingHorizontal: 16 }] },
      React.createElement(
        Pressable,
        { onPress: () => setN((x) => x + 1), style: { height: 44 } },
        React.createElement(Text, { style: { width: 120, height: 24 } }, `Count: ${n}`),
      ),
    );
  }

  baker.render(React.createElement(CounterApp));
  const bakedCount = bakerBn._stats.nodesCreated;
  assert.equal(bakedCount, 3);

  // Phase 2: Hydrate against the baked tree
  const liveBn = createMockHost({ initialTree: bakerBn.root() });
  const live = nativeHost(liveBn);
  live.render(React.createElement(CounterApp));
  await new Promise<void>((r) => queueMicrotask(r));

  assert.equal(liveBn._stats.nodesCreated, 0, 'viewsCreatedOnAdopt MUST be 0');

  // Phase 3: Dispatch press event -> updates text directly in place without creating nodes
  const pressNode = bakerBn.root().children[0].children[0];
  const txtNode = pressNode.children[0];
  assert.equal(pressNode.kind, TAG_ID.View);
  assert.equal(pressNode.attrs.get('role'), 'button');
  assert.equal(txtNode.text, 'Count: 0');
  assert.equal(live.dispatch(liveBn.key(pressNode), 'press', 0), 1);
  assert.equal(txtNode.text, 'Count: 1');
  assert.equal(liveBn._stats.nodesCreated, 0);
});

test('toolbar binds its rendered height and clears a malformed replacement', () => {
  const bindings: number[][] = [];
  const bn = Object.assign(createMockHost(), {
    keyboardState: () => ({ state: 'willShow', visible: true, progress: 0, height: 0, targetHeight: 300 }),
    bindKeyboard: (_node: unknown, ...values: number[]) => bindings.push(values),
  });
  const root = nativeHost(bn);
  root.render(React.createElement(KeyboardToolbar));
  root.render(React.createElement(KeyboardToolbar, { style: { height: 58 }, offset: { opened: 8 } }));
  assert.deepEqual(bindings, [
    [5, 0, 44],
    [5, 8, 58],
  ]);
  root.render(React.createElement('bake-container', { 'data-bake-ime': '5:0:NaN' }));
  assert.deepEqual(bindings.at(-1), [0, 0, 0]);
});

test('keyboard views bind once, preserve user styles and release on disable', () => {
  const bindings: number[][] = [];
  const bn = Object.assign(createMockHost(), {
    bindKeyboard: (_node: unknown, ...values: number[]) => bindings.push(values),
  });
  const root = nativeHost(bn);
  const tree = (enabled: boolean) =>
    React.createElement(
      KeyboardAvoidingView,
      { enabled, behavior: 'position', keyboardVerticalOffset: 24 },
      React.createElement(KeyboardStickyView, {
        enabled,
        offset: { opened: 8, closed: 2 },
        style: { transform: 'translateY(7px)' },
      }),
    );
  root.render(tree(true));
  root.render(tree(true));
  assert.deepEqual(bindings.sort(), [
    [3, 24, 0],
    [4, 8, 2],
  ]);
  root.render(tree(false));
  assert.deepEqual(bindings.slice(2), [
    [0, 0, 0],
    [0, 0, 0],
  ]);
});

test('a dynamic Pressable uses a View on an injected host and respects disabled updates', () => {
  const bn = createMockHost();
  const renderer = nativeHost(bn);
  let presses = 0;
  const action = (disabled: boolean) =>
    React.createElement(Pressable, {
      disabled,
      onPress: () => presses++,
      style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }),
    });
  renderer.render(action(false));
  const node = bn.root().children[0];
  assert.equal(node.kind, TAG_ID.View);
  assert.equal(node.attrs.get('role'), 'button');
  renderer.dispatch(bn.key(node), 'press', 0);
  assert.equal(presses, 1);
  renderer.render(action(true));
  assert.equal(bn.root().children[0], node);
  renderer.dispatch(bn.key(node), 'press', 0);
  assert.equal(presses, 1);
});

test('RN drop-in APIs: StyleSheet, List slot rebinding, Switch, TextInput, Modal, mixed primitives and host bindings', () => {
  const bn = createMockHost();
  const renderer = nativeHost(bn);
  const styles = StyleSheet.create({
    box: { flex: 1, paddingHorizontal: 12 },
    active: { backgroundColor: '#2563eb' },
  });
  assert.equal(StyleSheet.absoluteFillObject.position, 'absolute');
  assert.ok(StyleSheet.hairlineWidth > 0 && StyleSheet.hairlineWidth <= 1);
  assert.equal(Platform.select({ macos: 'mac', default: 'other' }), 'mac');
  assert.ok(Dimensions.get('window').width > 0);

  const items = Array.from({ length: 500 }, (_, i) => ({ id: i, label: `Row ${i}` }));
  let lastInput = '';
  let lastSwitch = false;
  let lastPressed = -1;

  function Screen() {
    const [open, setOpen] = useState(true);
    const isActive = true;
    return React.createElement(
      SafeAreaView,
      { edges: [], style: [styles.box, isActive && styles.active] },
      React.createElement(
        'bake-container',
        { className: 'web-card', style: { paddingVertical: 8 } },
        React.createElement('bake-text', null, 'Mixed Web'),
      ),
      React.createElement(TextInput, {
        placeholder: 'Search',
        onChangeText: (t) => {
          lastInput = t;
        },
      }),
      React.createElement(Switch, {
        value: false,
        onValueChange: (v) => {
          lastSwitch = v;
        },
      }),
      React.createElement(ActivityIndicator, { size: 'small' }),
      React.createElement(List<(typeof items)[number]>, {
        data: items,
        itemHeight: 64,
        style: { height: 320 },
        initialCount: 20,
        renderItem: ({ item }) =>
          React.createElement(
            TouchableOpacity,
            {
              onPress: () => {
                lastPressed = item.id;
              },
            },
            React.createElement(Text, null, item.label),
          ),
      }),
      React.createElement(
        Modal,
        { visible: open, onRequestClose: () => setOpen(false) },
        React.createElement(Text, null, 'Modal body'),
      ),
    );
  }

  renderer.render(React.createElement(Screen));

  const root = bn.root().children[0];
  assert.equal(root.kind, TAG_ID.View);
  assert.equal(root.styles.get(STYLE_KEY.paddingLeft).value, 12);
  assert.equal(root.styles.get(STYLE_KEY.backgroundColor).value, 0xff2563eb);

  // Primitive child coexists with RN inline style
  const webDiv = root.children[0];
  assert.equal(webDiv.kind, TAG_ID.View);
  assert.equal(webDiv.className, 'web-card');
  assert.equal(webDiv.styles.get(STYLE_KEY.paddingTop).value, 8);

  // TextInput & Switch events
  const inputNode = root.children[1];
  const switchNode = root.children[2];
  assert.equal(renderer.dispatch(bn.key(inputNode), 'input', 0, 'bitcoin'), 1);
  assert.equal(lastInput, 'bitcoin');
  assert.equal(renderer.dispatch(bn.key(switchNode), 'change', 1), 1);
  assert.equal(lastSwitch, true);

  // Native list recycler: 20 pooled slots + per-slot onBind(slot 0 -> row 150) updates ONLY slot 0!
  const listNode = root.children[4];
  assert.equal(listNode.kind, TAG_ID.List);
  assert.equal(listNode.styles.get(STYLE_KEY.listItemCount).value, 500);
  assert.equal(listNode.styles.get(STYLE_KEY.listItemHeight).value, 64);
  assert.equal(listNode.children.length, 20);

  const slot0 = listNode.children[0];
  const slot0TextBefore = slot0.children[0].children[0].text;
  assert.equal(slot0TextBefore, 'Row 0');

  const slot = 0;
  const packedBind = slot * 16777216 + 150;
  assert.equal(renderer.dispatch(bn.key(listNode), 'bind', packedBind), 1);
  assert.equal(slot0.children[0].children[0].text, 'Row 150');
  assert.equal(renderer.dispatch(bn.key(slot0.children[0]), 'press', 0), 1);
  assert.equal(lastPressed, 150);

  // Modal dismiss event hides modal
  const modalNode = root.children[5];
  assert.equal(modalNode.kind, TAG_ID.Modal);
  assert.equal(modalNode.modalOpen, true);
  assert.equal(renderer.dispatch(bn.key(modalNode), 'dismiss', 0), 1);
});

test('resizing a multiline TextInput updates its row count without replacing the input', () => {
  const bn = createMockHost();
  const root = nativeHost(bn);
  root.render(React.createElement('bake-textinput', { multiline: true, rows: 3 }));
  const field = bn.root().children[0];
  assert.equal(field.kind, TAG_ID.TextInput);
  assert.equal(field.attrs.get('multiline'), 'true');
  assert.equal(JSON.parse(field.customPayload).multiline, true);
  assert.equal(field.attrs.get('rows'), '3');
  root.render(React.createElement('bake-textinput', { multiline: true, rows: 1 }));
  assert.equal(field.attrs.get('rows'), '1');
});

test('controlled TextInput with onChange receives keystrokes on input events without duplicate blur change', () => {
  const bn = createMockHost();
  const renderer = nativeHost(bn);
  const seen = [];

  function CodeForm() {
    const [code, setCode] = React.useState('');
    return React.createElement('bake-textinput', {
      value: code,
      placeholder: '000000',
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.value.replace(/\D/g, '').slice(0, 6);
        seen.push(next);
        setCode(next);
      },
    });
  }

  renderer.render(React.createElement(CodeForm));
  const inputNode = bn.root().children[0];
  assert.ok((inputNode.handlers & HANDLER_INPUT) !== 0, 'text input with onChange must register HANDLER_INPUT');

  // Typing digits via native `input` events invokes React `onChange` and updates controlled value
  assert.equal(renderer.dispatch(bn.key(inputNode), 'input', 0, '1'), 1);
  assert.equal(renderer.dispatch(bn.key(inputNode), 'input', 0, '12a'), 1);
  assert.equal(inputNode.attrs.get('value'), '12');
  assert.deepEqual(seen, ['1', '12']);

  // Blur `change` with the same value does not double-fire `onChange`
  assert.equal(inputNode.handlers & HANDLER_CHANGE, 0);
  assert.equal(renderer.dispatch(bn.key(inputNode), 'change', 0, '12'), 0);
  assert.deepEqual(seen, ['1', '12']);
});

test('React forwards viewBox, data-* and aria-* on SVG, View and Text across updates and removals', () => {
  const bn = createMockHost();
  const root = nativeHost(bn);
  const writes = [];
  const attr = bn.attr;
  bn.attr = (handle, name, value) => {
    writes.push(['attr', name, value]);
    attr(handle, name, value);
  };
  root.render(
    h('svg', {
      viewBox: '0 0 24 24',
      preserveAspectRatio: 'xMidYMid meet',
      strokeWidth: 2,
      opacity: '0.5',
      'data-foo': 'bar',
      'aria-label': 'Alert icon',
    }),
  );
  const svg = bn.root().children[0];
  assert.deepEqual(writes.splice(0), [
    ['attr', 'viewBox', '0 0 24 24'],
    ['attr', 'preserveAspectRatio', 'xMidYMid meet'],
    ['attr', 'data-foo', 'bar'],
    ['attr', 'aria-label', 'Alert icon'],
  ]);
  root.render(h('svg', { viewBox: '0 0 16 16', 'data-foo': 'baz' }));
  assert.equal(bn.root().children[0], svg);
  assert.deepEqual(writes.splice(0), [
    ['attr', 'viewBox', '0 0 16 16'],
    ['attr', 'data-foo', 'baz'],
    ['attr', 'preserveAspectRatio', null],
    ['attr', 'aria-label', null],
  ]);
  for (const type of ['bake-container', 'bake-text']) {
    root.render(h(type, { 'data-n': '1', 'data-foo': 'bar', 'aria-label': 'Close' }));
    assert.deepEqual(writes.splice(0), [
      ['attr', 'data-n', '1'],
      ['attr', 'data-foo', 'bar'],
      ['attr', 'aria-label', 'Close'],
    ]);
  }
});

test('React native host matches real react-dom/server for data-* and aria-* across false/true/0/""/null/undefined', () => {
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
    const root = nativeHost(host);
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
    const root = nativeHost(host);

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

test('React creates no node for a view the host did not register', () => {
  const bn = createMockHost();
  const { createCustom } = bn;
  const created: number[] = [];
  Object.assign(bn, {
    invokeModule: (_module: string, _method: string, [id]: [number]) => id === 1234,
    createCustom(id: number) {
      created.push(id);
      return createCustom.call(bn, id);
    },
  });
  const app = nativeHost(bn);
  app.render(h(CustomView, { customTypeId: 1234 }));
  assert.throws(
    () => app.render(h(View, null, h(CustomView, { customTypeId: 1235 }))),
    /1235 is not registered on this host/,
  );
  assert.deepEqual(created, [1234]);
});

test('CustomView refuses points and names customPayload', () => {
  const app = nativeHost(createMockHost());
  assert.throws(
    () => app.render(React.createElement(CustomView, { customTypeId: 201, points: [1, 2] })),
    /`points` on an app-registered custom view .*customPayload/,
  );
});

test('CustomView creates customTypeId node, syncs customPayload, and delivers custom native events via onCustomEvent', () => {
  const bn = createMockHost();
  const renderer = nativeHost(bn);
  const received: Array<{ type: string; detail: any }> = [];

  function CameraHost({ active }: { active: boolean }) {
    return React.createElement(CustomView, {
      customTypeId: 201,
      customPayload: { active, facing: 'back' },
      onCustomEvent: (e: any) => received.push({ type: e.type, detail: e.detail }),
      style: { flex: 1 },
    });
  }

  renderer.render(React.createElement(CameraHost, { active: true }));
  const customNode = bn.root().children[0];
  assert.equal(customNode.kind, TAG_ID.Custom);
  assert.equal(customNode.customTypeId, 201);
  assert.equal(customNode.customPayload, JSON.stringify({ active: true, facing: 'back' }));

  assert.equal(
    renderer.dispatch(
      bn.key(customNode),
      'barcodeScanned',
      0,
      JSON.stringify({ type: 'qr', data: 'codex-relay://pair?serverUrl=https://a.test' }),
    ),
    1,
  );
  assert.equal(
    renderer.dispatch(
      bn.key(customNode),
      'permission',
      0,
      JSON.stringify({ granted: true, status: 'granted', canAskAgain: true }),
    ),
    1,
  );
  assert.deepEqual(received, [
    { type: 'barcodeScanned', detail: { type: 'qr', data: 'codex-relay://pair?serverUrl=https://a.test' } },
    { type: 'permission', detail: { granted: true, status: 'granted', canAskAgain: true } },
  ]);

  renderer.render(React.createElement(CameraHost, { active: false }));
  assert.equal(customNode.customPayload, JSON.stringify({ active: false, facing: 'back' }));
});

test('React emits ZERO warnings when useLayoutEffect adds or removes a child on mount after exact hydration', () => {
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
  onTestFinished(() => {
    console.warn = origWarn;
  });

  function DynamicOnMount({ trigger }: { trigger: boolean }) {
    const [mounted, setMounted] = useState(false);
    useLayoutEffect(() => {
      if (trigger) setMounted(true);
    }, [trigger]);
    return React.createElement(
      View,
      null,
      !mounted && React.createElement(Text, null, 'Initial'),
      mounted && React.createElement(Text, null, 'After layout effect'),
    );
  }

  // Bake pass (no layout effect fired during bake)
  const baker = createMockHost();
  nativeHost(baker).render(React.createElement(DynamicOnMount, { trigger: false }));

  // Live hydration matches initial render, then useLayoutEffect swaps the child post-commit
  const live = createMockHost({ initialTree: baker.root() });
  nativeHost(live).render(React.createElement(DynamicOnMount, { trigger: true }));

  assert.equal(baker.root().children[0].children.length, 1);
  assert.equal(baker.root().children[0].children[0].text, 'After layout effect');
  assert.deepEqual(warnings, [], 'post-hydration useLayoutEffect mutations must not trigger hydration warnings');
});

test('native key events share refs, bubble through the form and respect cancellation', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const form = React.createRef<any>();
  const field = React.createRef<any>();
  const log = [];
  let last;
  function record(e) {
    assert.equal(e.target, field.current);
    assert.equal(e.currentTarget, e.eventPhase === 2 ? field.current : form.current);
    log.push([e.type, e.eventPhase, e.target.value, e.key, e.code, e.keyCode]);
    last = e;
    if (e.key === 'Escape') e.stopPropagation();
    if (e.type === 'keydown') e.preventDefault();
  }
  host.render(
    h(
      'bake-container',
      { ref: form, onFocus: record, onKeyDown: record, onSubmit: record },
      h('bake-textinput', { ref: field, onFocus: record, onInput: record, onKeyDown: record, onSubmit: record }),
    ),
  );
  const key = bn.key(bn.root().children[0].children[0]);
  host.dispatch(key, 'focus');
  assert.deepEqual(
    log.map((e) => e.slice(0, 2)),
    [
      ['focus', 2],
      ['focus', 3],
    ],
  );
  assert.equal(last.currentTarget, null);
  log.length = 0;
  host.dispatch(key, 'input', 0, 'draft');
  assert.equal(
    host.dispatch(key, 'keydown', 13, JSON.stringify({ key: 'Enter', code: 'Enter', keyCode: 13, value: 'edited' })),
    3,
  );
  assert.equal(host.dispatch(key, 'keydown', 27, JSON.stringify({ key: 'Escape', code: 'Escape', keyCode: 27 })), 3);
  host.dispatch(key, 'submit', 0, 'final');
  assert.deepEqual(
    log.map((e) => e.slice(0, 3)),
    [
      ['input', 2, 'draft'],
      ['keydown', 2, 'edited'],
      ['keydown', 3, 'edited'],
      ['keydown', 2, 'edited'],
      ['submit', 2, 'final'],
      ['submit', 3, 'final'],
    ],
  );
  assert.deepEqual(log[1].slice(3), ['Enter', 'Enter', 13]);
  assert.equal(last.currentTarget, null);
});

test('SVG escapes descendants, keeps listeners and root opacity out of XML and reuses its adopted view', () => {
  const icon = (fill: string) =>
    h(
      'svg',
      { style: { opacity: 0.6 }, onClick() {} },
      h('g', { strokeWidth: 2 }, h('title', null, 'A & B')),
      h('path', { id: '"<', fill, fillRule: 'evenodd', onClick() {} }),
    );
  const bn = createMockHost();
  nativeHost(bn).render(icon('red'));
  const node = bn.root().children[0];
  assert.equal(node.kind, TAG_ID.Svg);
  assert.equal(node.styles.get(STYLE_KEY.opacity).value, 0.6);
  const xml =
    '<svg><g stroke-width="2"><title>A &amp; B</title></g><path id="&quot;&lt;" fill="red" fill-rule="evenodd"/></svg>';
  assert.equal(node.customPayload, xml);
  assert.equal(bn._stats.nodesCreated, 1);
  const live = createMockHost({ initialTree: bn.root() });
  const root = nativeHost(live);
  root.render(icon('red'));
  root.render(icon('blue'));
  assert.equal(node.customPayload, xml.replace('red', 'blue'));
  assert.equal(live._stats.nodesCreated, 0);
});

test('React heals structural mismatches and reports the baked and live text', () => {
  const warnings = [];
  const previous = globalThis.__bakeReportWarning;
  globalThis.__bakeReportWarning = (report) => warnings.push(report);
  onTestFinished(() => {
    globalThis.__bakeReportWarning = previous;
  });
  const bn = createMockHost();
  nativeHost(bn).render(h(View, null, h(Text, null, 'Old'), h(Text, null, 'Extra')));
  bn.setHydrationTree(bn.root());
  nativeHost(bn).render(h(View, null, h(Text, null, 'New')));
  const node = bn.root().children[0];
  assert.equal(node.children.length, 1);
  assert.equal(node.children[0].text, 'New');
  assert.ok(warnings.some((w) => w.code === 'hydration-mismatch' && /Old/.test(w.message) && /New/.test(w.message)));
  const before = bn._stats.nodesCreated;
  bn.setHydrationTree(bn.root());
  nativeHost(bn).render(h('bake-scroll', null, h(Text, null, 'New structure')));
  assert.equal(bn.root().children.length, 1);
  assert.equal(bn.root().children[0].kind, TAG_ID.ScrollView);
  assert.equal(bn.root().children[0].children[0].text, 'New structure');
  assert.ok(bn._stats.nodesCreated > before);
});

test('React forwards native key, focus, submit, input and checkbox change masks', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const listen = () => {};
  host.render(
    h(
      'bake-container',
      { onFocus: listen, onKeyDown: listen, onSubmit: listen },
      h('bake-textinput', { onInput: listen, onSubmit: listen }),
      h('bake-custom', { customTypeId: 10, onChange: listen }),
    ),
  );
  const form = bn.root().children[0];
  assert.equal(form.handlers, HANDLER_FOCUS | HANDLER_KEY | HANDLER_SUBMIT);
  assert.equal(form.children[0].handlers, HANDLER_FOCUS | HANDLER_BLUR | HANDLER_INPUT | HANDLER_SUBMIT);
  assert.equal(form.children[1].handlers, HANDLER_PRESS | HANDLER_CHANGE);
});

test('React onKeyDownCapture precedes the target key handler', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const order = [];
  host.render(
    h(
      'bake-container',
      { onKeyDownCapture: () => order.push('capture') },
      h('bake-textinput', { onKeyDown: () => order.push('target') }),
    ),
  );
  host.dispatch(bn.key(bn.root().children[0].children[0]), 'keydown', 65, 'A');
  assert.deepEqual(order, ['capture', 'target']);
});

test('React Modal stays open across native requests when onRequestClose is the only handler', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const seen = [];
  host.render(
    h(Modal, {
      visible: true,
      onRequestClose: (event?: { type: string }) => {
        seen.push(event.type);
      },
    }),
  );
  const modal = bn.root().children[0];
  assert.equal(modal.handlers, HANDLER_DISMISS);
  for (const [key, type] of [
    [0, 'closerequest'],
    [bn.key(bn.root()), 'closerequest'],
    [0, 'dismiss'],
    [bn.key(modal), 'dismiss'],
  ]) {
    assert.equal(host.dispatch(key, type), 1);
    assert.equal(modal.modalOpen, true);
  }
  assert.deepEqual(seen, ['requestclose', 'requestclose', 'requestclose', 'dismiss']);
  assert.equal(bn._stats.hideOverlayCalls, 0);
});

test.each([
  ['Hello', ''],
  ['', 'Hello'],
])('React hydrates baked "%s" as "%s" and warns', (before, after) => {
  const baker = createMockHost();
  nativeHost(baker).render(h(Text, null, before));
  const node = baker.root().children[0];
  assert.equal(node.text, before);
  const warnings = [];
  const warn = console.warn;
  console.warn = (message) => warnings.push(message);
  onTestFinished(() => {
    console.warn = warn;
  });
  const live = createMockHost({ initialTree: baker.root() });
  nativeHost(live).render(h(Text, null, after));
  assert.equal(node.text, after);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('text mismatch: baked "' + before + '" vs client "' + after + '"'));
});
