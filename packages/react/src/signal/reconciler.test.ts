import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CUSTOM_TYPE,
  computeHbcIdentity,
  createMockHost,
  encodeBaked,
  HANDLER_BUTTON,
  HANDLER_CHANGE,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_PRESS,
  HANDLER_SUBMIT,
  STYLE_KEY,
  TAG_ID,
  UNIT_POINT,
} from '@bake-native/core/host';
import { createRenderer, List } from '@bake-native/react/signal';
import {
  ActivityIndicator,
  CustomView,
  Dimensions,
  ImageBackground,
  KeyboardAvoidingView,
  KeyboardStickyView,
  KeyboardToolbar,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from '../index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../..');

test('hydrateRoot adopts baked tree with viewsCreatedOnAdopt === 0 and dispatches press updates', async () => {
  // Phase 1: Bake pass
  const bakerBn = createMockHost();
  const baker = createRenderer(bakerBn);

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

  baker.createRoot().render(React.createElement(CounterApp));
  const bakedCount = bakerBn._stats.nodesCreated;
  assert.equal(bakedCount, 3);

  // Phase 2: Hydrate against the baked tree
  const liveBn = createMockHost({ initialTree: bakerBn.root() });
  const live = createRenderer(liveBn);
  const res = live.hydrateRoot(React.createElement(CounterApp), { hydrationStrategy: 'load' });
  await new Promise<void>((r) => queueMicrotask(r));

  assert.equal(res.hydrated, true);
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
  const env = globalThis as Record<string, unknown>;
  const previous = env.__bn;
  env.__bn = bn;
  onTestFinished(() => {
    env.__bn = previous;
  });
  const root = createRenderer(bn).createRoot();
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
  const env = globalThis as Record<string, unknown>;
  const previous = env.__bn;
  env.__bn = bn;
  onTestFinished(() => {
    env.__bn = previous;
  });
  const root = createRenderer(bn).createRoot();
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

test('a Pressable of any role is a button in the masks this reconciler sends, baked and adopted', () => {
  const App = () =>
    React.createElement(
      View,
      null,
      React.createElement(Pressable, { role: 'tab', onPress() {} }),
      React.createElement(Pressable, { role: 'tab', disabled: true }),
      React.createElement(View, { role: 'button', onClick() {} }),
    );
  const masks = (host: ReturnType<typeof createMockHost>, mount: (bn: typeof host) => void) => {
    const sent: number[] = [];
    mount({ ...host, handlers: (node, mask) => (sent.push(mask), host.handlers(node, mask)) });
    return sent;
  };
  const expected = [HANDLER_BUTTON | HANDLER_PRESS, HANDLER_BUTTON, HANDLER_PRESS];
  const baker = createMockHost();
  assert.deepEqual(
    masks(baker, (bn) => createRenderer(bn).createRoot().render(React.createElement(App))),
    expected,
  );
  assert.ok(baker.root().children[0].children.every((node) => !node.attrs.has('data-bake-button')));
  const live = createMockHost({ initialTree: baker.root() });
  assert.deepEqual(
    masks(live, (bn) => createRenderer(bn).hydrateRoot(React.createElement(App))),
    expected,
  );
  assert.equal(live._stats.nodesCreated, 0);
});

test('a dynamic Pressable uses a View on an injected host and respects disabled updates', () => {
  const bn = createMockHost();
  const renderer = createRenderer(bn);
  const root = renderer.createRoot();
  let presses = 0;
  const action = (disabled: boolean) =>
    React.createElement(Pressable, {
      disabled,
      onPress: () => presses++,
      style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }),
    });
  root.render(action(false));
  const node = bn.root().children[0];
  assert.equal(node.kind, TAG_ID.View);
  assert.equal(node.attrs.get('role'), 'button');
  renderer.dispatch(bn.key(node), 'press', 0);
  assert.equal(presses, 1);
  root.render(action(true));
  assert.equal(bn.root().children[0], node);
  renderer.dispatch(bn.key(node), 'press', 0);
  assert.equal(presses, 1);
});

test('hydrateRoot structural mismatch falls back cleanly via clearContainer', () => {
  const bakerBn = createMockHost();
  globalThis.__bn = bakerBn;
  const baker = createRenderer(bakerBn);
  baker.createRoot().render(React.createElement(View, null, React.createElement(Text, null, 'Old')));

  const liveBn = createMockHost({ initialTree: bakerBn.root() });
  globalThis.__bn = liveBn;
  const live = createRenderer(liveBn);
  live.hydrateRoot(React.createElement('bake-scroll', null, React.createElement('bake-text', null, 'New structure')), {
    onRecoverableError() {},
  });

  assert.ok(liveBn._stats.clearCalls >= 1, 'structural mismatch must clearContainer');
  assert.ok(liveBn._stats.nodesCreated > 0, 'fresh nodes created after fallback');
});

test('RN drop-in APIs: StyleSheet, List per-slot onBind/onUnbind, Switch, TextInput, Modal, mixed primitives and host bindings', () => {
  const bn = createMockHost();
  globalThis.__bn = bn;
  const renderer = createRenderer(bn);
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
      React.createElement(List, {
        data: items,
        itemHeight: 64,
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

  renderer.createRoot().render(React.createElement(Screen));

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

test('JS-written binary .baked loads on real Rust bake-core + Hermes via bake-headless with viewsCreatedOnAdopt === 0', () => {
  const targetDir = process.env.CARGO_TARGET_DIR || join(repoRoot, 'native/rust/target');
  const binPath = join(targetDir, 'debug', process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless');
  if (!existsSync(binPath)) {
    return; // skip if Rust headless binary not built yet
  }
  const bn = createMockHost();
  const rootBox = bn.create(TAG_ID.View);
  bn.style(rootBox, STYLE_KEY.flex, 1, UNIT_POINT);
  const txt = bn.create(TAG_ID.Text);
  bn.style(txt, STYLE_KEY.width, 140, UNIT_POINT);
  bn.style(txt, STYLE_KEY.height, 24, UNIT_POINT);
  bn.text(txt, 'Cross-Checked JS->Rust');
  bn.insert(rootBox, txt, null);
  bn.insert(bn.root(), rootBox, null);

  const dir = mkdtempSync(join(tmpdir(), 'bn2-cross-'));
  const bakedPath = join(dir, 'app.baked');
  const bundlePath = join(dir, 'app.js');
  const bundleSrc = `
    var tree = __bn.takeHydrationTree();
    if (!tree || tree.children.length !== 1) throw new Error('missing baked tree');
    var t = tree.children[0].children[0].h;
    __bn.text(t, 'Cross-Checked JS->Rust');
    __bn.commit();
  `;
  const bundleBytes = new TextEncoder().encode(bundleSrc);
  const hbcId = computeHbcIdentity(bundleBytes);
  writeFileSync(bakedPath, encodeBaked(bn.root(), { refWidth: 390, refHeight: 844, hbcIdentity: hbcId }));
  writeFileSync(bundlePath, bundleBytes);

  const out = execFileSync(binPath, ['--bundle', bundlePath, '--baked', bakedPath], { encoding: 'utf8' });
  const parsed = JSON.parse(out.trim());
  assert.equal(parsed.bakedLoaded, true);
  assert.equal(parsed.viewsBeforeHermes, 2);
  assert.equal(parsed.viewsCreatedOnAdopt, 0, 'JS-encoded .baked must adopt with 0 views created on real Hermes!');
});

test('reconciler DOM event bubbling, target/currentTarget, JSON keydown, submit, input, and stopPropagation', async () => {
  const bn = createMockHost();
  const renderer = createRenderer(bn);

  const log = [];
  let formRefVal = null;
  let fieldRefVal = null;
  let stopNextKey = false;
  let capturedPostDispatch = [];

  function FormApp() {
    const formRef = useRef(null);
    const fieldRef = useRef(null);
    return React.createElement(
      'bake-container',
      {
        id: 'login-form',
        ref: (el) => {
          formRef.current = el;
          formRefVal = el;
        },
        'data-testid': 'form',
        'data-form-role': 'primary',
        onFocus: (e) => {
          log.push({
            at: 'form:focus',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === formRef.current,
            targetId: e.target.id,
            currentId: e.currentTarget.id,
            datasetRole: e.currentTarget.dataset.formRole,
            attrTestId: e.currentTarget.getAttribute('data-testid'),
            tagName: e.currentTarget.tagName,
          });
          capturedPostDispatch.push(e);
        },
        onKeyDown: (e: any) => {
          log.push({
            at: 'form:keydown',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === formRef.current,
            key: e.key,
            code: e.code,
            keyCode: e.keyCode,
            value: e.target.value,
          });
        },
        onSubmit: (e) => {
          log.push({
            at: 'form:submit',
            sameCurrent: e.currentTarget === formRef.current,
            value: e.target.value,
          });
        },
      },
      React.createElement('bake-textinput', {
        id: 'email-field',
        type: 'email',
        defaultValue: 'init',
        ref: (el) => {
          fieldRef.current = el;
          fieldRefVal = el;
        },
        onFocus: (e) => {
          log.push({
            at: 'field:focus',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === fieldRef.current,
            type: e.target.type,
            tagName: e.target.tagName,
          });
        },
        onInput: (e: any) => {
          log.push({
            at: 'field:input',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === fieldRef.current,
            value: e.target.value,
            currentValue: e.currentTarget.value,
          });
        },
        onKeyDown: (e: any) => {
          log.push({
            at: 'field:keydown',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === fieldRef.current,
            key: e.key,
            code: e.code,
            keyCode: e.keyCode,
            value: e.target.value,
          });
          if (stopNextKey) e.stopPropagation();
        },
        onSubmit: (e) => {
          log.push({
            at: 'field:submit',
            sameTarget: e.target === fieldRef.current,
            sameCurrent: e.currentTarget === fieldRef.current,
            value: e.target.value,
          });
        },
      }),
      React.createElement('bake-custom', {
        customTypeId: CUSTOM_TYPE.Checkbox,
        onChange: (e) => {
          log.push({ at: 'check:change', checked: e.target.checked, currentChecked: e.currentTarget.checked });
        },
      }),
    );
  }

  renderer.createRoot().render(React.createElement(FormApp));

  const formNode = bn.root().children[0];
  const fieldNode = formNode.children[0];
  const checkNode = formNode.children[1];

  // Verify handler bitmasks
  assert.ok((formNode.handlers & HANDLER_FOCUS) !== 0, 'form registers HANDLER_FOCUS');
  assert.ok((formNode.handlers & HANDLER_KEY) !== 0, 'form registers HANDLER_KEY');
  assert.ok((formNode.handlers & HANDLER_SUBMIT) !== 0, 'form registers HANDLER_SUBMIT');
  assert.ok((fieldNode.handlers & HANDLER_INPUT) !== 0, 'field registers HANDLER_INPUT');
  assert.ok((fieldNode.handlers & HANDLER_KEY) !== 0, 'field registers HANDLER_KEY');
  assert.ok((checkNode.handlers & HANDLER_CHANGE) !== 0, 'checkbox registers HANDLER_CHANGE');

  // Verify stable DOM wrapper & defaultValue
  assert.ok(formRefVal && fieldRefVal);
  assert.equal(fieldRefVal.value, 'init');

  // 1. Focus bubbles from field -> form with accurate target & currentTarget
  assert.equal(renderer.dispatch(bn.key(fieldNode), 'focus', 0), 1);
  assert.equal(log.length, 2);
  assert.deepEqual(log[0], {
    at: 'field:focus',
    sameTarget: true,
    sameCurrent: true,
    type: 'email',
    tagName: 'BAKE-TEXTINPUT',
  });
  assert.deepEqual(log[1], {
    at: 'form:focus',
    sameTarget: true,
    sameCurrent: true,
    targetId: 'email-field',
    currentId: 'login-form',
    datasetRole: 'primary',
    attrTestId: 'form',
    tagName: 'BAKE-CONTAINER',
  });
  // currentTarget MUST be null after dispatch completes
  assert.equal(capturedPostDispatch[0].currentTarget, null);

  // 2. Input updates target.value
  log.length = 0;
  assert.equal(renderer.dispatch(bn.key(fieldNode), 'input', 0, 'alice@example.com'), 1);
  assert.deepEqual(log, [
    {
      at: 'field:input',
      sameTarget: true,
      sameCurrent: true,
      value: 'alice@example.com',
      currentValue: 'alice@example.com',
    },
  ]);

  // 3. Keydown JSON payload parses key/code/keyCode/value and bubbles to form
  log.length = 0;
  const keyJson = JSON.stringify({ key: 'Enter', code: 'Enter', keyCode: 13, value: 'alice@example.com!' });
  assert.equal(renderer.dispatch(bn.key(fieldNode), 'keydown', 13, keyJson), 1);
  assert.deepEqual(log, [
    {
      at: 'field:keydown',
      sameTarget: true,
      sameCurrent: true,
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      value: 'alice@example.com!',
    },
    {
      at: 'form:keydown',
      sameTarget: true,
      sameCurrent: true,
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      value: 'alice@example.com!',
    },
  ]);

  // 4. stopPropagation halts bubbling before form
  log.length = 0;
  stopNextKey = true;
  assert.equal(
    renderer.dispatch(bn.key(fieldNode), 'keydown', 27, JSON.stringify({ key: 'Escape', code: 'Escape', keyCode: 27 })),
    1,
  );
  assert.equal(log.length, 1);
  assert.equal(log[0].at, 'field:keydown');
  stopNextKey = false;

  // 5. Submit updates target.value and bubbles to parent form
  log.length = 0;
  assert.equal(renderer.dispatch(bn.key(fieldNode), 'submit', 0, 'final-text'), 1);
  assert.deepEqual(log, [
    { at: 'field:submit', sameTarget: true, sameCurrent: true, value: 'final-text' },
    { at: 'form:submit', sameCurrent: true, value: 'final-text' },
  ]);

  // 6. Checkbox change updates boolean checked
  log.length = 0;
  assert.equal(renderer.dispatch(bn.key(checkNode), 'change', 1), 1);
  assert.deepEqual(log, [{ at: 'check:change', checked: true, currentChecked: true }]);
});

test('reconciler onLayout flushes after commit and chains globalThis.__bnOnViewportChange', () => {
  const prevHook = globalThis.__bnOnViewportChange;
  let prevHookCalls = 0;
  globalThis.__bnOnViewportChange = () => {
    prevHookCalls++;
  };

  try {
    const bn = createMockHost();
    let currentRect = { x: 0, y: 0, width: 0, height: 0 };
    bn.rect = () => currentRect;

    const renderer = createRenderer(bn);
    const layouts = [];

    function Stage() {
      return React.createElement('bake-container', {
        onLayout: (e: any) =>
          layouts.push({ x: e.x, y: e.y, width: e.width, height: e.height, native: e.nativeEvent.layout }),
      } as any);
    }

    const root = renderer.createRoot();
    root.render(React.createElement(Stage));

    // Initial 0x0 viewport should NOT fire onLayout
    assert.equal(layouts.length, 0);

    // Native finishes layoutSubviews / set_viewport -> calls __bnOnViewportChange
    currentRect = { x: 0, y: 64, width: 390, height: 780 };
    globalThis.__bnOnViewportChange(390, 844);
    assert.equal(prevHookCalls, 1, 'existing __bnOnViewportChange hook must be chained');
    assert.equal(layouts.length, 1);
    assert.deepEqual(layouts[0], {
      x: 0,
      y: 64,
      width: 390,
      height: 780,
      native: { x: 0, y: 64, width: 390, height: 780 },
    });

    // Unchanged rect should not re-fire
    globalThis.__bnOnViewportChange(390, 844);
    assert.equal(layouts.length, 1);

    // Resized viewport fires again
    currentRect = { x: 0, y: 44, width: 844, height: 346 };
    globalThis.__bnOnViewportChange(844, 390);
    assert.equal(layouts.length, 2);
    assert.equal(layouts[1].width, 844);

    // Unmount removes node from layoutEntries
    root.unmount();
    currentRect = { x: 0, y: 0, width: 100, height: 100 };
    globalThis.__bnOnViewportChange(100, 100);
    assert.equal(layouts.length, 2);
  } finally {
    globalThis.__bnOnViewportChange = prevHook;
  }
});

test('reconciler forwards inline CSS env()/calc()/max()/min()/clamp()/var() via bn.attr(h, "style", ...)', () => {
  const bn = createMockHost();
  const renderer = createRenderer(bn);

  function SafeScreen({ inset }) {
    return React.createElement('bake-container', {
      style: inset
        ? {
            flex: 1,
            paddingTop: 'env(safe-area-inset-top)',
            paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)',
            width: 'min(100%, 420px)',
            color: 'var(--fg)',
          }
        : {
            flex: 1,
            paddingTop: 12,
            color: '#111111',
          },
    });
  }

  const root = renderer.createRoot();
  root.render(React.createElement(SafeScreen, { inset: true }));

  const divNode = bn.root().children[0];
  assert.equal(divNode.styles.get(STYLE_KEY.flex).value, 1);
  assert.equal(
    divNode.styles.has(STYLE_KEY.paddingTop),
    false,
    'env() paddingTop must not be encoded as numeric style',
  );
  assert.equal(divNode.styles.has(STYLE_KEY.color), false, 'var() color must not be encoded as transparent 0');
  const styleAttr = divNode.attrs.get('style') || '';
  assert.ok(
    styleAttr.includes('padding-top:env(safe-area-inset-top);'),
    `expected padding-top env(), got: ${styleAttr}`,
  );
  assert.ok(
    styleAttr.includes('padding-bottom:calc(env(safe-area-inset-bottom) + 8px);'),
    `expected padding-bottom calc(env()), got: ${styleAttr}`,
  );
  assert.ok(styleAttr.includes('width:min(100%, 420px);'), `expected width min(), got: ${styleAttr}`);
  assert.ok(styleAttr.includes('color:var(--fg);'), `expected color var(), got: ${styleAttr}`);

  // Updating back to plain numeric styles clears style attr and applies numeric styles
  root.render(React.createElement(SafeScreen, { inset: false }));
  assert.equal(divNode.attrs.has('style'), false, 'style attr cleared when CSS functions are removed');
  assert.equal(divNode.styles.get(STYLE_KEY.paddingTop).value, 12);
  assert.equal(divNode.styles.get(STYLE_KEY.color).value, 0xff111111);
});

test('resizing a multiline TextInput updates its row count without replacing the input', () => {
  const bn = createMockHost();
  const root = createRenderer(bn).createRoot();
  root.render(React.createElement('bake-textinput', { multiline: true, rows: 3 }));
  const field = bn.root().children[0];
  assert.equal(field.kind, TAG_ID.TextInput);
  assert.equal(field.attrs.get('multiline'), 'true');
  assert.equal(JSON.parse(field.customPayload).multiline, true);
  assert.equal(field.attrs.get('rows'), '3');
  root.render(React.createElement('bake-textinput', { multiline: true, rows: 1 }));
  assert.equal(field.attrs.get('rows'), '1');
});

test('size is an attribute of a TextInput only: set on mount, updated, and removed when omitted', () => {
  const bn = createMockHost();
  const root = createRenderer(bn).createRoot();
  const render = (props) =>
    root.render(
      React.createElement(
        'bake-container',
        { size: 5 },
        React.createElement('bake-textinput', props),
        React.createElement('bake-spinner', { size: 36 }),
        React.createElement('bake-custom', { customTypeId: 201, size: 5, customPayload: { size: 5 } }),
      ),
    );
  render({ size: 10 });
  const box = bn.root().children[0];
  const [field, spinner, custom] = box.children;
  assert.equal(field.attrs.get('size'), '10');
  for (const node of [box, spinner, custom]) assert.equal(node.attrs.has('size'), false);
  assert.equal(custom.customPayload, '{"size":5}');
  render({ size: 20, placeholder: 'Name' });
  assert.equal(field.attrs.get('size'), '20');
  // Removing another attribute looks at every attribute again, and keeps this one.
  render({ size: 20 });
  assert.deepEqual([...field.attrs], [['size', '20']]);
  render({});
  assert.equal(field.attrs.has('size'), false);
});

test('controlled TextInput with onChange receives keystrokes on input events without duplicate blur change', () => {
  const bn = createMockHost();
  const renderer = createRenderer(bn);
  const seen = [];

  function CodeForm() {
    const [code, setCode] = React.useState('');
    return React.createElement('bake-textinput', {
      value: code,
      placeholder: '000000',
      onChange: (e) => {
        const next = e.target.value.replace(/\D/g, '').slice(0, 6);
        seen.push(next);
        setCode(next);
      },
    });
  }

  renderer.createRoot().render(React.createElement(CodeForm));
  const inputNode = bn.root().children[0];
  assert.ok((inputNode.handlers & HANDLER_INPUT) !== 0, 'text input with onChange must register HANDLER_INPUT');
  assert.ok((inputNode.handlers & HANDLER_CHANGE) !== 0, 'text input with onChange must register HANDLER_CHANGE');

  // Typing digits via native `input` events invokes React `onChange` and updates controlled value
  assert.equal(renderer.dispatch(bn.key(inputNode), 'input', 0, '1'), 1);
  assert.equal(renderer.dispatch(bn.key(inputNode), 'input', 0, '12a'), 1);
  assert.equal(inputNode.attrs.get('value'), '12');
  assert.deepEqual(seen, ['1', '12']);

  // Blur `change` with the same value does not double-fire `onChange`
  assert.equal(renderer.dispatch(bn.key(inputNode), 'change', 0, '12'), 1);
  assert.deepEqual(seen, ['1', '12']);
});

test('CustomView creates customTypeId node, syncs customPayload, and delivers custom native events via onCustomEvent', () => {
  const bn = createMockHost();
  const prevBn = globalThis.__bn;
  globalThis.__bn = bn;
  try {
    const renderer = createRenderer(bn);
    const received: Array<{ type: string; detail: any }> = [];

    function CameraHost({ active }: { active: boolean }) {
      return React.createElement(CustomView, {
        customTypeId: 201,
        customPayload: { active, facing: 'back' },
        onCustomEvent: (e: any) => received.push({ type: e.type, detail: e.detail }),
        style: { flex: 1 },
      });
    }

    const root = renderer.createRoot();
    root.render(React.createElement(CameraHost, { active: true }));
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

    root.render(React.createElement(CameraHost, { active: false }));
    assert.equal(customNode.customPayload, JSON.stringify({ active: false, facing: 'back' }));
  } finally {
    globalThis.__bn = prevBn;
  }
});

test('hydrateRoot emits diagnostic warning on text/kind/extra-sibling mismatch and zero warnings on exact match', () => {
  const warnings: string[] = [];
  const reported: any[] = [];
  const origWarn = console.warn;
  const origReport = (globalThis as any).__bakeReportWarning;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
  (globalThis as any).__bakeReportWarning = (r: any) => reported.push(r);
  onTestFinished(() => {
    console.warn = origWarn;
    (globalThis as any).__bakeReportWarning = origReport;
  });

  // 1. Exact match -> ZERO warnings
  const bakerMatch = createMockHost();
  createRenderer(bakerMatch)
    .createRoot()
    .render(React.createElement(View, null, React.createElement(Text, null, 'Exact')));
  const liveMatch = createMockHost({ initialTree: bakerMatch.root() });
  createRenderer(liveMatch).hydrateRoot(React.createElement(View, null, React.createElement(Text, null, 'Exact')));
  assert.deepEqual(warnings, []);
  assert.deepEqual(reported, []);

  // 2. Text mismatch on <Text> -> warns with baked vs client text and still patches
  const bakerText = createMockHost();
  createRenderer(bakerText)
    .createRoot()
    .render(React.createElement(View, null, React.createElement(Text, null, 'Hello')));
  const liveText = createMockHost({ initialTree: bakerText.root() });
  createRenderer(liveText).hydrateRoot(React.createElement(View, null, React.createElement(Text, null, 'World')));
  assert.equal(bakerText.root().children[0].children[0].text, 'World');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Hydration mismatch/i);
  assert.match(warnings[0], /Hello/);
  assert.match(warnings[0], /World/);
  assert.equal(reported.length, 1);
  assert.equal(reported[0].code, 'hydration-mismatch');

  // 3. Kind mismatch -> warns with kind mismatch and heals cleanly
  warnings.length = 0;
  reported.length = 0;
  const bakerKind = createMockHost();
  createRenderer(bakerKind)
    .createRoot()
    .render(React.createElement('bake-container', null, React.createElement('bake-text', null, 'Same')));
  const liveKind = createMockHost({ initialTree: bakerKind.root() });
  createRenderer(liveKind).hydrateRoot(React.createElement('bake-text', null, 'Same'), {
    onRecoverableError() {},
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Hydration mismatch/i);
  assert.match(warnings[0], /Text/);
  assert.match(warnings[0], /View/);

  // 4. Extra baked sibling pruned -> warns
  warnings.length = 0;
  const bakerExtra = createMockHost();
  createRenderer(bakerExtra)
    .createRoot()
    .render(
      React.createElement(
        View,
        null,
        React.createElement(Text, null, 'Keep'),
        React.createElement(Text, null, 'Extra'),
      ),
    );
  const liveExtra = createMockHost({ initialTree: bakerExtra.root() });
  createRenderer(liveExtra).hydrateRoot(React.createElement(View, null, React.createElement(Text, null, 'Keep')), {
    onRecoverableError() {},
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Hydration mismatch/i);

  // 5. Text instance mismatch inside non-text container (<bake-container>Hello</bake-container> vs <bake-container>World</bake-container>)
  warnings.length = 0;
  const bakerTextInst = createMockHost();
  createRenderer(bakerTextInst)
    .createRoot()
    .render(React.createElement('bake-container', null, 'Loading...'));
  const liveTextInst = createMockHost({ initialTree: bakerTextInst.root() });
  createRenderer(liveTextInst).hydrateRoot(React.createElement('bake-container', null, 'Ready'));
  assert.equal(bakerTextInst.root().children[0].children[0].text, 'Ready');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Loading\.\.\./);
  assert.match(warnings[0], /Ready/);

  // 6. Baked "Hello" vs client "" -> warns and clears text
  warnings.length = 0;
  const bakerNonEmpty = createMockHost();
  createRenderer(bakerNonEmpty)
    .createRoot()
    .render(React.createElement(View, null, React.createElement(Text, null, 'Hello')));
  const liveEmpty = createMockHost({ initialTree: bakerNonEmpty.root() });
  createRenderer(liveEmpty).hydrateRoot(React.createElement(View, null, React.createElement(Text, null, '')));
  assert.equal(bakerNonEmpty.root().children[0].children[0].text, '');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"Hello"/);
  assert.match(warnings[0], /""/);

  // 7. Baked "" vs client "Hello" -> warns and patches text
  warnings.length = 0;
  const bakerEmpty = createMockHost();
  createRenderer(bakerEmpty)
    .createRoot()
    .render(React.createElement(View, null, React.createElement(Text, null, '')));
  const liveNonEmpty = createMockHost({ initialTree: bakerEmpty.root() });
  createRenderer(liveNonEmpty).hydrateRoot(React.createElement(View, null, React.createElement(Text, null, 'Hello')));
  assert.equal(bakerEmpty.root().children[0].children[0].text, 'Hello');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /""/);
  assert.match(warnings[0], /"Hello"/);

  // 8. Client appends extra child where baked tree ended -> warns with missing baked node
  warnings.length = 0;
  const bakerShort = createMockHost();
  createRenderer(bakerShort)
    .createRoot()
    .render(React.createElement(View, null, React.createElement(Text, null, 'First')));
  const liveLong = createMockHost({ initialTree: bakerShort.root() });
  createRenderer(liveLong).hydrateRoot(
    React.createElement(
      View,
      null,
      React.createElement(Text, null, 'First'),
      React.createElement('bake-container', null, 'Extra'),
    ),
    { onRecoverableError() {} },
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /missing baked node/i);

  // 9. customType mismatch -> warns (both customTypeId A vs B and customTypeId A vs non-custom)
  warnings.length = 0;
  const bakerCustom = createMockHost();
  createRenderer(bakerCustom)
    .createRoot()
    .render(React.createElement(CustomView, { customTypeId: 201 }));
  const liveCustom = createMockHost({ initialTree: bakerCustom.root() });
  createRenderer(liveCustom).hydrateRoot(React.createElement(CustomView, { customTypeId: 202 }), {
    onRecoverableError() {},
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /custom\(202\)/);
  assert.match(warnings[0], /custom\(201\)/);

  warnings.length = 0;
  const bakerCustomZero = createMockHost();
  createRenderer(bakerCustomZero)
    .createRoot()
    .render(React.createElement(CustomView, { customTypeId: 201 }));
  const liveCustomZero = createMockHost({ initialTree: bakerCustomZero.root() });
  createRenderer(liveCustomZero).hydrateRoot(React.createElement('bake-custom', null), {
    onRecoverableError() {},
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /custom\(201\)/);
});

test('hydrateRoot emits ZERO warnings when useLayoutEffect adds or removes a child on mount after exact hydration', () => {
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
  createRenderer(baker)
    .createRoot()
    .render(React.createElement(DynamicOnMount, { trigger: false }));

  // Live hydration matches initial render, then useLayoutEffect swaps the child post-commit
  const live = createMockHost({ initialTree: baker.root() });
  createRenderer(live).hydrateRoot(React.createElement(DynamicOnMount, { trigger: true }));

  assert.equal(baker.root().children[0].children.length, 1);
  assert.equal(baker.root().children[0].children[0].text, 'After layout effect');
  assert.deepEqual(warnings, [], 'post-hydration useLayoutEffect mutations must not trigger hydration warnings');
});
