import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { createElement as h, createRef, useLayoutEffect, useState } from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { transform } from '@bake-native/core';
import { Slider, Svg, WebView } from './index.js';
import { createSignalViewRefs } from '../../core/src/signal/view-ref.js';
import { reactRenderer } from './native-reconciler.js';
import { Image, Pressable, Text, View } from './primitives.js';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  Switch,
  TextInput,
  TouchableHighlight,
  TouchableOpacity,
  defineCustomView,
} from './components.js';
import { KeyboardAwareScrollView } from './keyboard.js';
import { customViewTypeId } from '@bake-native/core';
import { StyleSheet } from './style.js';

test('a nested RN style array and Text subtree preserve spacing, inheritance and accessibility on web', () => {
  const styles = StyleSheet.create({ card: { flex: 1, padding: 4, paddingHorizontal: 8 } });
  const card = StyleSheet.compose(styles.card, [false, null, 0, '', { paddingRight: 12 }]);
  assert.deepEqual(StyleSheet.flatten(card), { flex: 1, padding: 4, paddingHorizontal: 8, paddingRight: 12 });
  const html = renderToStaticMarkup(
    h(
      View,
      { nativeID: 'card', testID: 'summary', style: card },
      h(
        Text,
        { accessibilityRole: 'header', style: { fontSize: 18, lineHeight: 22 } },
        'Hello ',
        h(Text, { style: { fontWeight: 'bold' } }, 'reader'),
      ),
    ),
  );
  assert.match(html, /id="card"/);
  assert.match(html, /data-testid="summary"/);
  assert.match(html, /role="heading"/);
  for (const declaration of [
    'flex:1 1 0px',
    // In source order: the shorthand, then its sides. The browser ends with 4px, 12px, 4px and 8px.
    'padding:4px',
    'padding-left:8px',
    'padding-right:12px',
    'font-size:1.125rem',
    'line-height:1.375rem',
  ]) {
    assert.ok(html.includes(declaration), declaration);
  }
  assert.match(html, /Hello <span style="font-weight:bold">reader<\/span>/);
});

// One word that is wider than the box has no further line to hide, so only `text-overflow` gives it a "…".
test('web numberOfLines ends a word that is too wide in an ellipsis, unless the app chose its own end', () => {
  for (const lines of [1, 2]) {
    const html = (style) => renderToStaticMarkup(h(Text, { numberOfLines: lines, style }, 'extraordinary'));
    const clamp = `display:-webkit-box;-webkit-line-clamp:${lines};-webkit-box-orient:vertical`;
    assert.ok(html(undefined).includes(`style="overflow:hidden;text-overflow:ellipsis;${clamp}"`), html(undefined));
    assert.ok(html({ textOverflow: 'clip' }).includes(`style="text-overflow:clip;overflow:hidden;${clamp}"`));
  }
});

test("web numberOfLines keeps the app's display: none", () => {
  const html = renderToStaticMarkup(h(Text, { numberOfLines: 2, style: { display: 'none' } }, 'hidden'));
  assert.match(html, /display:none/);
  assert.doesNotMatch(html, /display:-webkit-box/);
});

test('web Text infers heading levels 1 through 6 and respects explicit roles', () => {
  for (const level of [0, 1, 2, 3, 4, 5, 6, 7, 1.5]) {
    const html = renderToStaticMarkup(h(Text, { 'aria-level': level }, 'Shipping'));
    assert.equal(html.includes('role="heading"'), Number.isInteger(level) && level >= 1 && level <= 6);
  }
  for (const key of ['role', 'accessibilityRole']) {
    const html = renderToStaticMarkup(h(Text, { 'aria-level': 3, [key]: 'link' }, 'Shipping'));
    assert.match(html, /role="link"/);
  }
});

test('Image leaves fit and borders to author classes unless resizeMode is explicit', () => {
  const html = renderToStaticMarkup(h(Image, { className: 'none', source: 'photo.png' }));
  assert.match(html, /class="bake-image none"/);
  assert.match(html, /alt=""/);
  assert.doesNotMatch(html, /style=/);
  assert.match(renderToStaticMarkup(h(Image, { resizeMode: 'center' })), /object-fit:scale-down/);
});

test('ScrollView leaves flex-shrink to author CSS unless supplied in style', () => {
  assert.doesNotMatch(renderToStaticMarkup(h(ScrollView, { className: 'list' })), /flex-shrink/);
  assert.match(renderToStaticMarkup(h(ScrollView, { style: { flexShrink: 0 } })), /flex-shrink:0/);
});

test('web button typography leaves Pressable free to inherit font size and line height', () => {
  const css = readFileSync(new URL('../../core/src/controls.css', import.meta.url), 'utf8');
  const buttonRules = [...css.matchAll(/^\s*(button[^{]*)\{([^}]*)\}/gm)].filter(([, , body]) =>
    /(?:font-size|line-height)\s*:/.test(body),
  );
  assert.ok(buttonRules.length > 0);
  for (const [rule, selector] of buttonRules) {
    assert.match(selector, /:not\(\.bake-pressable\)/, rule);
  }
});

test('primitives.css uses native text tags and zero-specificity web defaults', () => {
  const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const sheets =
    /^\s*@supports \(-bake-native: true\)\s*\{([\s\S]*)\}\s*@supports not \(-bake-native: true\)\s*\{([\s\S]*)\}\s*$/.exec(
      css,
    );
  assert.ok(sheets);
  const parseRules = (sheet: string) =>
    new Map(
      [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => [
        selector.trim(),
        body
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => d.replace(/\s*:\s*/, ':'))
          .sort(),
      ]),
    );
  const native = parseRules(sheets[1]);
  const rules = parseRules(sheets[2]);
  const inputSelector = ':where(bake-textinput, .bake-textinput)';
  assert.deepEqual([...native.keys()], ['bake-image', inputSelector, 'bake-text', 'bake-text bake-text']);
  assert.deepEqual(native.get('bake-image'), ['box-sizing:border-box', 'object-fit:cover']);
  assert.deepEqual(rules.get(':where(.bake-image)'), [...native.get('bake-image'), 'display:block'].sort());
  assert.deepEqual(native.get(inputSelector), ['border:none', 'box-sizing:border-box', 'margin:0', 'padding:0']);
  assert.deepEqual(
    native.get('bake-text'),
    rules.get(':where(bake-text:not(bake-text bake-text), .bake-text)')?.filter((d) => d !== 'display:block'),
  );
  assert.deepEqual(native.get('bake-text bake-text'), [
    'box-sizing:initial',
    'font-family:inherit',
    'font-size:inherit',
    'white-space:inherit',
  ]);
  // :where(): a class of the app that sets the same property wins, as over a browser's defaults.
  assert.deepEqual(
    [...rules.keys()],
    [
      ':where(.bake-image)',
      ':where(.bake-modal)',
      ':where(.bake-pressable)',
      ':where(.bake-view[data-bake-virtual])::after',
      ':where(bake-container, .bake-view, .bn-view)',
      ':where(bake-text:not(bake-text bake-text), .bake-text)',
      ':where(bake-textinput, .bake-textinput)',
      ':where(.bake-image, .bake-pressable, bake-container, .bake-view, .bn-view, bake-text, .bake-text):where([hidden])',
    ],
  );
  assert.deepEqual(
    rules.get(
      ':where(.bake-image, .bake-pressable, bake-container, .bake-view, .bn-view, bake-text, .bake-text):where([hidden])',
    ),
    ['display:none'],
  );
  assert.deepEqual(rules.get(':where(.bake-modal)'), ['outline:none']);
  assert.deepEqual(rules.get(':where(.bake-pressable)'), [
    'appearance:none',
    'background-color:transparent',
    'border-radius:0',
    'border:none',
    'box-sizing:border-box',
    'color:inherit',
    'display:flex',
    'flex-direction:column',
    'font:inherit',
    'margin:0',
    'padding:0',
    'text-align:start',
  ]);
  const html = renderToStaticMarkup(
    h(Pressable, {
      className: 'flex-row p-4 bg-blue-500',
      id: 'open',
      'aria-controls': 'menu',
      'data-state': 'closed',
    }),
  );
  assert.match(html, /class="bake-pressable flex-row p-4 bg-blue-500"/);
  assert.match(html, /aria-controls="menu"/);
  assert.match(html, /data-state="closed"/);
  assert.doesNotMatch(html, /style=/);
  // A web scrollport List reserves its full virtual scroll range via ::after rather than a
  // spacer child <div>, keeping child indices 1:1 with native <bake-list>.
  assert.deepEqual(rules.get(':where(.bake-view[data-bake-virtual])::after'), [
    'content:""',
    'display:block',
    'flex-shrink:0',
    'height:var(--bake-virtual-height, 0px)',
    'width:1px',
  ]);
  // A TextInput's box is its border box with no margin, padding or border of its own (React
  // Native: `height: 36` is 36 tall), not a browser input's.
  assert.deepEqual(rules.get(inputSelector), [
    'border:none',
    'box-sizing:border-box',
    'font-family:system-ui',
    'margin:0',
    'padding:0',
  ]);
  assert.deepEqual(rules.get(':where(bake-container, .bake-view, .bn-view)'), [
    'box-sizing:border-box',
    'display:flex',
    'flex-direction:column',
  ]);
  assert.deepEqual(rules.get(':where(bake-text:not(bake-text bake-text), .bake-text)'), [
    'box-sizing:border-box',
    'display:block',
    'font-family:var(--font-sans, system-ui)',
    'font-size:0.875rem',
    'white-space:pre-wrap',
  ]);
  // The web: the class the sheet selects, before the app's own, and no inline default.
  assert.equal(renderToStaticMarkup(h(View)), '<div class="bake-view"></div>');
  assert.equal(renderToStaticMarkup(h(View, { className: 'pin' })), '<div class="bake-view pin"></div>');
  assert.equal(renderToStaticMarkup(h(Text, null, 'label')), '<span class="bake-text">label</span>');
  assert.match(
    renderToStaticMarkup(h(TextInput, { style: { height: 36 } })),
    /^<input class="bake-textinput" style="height:36px"/,
  );
  // A Text inside a Text has none, on the web as in the selector.
  assert.match(renderToStaticMarkup(h(Text, null, 'a ', h(Text, null, 'b'))), /a <span>b<\/span>/);
});

test('aria-hidden on a View hides its subtree as on a div; other values are refused', () => {
  assert.equal(
    renderToStaticMarkup(h(View, { 'aria-hidden': true }, h(Text, null, 'x'))),
    '<div class="bake-view" aria-hidden="true"><span class="bake-text">x</span></div>',
  );
  assert.match(renderToStaticMarkup(h(View, { 'aria-hidden': 'false' })), /aria-hidden="false"/);
  assert.throws(() => renderToStaticMarkup(h(View, { 'aria-hidden': 1 })), /aria-hidden must be a boolean/);
  assert.match(renderToStaticMarkup(h(Text, { 'aria-hidden': true })), /aria-hidden="true"/);
});

test('native activation updates the RN screen, then disabling the button removes its listener', () => {
  const batches = [];
  let activations = 0;
  function Screen() {
    const [complete, setComplete] = useState(false);
    return h(
      Pressable,
      {
        testID: 'save',
        disabled: complete,
        accessibilityHint: 'Saves your edits',
        onPress(event) {
          assert.equal(event.type, 'press');
          activations++;
          setComplete(true);
        },
      },
      h(Text, null, complete ? 'Saved' : 'Save'),
    );
  }
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => name === 'onClick' && { type: 'click', priority: 'discrete' } },
    updates: { classify: () => 'update' },
    prepareBatch: (_container, batch) => ({ apply: () => batches.push(batch) }),
  });
  root.render(Screen, {});
  const commands = batches[0].commands;
  const button = commands.find((c) => c.op === 'create' && c.type === 'button');
  assert.equal(button.props['aria-description'], 'Saves your edits');
  assert.equal(button.props['data-testid'], 'save');
  const id = commands.find((c) => c.op === 'event' && c.id === button.id && c.type === 'click').listener.id;
  root.dispatchEvent(id, { type: 'click' });
  assert.ok(
    batches[1].commands.some(
      (c) => c.op === 'update' && c.id === button.id && c.props.disabled && c.props['aria-disabled'] === 'true',
    ),
  );
  assert.ok(batches[1].commands.some((c) => c.op === 'update' && c.props.value === 'Saved'));
  assert.ok(batches[1].commands.some((c) => c.op === 'event' && c.listener === null && c.id === button.id));
  root.dispatchEvent(id, { type: 'click' });
  assert.equal(activations, 1);
  root.dispose();
});

const REFUSED = ['font-weight: heavy', 'transform: skewX(10deg)'];

test('unsupported runtime input fails with a supported rewrite', (t) => {
  // The CSS engine of the host decides a text value.
  vi.stubGlobal('__bn', { lintInlineStyle: (css) => (REFUSED.includes(css) ? `\`${css}\` is refused` : null) });
  t.onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  assert.throws(() => renderToStaticMarkup(h(Pressable, { onHoverIn() {} })), /onHoverIn.*onPress/);
  assert.throws(
    () => renderToStaticMarkup(h(View, { style: [{}, { backfaceVisibility: 'hidden' }] })),
    /backfaceVisibility.*className/,
  );
  assert.throws(
    () => StyleSheet.create({ title: { fontWeight: 'heavy' } }),
    /Invalid inline style `fontWeight: "heavy"`: `font-weight: heavy` is refused/,
  );
});

test('View takes a CSS transform string of the functions the core draws', (t) => {
  // The CSS engine of the host decides a text value.
  vi.stubGlobal('__bn', { lintInlineStyle: (css) => (REFUSED.includes(css) ? `\`${css}\` is refused` : null) });
  t.onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const html = renderToStaticMarkup(h(View, { style: { transform: 'translate(4px, 8px) rotate(45deg)' } }));
  assert.match(html, /transform:translate\(4px, 8px\) rotate\(45deg\)/);
  assert.throws(
    () => renderToStaticMarkup(h(View, { style: { transform: 'skewX(10deg)' } })),
    /Invalid inline style `transform: "skewX\(10deg\)"`: `transform: skewX\(10deg\)` is refused/,
  );
  assert.throws(
    () => renderToStaticMarkup(h(View, { style: { transform: [{ translateX: 4 }] } })),
    /transform.*translate\(4px, 8px\)/,
  );
});

test('View takes a transform() value as its transform style', () => {
  const html = renderToStaticMarkup(h(View, { style: { transform: transform().translate(4, 8).rotate(45) } }));
  assert.match(html, /transform:translate\(4px, 8px\) rotate\(45deg\)/);
});

test('a measured Pressable replaces the baked placeholder and stops listening when pressed', () => {
  const batches = [];
  const received = [];
  function Screen() {
    const [watch, setWatch] = useState(true);
    const [label, setLabel] = useState('Waiting for layout');
    const measure = (event) => {
      received.push(event);
      const { x, y, width, height } = event.nativeEvent.layout;
      setLabel([x, y, width, height].join(','));
    };
    return h(
      Pressable,
      { onLayout: watch ? measure : undefined, onPress: () => setWatch(false) },
      h(Text, null, label),
    );
  }
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => ({ onParentLayout: { type: 'parentlayout' }, onClick: { type: 'click' } })[name] },
    updates: { classify: () => 'update' },
    prepareBatch: (_container, batch) => ({ apply: () => batches.push(batch) }),
  });
  try {
    root.render(Screen, {});
    const commands = batches[0].commands;
    assert.ok(commands.some((c) => c.op === 'create' && c.props.value === 'Waiting for layout'));
    const button = commands.find((c) => c.op === 'create' && c.type === 'button');
    const listener = (type) =>
      commands.find((c) => c.op === 'event' && c.id === button.id && c.type === type).listener.id;
    const frame = { x: 8, y: 14, width: 96, height: 32 };
    const payload = { type: 'layout', target: button.id, ...frame };
    const layoutId = listener('parentlayout');
    root.dispatchEvent(layoutId, payload);
    assert.deepEqual(received, [{ type: 'layout', nativeEvent: { target: button.id, layout: frame } }]);
    assert.ok(batches.at(-1).commands.some((c) => c.op === 'update' && c.props.value === '8,14,96,32'));
    root.dispatchEvent(listener('click'), { type: 'click' });
    assert.ok(
      batches.at(-1).commands.some((c) => c.op === 'event' && c.type === 'parentlayout' && c.listener === null),
    );
    root.dispatchEvent(layoutId, { ...payload, width: 129 });
    assert.equal(received.length, 1);
  } finally {
    root.dispose();
  }
});

test('View forwards the signal ref across renders and clears object and callback refs on unmount', () => {
  const batches = [];
  const writes = [];
  const handles = new Map();
  globalThis.__bakeViewRefs = createSignalViewRefs({
    setTransformDirect: (id, value) => writes.push([id, String(value)]),
    setOpacityDirect: (id, value) => writes.push([id, value]),
  });
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify: (name) => (/^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null),
    },
    updates: { classify: () => 'update' },
    prepareBatch: (_container, batch) => ({
      apply() {
        batches.push(batch);
      },
    }),
    getPublicInstance(_container, id) {
      if (!handles.has(id)) handles.set(id, { id });
      return handles.get(id);
    },
  });
  const ball = createRef<any>();
  const seen = [];
  function Screen({ faded, shown = true }) {
    useLayoutEffect(() => {
      ball.current?.setTransform(transform().translate(4, 8));
    }, []);
    return shown
      ? h(
          View,
          { ref: ball, testID: 'ball', style: { opacity: faded ? 0.2 : 1 } },
          h(View, {
            ref: (view) => {
              seen.push(view);
            },
          }),
        )
      : null;
  }
  try {
    root.render(Screen, { faded: false });
    const created = batches[0].commands.find((c) => c.op === 'create' && c.props['data-testid'] === 'ball');
    assert.equal(created.type, 'div');
    assert.equal(created.props.style.isolation, 'isolate', 'a written View is a stacking context');
    assert.equal(typeof ball.current.setTransform, 'function');
    assert.equal(typeof ball.current.setOpacity, 'function');
    assert.equal(seen.length, 1, 'a callback ref gets its ViewRef');
    ball.current.setOpacity(0.5);
    assert.deepEqual(writes, [
      [created.id, 'translate(4px, 8px)'],
      [created.id, 0.5],
    ]);
    const handle = ball.current;
    root.render(Screen, { faded: true });
    assert.equal(ball.current, handle);
    root.render(Screen, { shown: false });
    assert.equal(ball.current, null);
    assert.equal(seen.at(-1), null);
  } finally {
    root.dispose();
    delete globalThis.__bakeViewRefs;
  }
});

test('View, Text, and Pressable take a ViewRef; TouchableOpacity, TouchableHighlight, and Modal reject ref', () => {
  const ref = createRef();
  assert.match(renderToStaticMarkup(h(View, { ref, style: { opacity: 0.5 } })), /isolation:isolate/);
  assert.doesNotMatch(renderToStaticMarkup(h(View, { style: { opacity: 0.5 } })), /isolation/);
  assert.match(renderToStaticMarkup(h(Pressable, { ref, style: { opacity: 0.5 } })), /isolation:isolate/);
  assert.doesNotMatch(renderToStaticMarkup(h(Pressable, { style: { opacity: 0.5 } })), /isolation/);
  assert.equal(renderToStaticMarkup(h(Text, { ref }, 'x')), '<span class="bake-text">x</span>');
  assert.throws(() => renderToStaticMarkup(h(TouchableOpacity, { ref })), /Unsupported TouchableOpacity prop "ref"/);
  assert.throws(
    () => renderToStaticMarkup(h(TouchableHighlight, { ref })),
    /Unsupported TouchableHighlight prop "ref"/,
  );
  assert.throws(() => renderToStaticMarkup(h(Modal, { visible: true, ref })), /Unsupported Modal prop "ref"/);
  assert.throws(
    () => renderToStaticMarkup(h(Modal, { visible: true, onLayout() {} })),
    /Unsupported Modal prop "onLayout"/,
  );
  assert.throws(() => renderToStaticMarkup(h(View, { ref: 'ball' })), /ref must be a ref object or a callback/);
  assert.throws(() => renderToStaticMarkup(h(Pressable, { ref: 'btn' })), /ref must be a ref object or a callback/);
  assert.throws(() => renderToStaticMarkup(h(Text, { ref: 'lbl' })), /ref must be a ref object or a callback/);
});

test('web View, Text, and Pressable refs expose measureInWindow on mount and return zeros when detached', () => {
  const rectsById = new Map<number, { x: number; y: number; width: number; height: number }>();
  const domById = new Map<number, any>();
  const getDom = (id: number) => {
    let el = domById.get(id);
    if (!el) {
      el = {
        style: {},
        isConnected: true,
        getBoundingClientRect: () => rectsById.get(id) ?? { x: 0, y: 0, width: 0, height: 0 },
      };
      domById.set(id, el);
    }
    return el;
  };
  const root = reactRenderer.createRoot({
    id: 'web-test',
    events: {
      classify: (name) => (/^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null),
    },
    updates: { classify: () => 'update' },
    prepareBatch: (_container, batch) => ({
      apply() {
        const byTestId: Record<string, { x: number; y: number; width: number; height: number }> = {
          v: { x: 18, y: 54, width: 100, height: 40 },
          t: { x: 18, y: 102, width: 84, height: 18 },
          p: { x: 32, y: 130, width: 120, height: 36 },
          dp: { x: 32, y: 174, width: 110, height: 32 },
        };
        for (const cmd of batch.commands) {
          if (cmd.op === 'create' && cmd.props?.['data-testid'] && byTestId[cmd.props['data-testid']]) {
            rectsById.set(cmd.id, byTestId[cmd.props['data-testid']]);
          }
          if (cmd.op === 'remove' || cmd.op === 'destroy') {
            const el = domById.get(cmd.id);
            if (el) el.isConnected = false;
          }
        }
      },
    }),
    getPublicInstance: (_container, id) => getDom(id),
  });

  const vRef = createRef<any>();
  const tRef = createRef<any>();
  const pRef = createRef<any>();
  const dpRef = createRef<any>();
  const mountMeasured: Record<string, number[]> = {};
  let retainedView: any = null;

  function Screen({ shown = true }) {
    useLayoutEffect(() => {
      if (!shown) return;
      retainedView = vRef.current;
      vRef.current?.measureInWindow((x, y, w, h) => (mountMeasured.view = [x, y, w, h]));
      tRef.current?.measureInWindow((x, y, w, h) => (mountMeasured.text = [x, y, w, h]));
      pRef.current?.measureInWindow((x, y, w, h) => (mountMeasured.pressable = [x, y, w, h]));
      dpRef.current?.measureInWindow((x, y, w, h) => (mountMeasured.dynamicPressable = [x, y, w, h]));
    }, [shown]);
    if (!shown) return null;
    return h(
      View,
      null,
      h(View, { ref: vRef, testID: 'v' }),
      h(Text, { ref: tRef, testID: 't' }, 'Label'),
      h(Pressable, { ref: pRef, testID: 'p' }, h(Text, null, 'Action')),
      h(Pressable, { ref: dpRef, testID: 'dp', style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }) }, 'Dynamic'),
    );
  }

  try {
    root.render(Screen, { shown: true });
    assert.deepEqual(mountMeasured, {
      view: [18, 54, 100, 40],
      text: [18, 102, 84, 18],
      pressable: [32, 130, 120, 36],
      dynamicPressable: [32, 174, 110, 32],
    });
    root.render(Screen, { shown: false });
    assert.equal(vRef.current, null);
    assert.equal(tRef.current, null);
    assert.equal(pRef.current, null);
    assert.equal(dpRef.current, null);
    const detached: number[][] = [];
    retainedView.measureInWindow((x, y, w, h) => detached.push([x, y, w, h]));
    assert.deepEqual(detached, [[0, 0, 0, 0]]);
  } finally {
    root.dispose();
  }
});

test('defineCustomView uses deterministic customViewTypeId and renders web implementation cleanly', () => {
  const DemoView = defineCustomView({
    name: 'EnrichedMarkdown',
    serializePayload: (p) => ({ markdown: p.markdown }),
    renderWeb: (p) => h('article', { 'data-testid': p.testID }, p.markdown),
  });
  assert.equal(DemoView.customTypeId, customViewTypeId('EnrichedMarkdown'));
  assert.equal(DemoView.displayName, 'EnrichedMarkdown');
  const html = renderToStaticMarkup(h(DemoView, { markdown: '# Hello', testID: 'md-web' }));
  assert.equal(html, '<article data-testid="md-web"># Hello</article>');
});

test('Modal fills the viewport via position:fixed regardless of nesting', () => {
  const html = renderToStaticMarkup(h(Modal, { visible: true, transparent: true }, h(View, null, 'Sheet')));
  assert.match(html, /position:fixed/);
  assert.match(html, /top:0/);
  assert.match(html, /bottom:0/);
  assert.match(html, /left:0/);
  assert.match(html, /right:0/);
});

test('ActivityIndicator on the web is a ring in its color at its size, not an empty span', () => {
  const html = renderToStaticMarkup(h(ActivityIndicator, { color: '#dc2626', size: 'large' }));
  assert.match(html, /^<span [^>]*role="progressbar"/);
  for (const part of [
    'width:36px',
    'height:36px',
    'border-radius:50%',
    'border-width:3.6px',
    'border-color:currentColor',
    'border-right-color:transparent',
    'color:#dc2626',
  ]) {
    assert.ok(html.includes(part), `${part} in ${html}`);
  }
  assert.equal(renderToStaticMarkup(h(ActivityIndicator, { animating: false })), '');
});

test('Text accepts onPress, Pressable supports onLongPress/delayLongPress, and Modal supports onDismiss', () => {
  const html = renderToStaticMarkup(
    h(
      View,
      null,
      h(Text, { onPress() {} }, 'Link'),
      h(Pressable, { onPress() {}, onLongPress() {}, delayLongPress: 250 }, 'Hold'),
      h(Modal, { visible: true, onDismiss() {} }, h(Text, null, 'Body')),
    ),
  );
  assert.match(html, /Link/);
  assert.match(html, /Hold/);
  assert.match(html, /Body/);
  assert.throws(
    () => renderToStaticMarkup(h(Pressable, { delayLongPress: -1 })),
    /delayLongPress must be a non-negative finite number/,
  );
});

test('the renderer root exposes the slider, inline SVG and URL-based WebView', () => {
  assert.match(renderToStaticMarkup(h(Slider, { accessibilityLabel: 'Volume' })), /aria-label="Volume"/);
  assert.equal(renderToStaticMarkup(h(Svg, null, h('circle', { r: 4 }))), '<svg><circle r="4"></circle></svg>');
  const frame = renderToStaticMarkup(h(WebView, { uri: 'https://example.com', javaScriptEnabled: false }));
  assert.match(frame, /<iframe .*src="https:\/\/example\.com"/);
  assert.match(frame, /sandbox=""/);
});

test('web TextInput and Switch leave their size to controls.css: no inline width, height, flex or margin', () => {
  for (const [component, props] of [
    [TextInput, { value: 'a' }],
    [TextInput, { value: 'a', multiline: true }],
    [Switch, { value: true }],
  ] as const) {
    const html = renderToStaticMarkup(h(component as never, props as never));
    assert.doesNotMatch(html, /[";]\s*(?:(?:min-|max-)?(?:width|height)|flex[a-z-]*|align-self|margin[a-z-]*):/, html);
  }
});

test('web TextInput gives its placeholder color to controls.css, once and only when it has one', () => {
  for (const multiline of [false, true]) {
    const html = renderToStaticMarkup(
      h(TextInput, { multiline, style: { color: 'red' }, placeholderTextColor: '#33669980' }),
    );
    assert.match(html, / style="color:red;--bake-placeholder-color:#33669980"/);
    assert.doesNotMatch(html, /placeholdertextcolor/i);
    assert.doesNotMatch(renderToStaticMarkup(h(TextInput, { multiline })), /--bake-placeholder-color/);
  }
});

test('web TextInput passes size to its input and not to a textarea', () => {
  assert.match(renderToStaticMarkup(h(TextInput, { size: 10 })), /^<input [^>]*size="10"/);
  assert.doesNotMatch(renderToStaticMarkup(h(TextInput, { size: 10, multiline: true })), /size=/);
});

test('web Switch renders an accessible input[type="checkbox"][role="switch"] and forwards author overrides', () => {
  const off = renderToStaticMarkup(h(Switch, { value: false, accessibilityLabel: 'Notifications' }));
  assert.match(off, /^<input /);
  assert.match(off, /type="checkbox"/);
  assert.match(off, /data-bake-switch=""/);
  assert.match(off, /role="switch"/);
  assert.match(off, /aria-label="Notifications"/);
  assert.doesNotMatch(off, /checked/);
  assert.doesNotMatch(off, /disabled/);

  const onDisabled = renderToStaticMarkup(
    h(Switch, { value: true, disabled: true, className: 'author-switch', style: { width: 44, height: 24 } }),
  );
  assert.match(onDisabled, /type="checkbox"/);
  assert.match(onDisabled, /role="switch"/);
  assert.match(onDisabled, /checked=""/);
  assert.match(onDisabled, /disabled=""/);
  assert.match(onDisabled, /class="author-switch"/);
  assert.match(onDisabled, /width:44px/);
  assert.match(onDisabled, /height:24px/);

  // The role is for assistive technology: it never changes the control.
  for (const [props, role] of [
    [{ accessibilityRole: 'radio' }, 'radio'],
    [{ role: 'radio' }, 'radio'],
    [{ accessibilityRole: 'checkbox' }, 'checkbox'],
  ] as const) {
    const html = renderToStaticMarkup(h(Switch, { value: true, ...props }));
    assert.match(html, /type="checkbox"/, html);
    assert.match(html, /data-bake-switch=""/, html);
    assert.match(html, new RegExp(`role="${role}"`), html);
    assert.match(html, /checked=""/, html);
  }
});

test('web ScrollView and KeyboardAwareScrollView apply zero-specificity border-box without overriding author box-sizing', () => {
  const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8');
  assert.match(
    css,
    /:where\(bake-container,\s*\.bake-view,\s*\.bn-view\)\s*\{[^}]*box-sizing:\s*border-box/,
    'primitives.css must apply box-sizing: border-box to .bake-view inside zero-specificity :where()',
  );

  // ScrollView outer wrapper carries .bake-view and no inline box-sizing default, so author CSS
  // (e.g. `.list { box-sizing: content-box }`) beats the zero-specificity :where() rule.
  const scrollDefault = renderToStaticMarkup(h(ScrollView, { className: 'list', testID: 'list' }, 'row'));
  assert.match(scrollDefault, /^<div[^>]*class="bake-view list"/);
  assert.doesNotMatch(scrollDefault, /box-sizing:/);

  const scrollBare = renderToStaticMarkup(h(ScrollView, null, 'row'));
  assert.match(scrollBare, /^<div[^>]*class="bake-view"/);
  assert.doesNotMatch(scrollBare, /box-sizing:/);

  // KeyboardAwareScrollView outer + inner wrappers both carry .bake-view and no inline box-sizing default.
  const kasDefault = renderToStaticMarkup(
    h(
      KeyboardAwareScrollView,
      { className: 'panel', contentContainerClassName: 'panel-content', testID: 'panel' },
      'body',
    ),
  );
  assert.match(
    kasDefault,
    /^<div class="bake-view panel" data-testid="panel" style="[^"]*"><div class="bake-view panel-content" style="[^"]*">body<\/div><\/div>$/,
  );
  assert.doesNotMatch(kasDefault, /box-sizing:/);

  // Without author className/contentContainerClassName, both wrappers still get .bake-view.
  const kasBare = renderToStaticMarkup(h(KeyboardAwareScrollView, null, 'body'));
  assert.match(
    kasBare,
    /^<div class="bake-view" style="[^"]*"><div class="bake-view" style="[^"]*">body<\/div><\/div>$/,
  );

  // Author box-sizing: content-box on either container wins cleanly.
  const kasAuthor = renderToStaticMarkup(
    h(
      KeyboardAwareScrollView,
      {
        className: 'panel',
        style: { boxSizing: 'content-box' },
        contentContainerStyle: { boxSizing: 'content-box' },
      },
      'body',
    ),
  );
  assert.equal(kasAuthor.match(/box-sizing:content-box/g)?.length, 2, kasAuthor);
});

test('web Modal suppresses default focus outline at zero specificity without overriding author border or outline', () => {
  const plain = renderToStaticMarkup(h(Modal, { visible: true }, h(Text, null, 'Dialog')));
  assert.match(plain, /^<div /);
  assert.match(plain, /class="bake-view bake-modal"/);
  assert.match(plain, /tabindex="-1"/);
  assert.doesNotMatch(plain, /(?:^|[;"])outline(?:-|:)/);
  assert.doesNotMatch(plain, /(?:^|[;"])border(?:-|:)/);

  const styled = renderToStaticMarkup(
    h(
      Modal,
      {
        visible: true,
        className: 'author-modal',
        style: { borderWidth: 2, borderStyle: 'solid', borderColor: '#dc2626' },
      },
      h(Text, null, 'Styled'),
    ),
  );
  assert.match(styled, /class="bake-view bake-modal author-modal"/);
  assert.match(styled, /border-width:2px/);
  assert.match(styled, /border-style:solid/);
  assert.match(styled, /border-color:#dc2626/);
  assert.doesNotMatch(styled, /outline/);
});
