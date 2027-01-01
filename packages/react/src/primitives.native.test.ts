// node --test packages/react/src/primitives.native.test.ts
//
// The primitives on a native target. primitives.css carries the View and Text defaults there, so
// an element sends only its own style (primitives.test.ts covers the web, where they are inline).
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';

// The build defines the target; primitives.js reads it when it loads.
globalThis.__BAKE_TARGET__ = 'ios';
const { createElement: h, createRef, useLayoutEffect, useState } = await import('react');
const { reactRenderer } = await import('./native-reconciler.js');
const { Pressable, SafeAreaView, Text, View } = await import('./primitives.js');
const { ActivityIndicator, CustomView, ScrollView, Switch, TextInput, defineCustomView } =
  await import('./components.js');
const { createMockHost, createSignalSession, HANDLER_BUTTON, HANDLER_PRESS, HANDLER_PRESS_STATE } =
  await import('@bake-native/core/host');
const { STYLE_KEY, encodeExtraInlineCss, encodePropsStyles } = await import('../../core/src/signal/style-keys.js');
const { createSignalViewRefs } = await import('../../core/src/signal/view-ref.js');
const { StyleSheet, hostStyle, styleKind } = await import('./style.js');

type NativeEvent = { type: string; priority?: string };
function nativeRoot(
  classify: (name: string) => NativeEvent | false | null = (name) =>
    name === 'onClick' && { type: 'click', priority: 'discrete' },
) {
  const batches = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id }),
    prepareBatch: (_container, batch) => ({ apply: () => batches.push(batch) }),
  });
  return { root, batches };
}
const created = (batch) =>
  batch.commands.filter((c) => c.op === 'create' && c.type !== '#text').map((c) => [c.type, c.props]);

test('native BottomSheet removes the dialog on dismissal and mounts a fresh sheet on reopen', async () => {
  const { BottomSheet }: Pick<typeof import('./ui/index.js'), 'BottomSheet'> = await import('./ui/elements.js');
  const { root, batches } = nativeRoot((name) =>
    name === 'onRequestClose'
      ? { type: 'close', priority: 'discrete' }
      : name === 'onPressOutside'
        ? { type: 'pressoutside', priority: 'discrete' }
        : false,
  );
  const changes = [];
  const render = (isPresented) =>
    h(
      BottomSheet,
      {
        isPresented,
        onIsPresentedChange: (v) => {
          changes.push(v);
        },
      },
      'Done',
    );
  try {
    root.render(() => render(false), {});
    assert.deepEqual(batches.flatMap(created), []);
    root.render(() => render(true), {});
    const commands = batches.at(-1).commands;
    const modal = commands.find((c) => c.op === 'create' && c.type === 'bake-modal');
    assert.equal(modal.props.visible, true);
    assert.equal(modal.props.open, true);
    assert.equal(modal.props['aria-modal'], 'true');
    assert.equal(modal.props['data-bake-listen'], 'true');
    assert.equal(modal.props.style.justifyContent, 'flex-end');
    const dialog = commands.find((c) => c.op === 'create' && c.type === 'bake-container' && c.props.role === 'dialog');
    assert.equal(dialog.props.className, 'bake-ui-sheet');
    const close = commands.find((c) => c.id === modal.id && c.type === 'close');
    root.dispatchEvent(close.listener.id, {});
    const pressOutside = commands.find((c) => c.id === modal.id && c.type === 'pressoutside');
    root.dispatchEvent(pressOutside.listener.id, {});
    assert.deepEqual(changes, [false, false]);
    root.render(() => render(false), {});
    assert.ok(batches.at(-1).commands.some((c) => c.op === 'remove' && c.id === modal.id));
    root.render(() => render(true), {});
    assert.equal(created(batches.at(-1))[0][0], 'bake-modal');
  } finally {
    root.dispose();
  }
});

test('ScrollView delivers its layout and keeps the scroll handle attached', () => {
  const { root, batches } = nativeRoot((name) => name === 'onParentLayout' && { type: 'parentlayout' });
  const ref = createRef<any>();
  const frames = [];
  try {
    root.render(() => h(ScrollView, { ref, onLayout: (e) => frames.push(e.nativeEvent.layout) }), {});
    const event = batches[0].commands.find((c) => c.op === 'event' && c.type === 'parentlayout');
    const frame = { x: 0, y: 12, width: 320, height: 480 };
    root.dispatchEvent(event.listener.id, { ...frame, target: event.id });
    assert.deepEqual(frames, [frame]);
    assert.equal(ref.current.getScrollableNode().id, event.id);
  } finally {
    root.dispose();
  }
});

test('SafeAreaView adds only the requested insets after resolving RN padding', () => {
  const { root, batches } = nativeRoot();
  const ref = createRef<any>();
  root.render(
    () => [
      h(SafeAreaView, { key: 'all' }),
      h(SafeAreaView, { key: 'none', edges: [], style: { paddingTop: 4 } }),
      h(SafeAreaView, { key: 'top', edges: ['top'], style: { padding: 8 } }),
      h(SafeAreaView, { key: 'right', edges: ['right'], style: [{ paddingHorizontal: 8 }, { paddingRight: '10%' }] }),
      h(SafeAreaView, { key: 'bottom', edges: ['bottom'], style: { paddingVertical: 6 } }),
      h(SafeAreaView, { key: 'left', edges: ['left'], ref, testID: 'card', accessibilityLabel: 'Card' }),
    ],
    {},
  );
  assert.deepEqual(created(batches[0]), [
    [
      'bake-container',
      {
        style: {
          paddingTop: 'env(safe-area-inset-top)',
          paddingRight: 'env(safe-area-inset-right)',
          paddingBottom: 'env(safe-area-inset-bottom)',
          paddingLeft: 'env(safe-area-inset-left)',
        },
      },
    ],
    ['bake-container', { style: { paddingTop: 4 } }],
    [
      'bake-container',
      {
        style: {
          paddingTop: 'calc(env(safe-area-inset-top) + 8px)',
          paddingRight: 8,
          paddingBottom: 8,
          paddingLeft: 8,
        },
      },
    ],
    ['bake-container', { style: { paddingRight: 'calc(env(safe-area-inset-right) + 10%)', paddingLeft: 8 } }],
    ['bake-container', { style: { paddingTop: 6, paddingBottom: 'calc(env(safe-area-inset-bottom) + 6px)' } }],
    [
      'bake-container',
      {
        style: { isolation: 'isolate', paddingLeft: 'env(safe-area-inset-left)' },
        'data-testid': 'card',
        'aria-label': 'Card',
      },
    ],
  ]);
  assert.equal(typeof ref.current?.setTransform, 'function');
  root.dispose();
  assert.equal(ref.current, null);
});

test('View and Text send their own style and no defaults', () => {
  const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 4 }, title: { fontSize: 16 } });
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        View,
        { className: 'card', nativeID: 'card' },
        h(
          View,
          { style: styles.row },
          h(Text, { style: styles.title }, 'Title ', h(Text, { style: { fontWeight: 'bold' } }, 'bold')),
        ),
        h(View, { style: [{ width: 10 }, false, { opacity: 0.5 }] }),
        h(Text, null, 'plain'),
      ),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    ['bake-container', { className: 'card', id: 'card' }],
    [
      'bake-container',
      { style: { flexDirection: 'row', paddingTop: 4, paddingRight: 4, paddingBottom: 4, paddingLeft: 4 } },
    ],
    ['bake-text', { style: { fontSize: '1rem' } }],
    // A Text inside a Text is the same host element: primitives.css tells them apart.
    ['bake-text', { style: { fontWeight: 'bold' } }],
    ['bake-container', { style: { width: 10, opacity: 0.5 } }],
    ['bake-text', {}],
  ]);
  root.dispose();
});

// One word that is wider than the box has no further line to hide, so only `text-overflow` gives it a "…".
test('numberOfLines ends a word that is too wide in an ellipsis, unless the app chose its own end', () => {
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        View,
        null,
        ...[1, 2].flatMap((numberOfLines) =>
          [undefined, { textOverflow: 'clip' }].map((style) => h(Text, { numberOfLines, style }, 'extraordinary')),
        ),
      ),
    {},
  );
  const texts = created(batches[0]).filter(([type]) => type === 'bake-text');
  assert.deepEqual(
    texts.map(([, props]) => [props.numberOfLines, props.style.overflow, props.style.textOverflow]),
    [
      [1, 'hidden', 'ellipsis'],
      [1, 'hidden', 'clip'],
      [2, 'hidden', 'ellipsis'],
      [2, 'hidden', 'clip'],
    ],
  );
  // Every such row of a list pays for this, so it goes to the host as numbers and not as CSS text to parse.
  assert.deepEqual(
    texts.map(([, props]) => [
      encodeExtraInlineCss(props.style),
      encodePropsStyles({ style: props.style }).get(STYLE_KEY.textOverflow)?.value,
    ]),
    [
      ['', 1],
      ['', 0],
      ['', 1],
      ['', 0],
    ],
  );
  root.dispose();
});

test('numberOfLines sends no display, which would show a hidden text', () => {
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(View, null, h(Text, { numberOfLines: 2 }, 'a'), h(Text, { numberOfLines: 2, style: { display: 'none' } }, 'b')),
    {},
  );
  const texts = created(batches[0]).filter(([type]) => type === 'bake-text');
  assert.deepEqual(
    texts.map(([, props]) => [props.numberOfLines, props.style.display, props.style.WebkitLineClamp]),
    [
      [2, undefined, undefined],
      [2, 'none', undefined],
    ],
  );
  root.dispose();
});

test('every Pressable stands for a <button>; a View does not, whatever its role', () => {
  const { root, batches } = nativeRoot();
  const onPress = () => {};
  root.render(
    () =>
      h(
        View,
        { role: 'button' },
        h(Pressable, { onPress }),
        h(Pressable, { role: 'tab', onPress }),
        h(Pressable, { role: 'checkbox', disabled: true, onPress }),
        h(View, { role: 'button', onClick: onPress }),
      ),
    {},
  );
  // Through the session a device uses, against the recording host.
  const host = createMockHost();
  const attrs: string[] = [];
  const masks: number[] = [];
  const session = createSignalSession({
    ...host,
    attr: (node, name, value) => (attrs.push(name), host.attr(node, name, value)),
    handlers: (node, mask) => (masks.push(mask), host.handlers(node, mask)),
  });
  session.applyBatch(batches[0], root, (id) => ({ id }));
  assert.deepEqual(masks, [
    HANDLER_BUTTON | HANDLER_PRESS,
    HANDLER_BUTTON | HANDLER_PRESS,
    // It takes its press and the core sends it to no one, so a button around it does not run.
    HANDLER_BUTTON | HANDLER_PRESS | HANDLER_PRESS_STATE,
    HANDLER_PRESS,
  ]);
  assert.ok(!attrs.includes('data-bake-button'));
  root.dispose();
});

test('a View with a ref adds its stacking context; Pressable sends only author styles', () => {
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        View,
        null,
        h(View, { ref: createRef(), style: { width: 10 } }),
        h(Pressable, { style: { borderRadius: 4 } }, 'Go'),
      ),
    {},
  );
  const [, [, written], [type, button]] = created(batches[0]);
  assert.deepEqual(written, { style: { isolation: 'isolate', width: 10 } });
  assert.equal(type, 'bake-container');
  assert.equal(button.role, 'button');
  assert.equal(button.accessibilityRole, 'button');
  assert.deepEqual(button.style, { borderRadius: 4 });
  root.dispose();
});

test('a StyleSheet.create style is frozen and converted once for each primitive', () => {
  const styles = StyleSheet.create({ card: { flex: 1, padding: 4, paddingHorizontal: 8 }, title: { fontSize: 18 } });
  assert.ok(Object.isFrozen(styles.card));
  assert.throws(() => {
    styles.card.padding = 12;
  }, TypeError);
  const view = styleKind('View'),
    text = styleKind('Text');
  const card = hostStyle(view, styles.card);
  assert.deepEqual(card, {
    paddingTop: 4,
    paddingRight: 8,
    paddingBottom: 4,
    paddingLeft: 8,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
  });
  assert.equal(hostStyle(view, styles.card), card);
  // The text inside a View inherits its font size.
  assert.deepEqual(hostStyle(text, styles.title), { fontSize: '1.125rem' });
  assert.deepEqual(hostStyle(view, styles.title), { fontSize: '1.125rem' });
  // A style the sheet did not make is converted on each render, with what it holds then.
  const inline = { width: 10 };
  assert.notEqual(hostStyle(view, inline), hostStyle(view, inline));
  inline.width = 20;
  assert.deepEqual(hostStyle(view, inline), { width: 20 });
  assert.equal(hostStyle(view, undefined), undefined);
});

test('a render that changes nothing of a view sends nothing for it', async () => {
  const styles = StyleSheet.create({ row: { flexDirection: 'row' } });
  const { root, batches } = nativeRoot();
  let count;
  function Screen() {
    const [n, setN] = useState(0);
    count = setN;
    return h(
      View,
      { className: 'screen' },
      h(View, { style: styles.row }, h(Text, { style: { fontSize: 16 } }, 'Count')),
      h(Text, null, String(n)),
    );
  }
  root.render(Screen, {});
  root.runInput(() => count(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    batches
      .slice(1)
      .flatMap((batch) => batch.commands)
      .map((c) => [c.op, c.props]),
    [['update', { value: '1' }]],
  );
  root.dispose();
});

test('unsupported input fails on a native target as on the web', (t) => {
  // The CSS engine of the host decides a text value.
  vi.stubGlobal('__bn', { lintInlineStyle: (css) => (css.endsWith(': wide') ? `\`${css}\` is refused` : null) });
  t.onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { root } = nativeRoot();
  assert.throws(
    () => root.render(() => h(View, { style: { backfaceVisibility: 'hidden' } }), {}),
    /Unsupported React Native style "backfaceVisibility"/,
  );
  assert.throws(
    () => root.render(() => h(Text, { style: { margin: 'wide' } }, 'x'), {}),
    /Invalid inline style `margin: "wide"`: `margin: wide` is refused/,
  );
  assert.throws(() => root.render(() => h(View, { onPress() {} }), {}), /onPress/);
  assert.throws(() => root.render(() => h(Text, { onLayout() {} }, 'x'), {}), /onLayout/);
  root.dispose();
  // `bake build` calls these in the place of the components (host-calls.ts). A view it read in
  // full is checked first, by the same function, and then hands React its props.
  assert.throws(
    () => View.$$bakeHost({ style: { backfaceVisibility: 'hidden' } }),
    /Unsupported React Native style "backfaceVisibility"/,
  );
  assert.throws(
    () => View.$$bakeAsWritten({ style: { width: 'wide' } }),
    /Invalid inline style `width: "wide"`: `width: wide` is refused/,
  );
  assert.throws(() => View.$$bakeAsWritten({ className: 5 }), /className/);
  assert.throws(() => Text.$$bakeAsWritten({ style: { color: 10n }, children: 'x' }), /inline style `color: 10`/);
  const props = { className: 'card', style: { width: 10, opacity: 0.5 }, children: 'x' };
  assert.equal(View.$$bakeAsWritten(props), props);
  // A value the adapter supports and leaves out (`null`) takes the conversion, in a checked
  // bundle as in a release bundle, so both render the same element.
  assert.deepEqual(View.$$bakeAsWritten({ style: { width: 10, height: null } }), { style: { width: 10 } });
});

test('only React TextInput receives the primitive sizing class alongside app classes', () => {
  const { root, batches } = nativeRoot();
  try {
    root.render(
      () => h(View, null, h(TextInput), h(TextInput, { multiline: true, className: 'notes' }), h('input'), h(Switch)),
      {},
    );
    assert.deepEqual(
      created(batches[0]).map(([type, props]) => [type, props.className]),
      [
        ['bake-container', undefined],
        ['bake-textinput', 'bake-textinput'],
        ['bake-textinput', 'bake-textinput notes'],
        ['input', undefined],
        ['bake-switch', undefined],
      ],
    );
  } finally {
    root.dispose();
  }
});

test('TextInput size reaches the native node of a single-line field, and no other primitive sends one', () => {
  const session = createSignalSession(createMockHost());
  const { root, batches } = nativeRoot();
  try {
    root.render(
      () =>
        h(
          View,
          null,
          h(TextInput, { size: 10 }),
          h(TextInput, { size: 10, multiline: true }),
          h(ActivityIndicator, { size: 36 }),
          h(CustomView, { customTypeId: 201, size: 5 } as any),
        ),
      {},
    );
    session.applyBatch(batches[0], root, (id) => ({ id }));
    const ids = batches[0].commands.filter((c) => c.op === 'create' && c.type !== 'bake-container').map((c) => c.id);
    assert.deepEqual(
      ids.map((id) => session.getHandle(id).attrs.get('size')),
      ['10', undefined, undefined, undefined],
    );
  } finally {
    root.dispose();
  }
});

test('TextInput placeholderTextColor reaches the native node of a single-line and a multiline field', () => {
  const session = createSignalSession(createMockHost());
  const { root, batches } = nativeRoot();
  try {
    root.render(
      () =>
        h(
          View,
          null,
          h(TextInput, { placeholder: 'One', placeholderTextColor: '#9A9A9A' }),
          h(TextInput, { placeholder: 'Many', placeholderTextColor: '#9A9A9A', multiline: true }),
          h(TextInput, { placeholder: 'Plain' }),
        ),
      {},
    );
    session.applyBatch(batches[0], root, (id) => ({ id }));
    const ids = batches[0].commands.filter((c) => c.op === 'create' && c.type !== 'bake-container').map((c) => c.id);
    assert.deepEqual(
      ids.map((id) => session.getHandle(id).attrs.get('placeholderTextColor')),
      ['#9A9A9A', '#9A9A9A', undefined],
    );
  } finally {
    root.dispose();
  }
});

test('TextInput drops size when it becomes multiline and takes it back', () => {
  const session = createSignalSession(createMockHost());
  const { root, batches } = nativeRoot();
  const Field = ({ multiline }) => h(TextInput, { size: 10, multiline });
  try {
    let id;
    for (const [multiline, size] of [
      [false, '10'],
      [true, undefined],
      [false, '10'],
    ]) {
      const from = batches.length;
      root.render(Field, { multiline });
      for (const batch of batches.slice(from)) session.applyBatch(batch, root, (id) => ({ id }));
      id ??= batches[0].commands.find((c) => c.op === 'create').id;
      assert.equal(session.getHandle(id).attrs.get('size'), size, `multiline ${multiline}`);
    }
  } finally {
    root.dispose();
  }
});

test('TextInput and Switch bind native DOM events (input, submit, change) and unwrap RN callbacks', () => {
  const { root, batches } = nativeRoot((name) =>
    /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
  );
  const texts: string[] = [];
  const changes: string[] = [];
  const submits: string[] = [];
  const switches: boolean[] = [];

  root.render(
    () =>
      h(
        View,
        null,
        h(TextInput, {
          testID: 'pair-input',
          value: '',
          keyboardType: 'url',
          returnKeyType: 'go',
          onChangeText: (text: string) => texts.push(text),
          onChange: (e: any) => changes.push(String(e?.target?.value ?? '')),
          onSubmitEditing: (e: any) => submits.push(String(e?.nativeEvent?.text ?? '')),
        }),
        h(TextInput, { testID: 'notes', multiline: true, numberOfLines: 3 }),
        h(Switch, {
          testID: 'fast-switch',
          value: true,
          onValueChange: (next: boolean) => switches.push(next),
        }),
      ),
    {},
  );

  const commands = batches[0].commands;
  const inputCreate = commands.find((c) => c.op === 'create' && c.props?.['data-testid'] === 'pair-input');
  const switchCreate = commands.find((c) => c.op === 'create' && c.props?.['data-testid'] === 'fast-switch');
  const notes = commands.find((c) => c.op === 'create' && c.props?.['data-testid'] === 'notes');
  assert.equal(notes.type, 'bake-textinput');
  assert.equal(notes.props.multiline, true);
  assert.equal(notes.props.numberOfLines, 3);
  assert.equal(inputCreate.type, 'bake-textinput');
  assert.equal(inputCreate.props.keyboardType, 'url');
  assert.equal(inputCreate.props.returnKeyType, 'go');
  assert.equal(switchCreate.type, 'bake-switch');
  assert.equal(switchCreate.props.checked, true);
  assert.equal(switchCreate.props.value, true);

  const inputEvents = commands.filter((c) => c.op === 'event' && c.id === inputCreate.id);
  const switchEvents = commands.filter((c) => c.op === 'event' && c.id === switchCreate.id);
  assert.deepEqual(inputEvents.map((e) => e.type).sort(), ['input', 'submit']);
  assert.deepEqual(
    switchEvents.map((e) => e.type),
    ['change'],
  );

  const inputListener = inputEvents.find((e) => e.type === 'input').listener.id;
  const submitListener = inputEvents.find((e) => e.type === 'submit').listener.id;
  const switchListener = switchEvents.find((e) => e.type === 'change').listener.id;

  root.dispatchEvent(inputListener, { type: 'input', target: { value: 'codex-relay://pair' } });
  root.dispatchEvent(submitListener, { type: 'submit', target: { value: 'codex-relay://pair' } });
  root.dispatchEvent(switchListener, { type: 'change', target: { checked: false } });

  assert.deepEqual(texts, ['codex-relay://pair']);
  assert.deepEqual(changes, ['codex-relay://pair']);
  assert.deepEqual(submits, ['codex-relay://pair']);
  assert.deepEqual(switches, [false]);
  root.dispose();
});

test('Universal UI TextInput submits on the native submit event, not on an Enter keydown', async () => {
  // Android sends keydown as `Process` (keyCode 229) while an IME word is unfinished, so the
  // keyboard's return key reaches the app only as the host's submit event.
  const { TextInput: UiTextInput } = await import('./ui/elements.js');
  const { root, batches } = nativeRoot((name) =>
    /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
  );
  const submits: string[] = [];
  root.render(
    () => h(UiTextInput, { testID: 'name', defaultValue: 'Ada', onSubmitEditing: (e: any) => submits.push(e.text) }),
    {},
  );
  const commands = batches[0].commands;
  const input = commands.find((c) => c.op === 'create' && c.props?.['data-testid'] === 'name');
  const events = commands.filter((c) => c.op === 'event' && c.id === input.id);
  assert.deepEqual(events.map((e) => e.type).sort(), ['input', 'submit']);
  root.dispatchEvent(events.find((e) => e.type === 'submit').listener.id, { type: 'submit', target: { value: 'Ada' } });
  assert.deepEqual(submits, ['Ada']);
  root.dispose();
});

test('a host-defined view sends only named props and delivers the selected detail to its current callback', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const { root, batches } = nativeRoot(
    (name) => name === 'onCustomEvent' && { type: 'customevent', priority: 'discrete' },
  );
  const GreetingView = defineCustomView({ name: 'GreetingView', props: ['text'], events: ['select'] });
  const selected = [];
  const element = (id) => ({ id });
  function render(text) {
    root.render(
      () =>
        h(GreetingView, {
          text,
          testID: 'greeting',
          privateValue: 'local',
          onSelect: (detail) => selected.push([text, detail]),
          onDelete: () => assert.fail('not an exposed event'),
        }),
      {},
    );
    for (const batch of batches.splice(0)) session.applyBatch(batch, root, element);
    const view = bn.root().children[0];
    assert.equal(view.customTypeId, GreetingView.customTypeId);
    assert.deepEqual(JSON.parse(view.customPayload), { text });
    session.dispatchFromNative(root, element, null, bn.key(view), 'delete', 0, '{}');
    session.dispatchFromNative(root, element, null, bn.key(view), 'select', 0, '{"text":"native"}');
  }
  render('before');
  render('after');
  assert.deepEqual(selected, [
    ['before', { text: 'native' }],
    ['after', { text: 'native' }],
  ]);
  root.dispose();
});

test('a host-defined view sends every accessibility prop, as CustomView does', () => {
  const Badge = defineCustomView({ name: 'Badge' });
  const props = {
    testID: 'badge',
    nativeID: 'badge-id',
    accessibilityLabel: 'prop',
    'aria-label': 'Label',
    accessibilityHint: 'Hint',
    accessibilityRole: 'header',
    accessibilityState: { busy: true, disabled: false },
    accessibilityValue: { now: 3, text: 'three' },
    accessibilityLiveRegion: 'polite',
    accessibilityElementsHidden: true,
    'aria-describedby': 'help',
    'data-kind': 'k',
  };
  const sent = (type) => {
    const bn = createMockHost();
    const session = createSignalSession(bn);
    const { root, batches } = nativeRoot(() => null);
    root.render(() => h(type, props), {});
    for (const batch of batches.splice(0)) session.applyBatch(batch, root, (id) => ({ id }));
    const { attrs } = bn.root().children[0];
    root.dispose();
    return Object.fromEntries([...attrs].filter(([name]) => /^(?:aria-|data-|role$|id$)/.test(name)).sort());
  };
  const got = sent(Badge);
  assert.deepEqual(got, sent(CustomView));
  assert.equal(got['aria-label'], 'Label');
  assert.equal(got['aria-describedby'], 'help');
  assert.equal(got['aria-valuetext'], 'three');
});

test('CustomView delivers native custom events (barcodeScanned, permission) through signal-driver + native-reconciler', () => {
  const bn = createMockHost();
  const prevBn = globalThis.__bn;
  globalThis.__bn = bn;
  try {
    const session = createSignalSession(bn);
    const { root, batches } = nativeRoot((name) => {
      if (name === 'onCustomEvent') return { type: 'customevent', priority: 'discrete' };
      return null;
    });
    const events: Array<{ type: string; detail: any }> = [];

    root.render(
      () =>
        h(CustomView, {
          customTypeId: 201,
          customPayload: { active: true, facing: 'back' },
          onCustomEvent: (e: any) => events.push({ type: e.type, detail: e.detail }),
        }),
      {},
    );

    const elementFn = (id: number) => ({ id });
    for (const batch of batches) {
      session.applyBatch(batch, root, elementFn);
    }

    const camNode = bn.root().children[0];
    assert.equal(camNode.customTypeId, 201);
    assert.ok(
      camNode.handlers !== 0,
      'CustomView with onCustomEvent must register a non-zero handler mask so Android/iOS bind nodePtr',
    );

    const key = bn.key(camNode);
    assert.equal(
      session.dispatchFromNative(
        root,
        elementFn,
        null,
        key,
        'barcodeScanned',
        0,
        JSON.stringify({ type: 'qr', data: 'codex-relay://pair?serverUrl=https://relay.test' }),
      ),
      1,
    );
    assert.equal(
      session.dispatchFromNative(
        root,
        elementFn,
        null,
        key,
        'permission',
        0,
        JSON.stringify({ granted: true, status: 'granted', canAskAgain: true }),
      ),
      1,
    );
    assert.deepEqual(events, [
      { type: 'barcodeScanned', detail: { type: 'qr', data: 'codex-relay://pair?serverUrl=https://relay.test' } },
      { type: 'permission', detail: { granted: true, status: 'granted', canAskAgain: true } },
    ]);
    root.dispose();
  } finally {
    globalThis.__bn = prevBn;
  }
});

const eventNames = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onPointerEnter',
  'onPointerLeave',
  'onAnimationStart',
  'onAnimationEnd',
  'onTransitionEnd',
  'onScroll',
  'onWheel',
  'onKeyDown',
  'onKeyUp',
  'onFocus',
  'onBlur',
  'onClick',
];
const className = 'flex-row p-4 bg-blue-500';
const attrs = {
  id: 'item',
  tabIndex: 0,
  role: 'tab',
  'aria-controls': 'panel',
  'aria-labelledby': 'title',
  'aria-owns': 'child',
  'aria-orientation': 'vertical',
  'aria-hidden': 'false',
  'aria-activedescendant': 'child',
  'data-state': 'open',
  'data-testid': 'tab',
  'data-extra': 'extra',
};

test('native host calls forward standard events and attributes without inline button defaults', () => {
  const handlers = Object.fromEntries(eventNames.map((name) => [name, () => {}]));
  for (const Component of [View, SafeAreaView, Text, Pressable]) {
    const host = Component.$$bakeHost({ className, ...attrs, ...handlers });
    for (const [key, value] of Object.entries({ ...attrs, ...handlers })) assert.equal(host[key], value, key);
    assert.equal(host.className, className);
    if (Component === Pressable) assert.equal(host.style, undefined);
  }
  const calls = [];
  const button = Pressable.$$bakeHost({
    onPointerDown: () => calls.push('down'),
    onPressIn: () => calls.push('in'),
    onPointerUp: () => calls.push('up'),
    onPressOut: () => calls.push('out'),
    onPress: () => calls.push('press'),
    onClick: () => calls.push('click'),
  });
  button.onPointerDown({});
  button.onPointerUp({});
  assert.deepEqual(calls.splice(0), ['down', 'up'], 'a finger that is down is not yet a press');
  button.onPressIn({});
  button.onPressOut({});
  button.onClick({});
  assert.deepEqual(calls.sort(), ['click', 'in', 'out', 'press']);
  const disabled = Pressable.$$bakeHost({ disabled: true, onPressIn() {}, onPressOut() {} });
  assert.equal(disabled.onPressIn, undefined);
  assert.equal(typeof disabled.onPressOut, 'function', 'a press that began before still ends');
});

test('dynamic Pressable follows the press that shows, not the finger', () => {
  vi.useFakeTimers();
  const { root, batches } = nativeRoot((name) => /^on[A-Z]/.test(name) && { type: name, priority: 'discrete' });
  try {
    const seen = [];
    const handlers = Object.fromEntries(eventNames.map((name) => [name, () => seen.push(name)]));
    const Screen = (props) =>
      h(Pressable, {
        ...handlers,
        onPressIn: () => seen.push('in'),
        onPressOut: () => seen.push('out'),
        onLongPress: () => seen.push('long'),
        style: ({ pressed }) => {
          seen.push(pressed ? 'look on' : 'look off');
          return { opacity: pressed ? 0.5 : 1 };
        },
        ...props,
      });
    const render = (props = {}) => root.render(Screen, props);
    render();
    const listeners = new Map();
    const fire = (type, payload = {}) => {
      for (const batch of batches.splice(0))
        for (const c of batch.commands) if (c.op === 'event') listeners.set(c.type, c.listener?.id);
      root.dispatchEvent(listeners.get(type), payload);
    };
    const take = () => seen.splice(0);
    take();
    for (const pointer of ['onPointerDown', 'onPointerUp', 'onPointerCancel', 'onPointerLeave']) {
      fire(pointer);
      assert.deepEqual(take(), [pointer], 'a pointer event alone presses nothing');
    }
    // A quick tap in something that scrolls: the click comes before the look ends.
    fire('onPressIn', { heldMs: 40 });
    fire('onClick');
    vi.advanceTimersByTime(600);
    fire('onPressOut', { heldMs: 40 });
    assert.deepEqual(take(), ['in', 'look on', 'onClick', 'out', 'look off']);
    // The long press counts from the touch, not from the look.
    fire('onPressIn', { heldMs: 100, useUp: () => seen.push('used up') });
    vi.advanceTimersByTime(399);
    assert.deepEqual(take(), ['in', 'look on']);
    vi.advanceTimersByTime(1);
    fire('onPressOut', { heldMs: 600 });
    // The core keeps the click of a press that is used up (tests/nested-press).
    assert.deepEqual(take(), ['used up', 'long', 'out', 'look off'], 'a long press is no click');
    // Disabled by its own handler: the look still goes.
    fire('onPressIn', { heldMs: 0 });
    render({ disabled: true });
    take();
    fire('onPressOut', { heldMs: 10 });
    assert.deepEqual(take(), ['out', 'look off']);
  } finally {
    root.dispose();
    vi.useRealTimers();
  }
});

test('React Modal reports core focus on entry and return without a native button focus echo', async () => {
  const { Modal } = await import('./components.js');
  const host = createMockHost();
  const focused = [];
  const session = createSignalSession({
    ...host,
    platform: 'ios',
    commit() {
      const [trigger, modal] = host.root().children[0].children;
      return { focusKey: host.key(modal ? modal.children[0] : trigger) };
    },
  });
  const { root, batches } = nativeRoot((name) => name === 'onFocus' && { type: 'focus', priority: 'discrete' });
  function Dialog({ visible }) {
    return h(
      View,
      null,
      h(Pressable, { onFocus: () => focused.push('open-dialog') }),
      h(Modal, { visible }, h(Pressable, { onFocus: () => focused.push('dialog-first') })),
    );
  }
  for (const visible of [true, false]) {
    root.render(Dialog, { visible });
    for (const batch of batches.splice(0)) session.applyBatch(batch, root, (id) => ({ id }));
    await Promise.resolve();
  }
  assert.deepEqual(focused, ['dialog-first', 'open-dialog']);
  session.dispose();
  root.dispose();
});

test('native View, Text, and Pressable refs expose measureInWindow on mount with fresh committed layout, add root origin, return zeros after unmount, and skip callback when never attached', () => {
  const bn = createMockHost();
  const rects = new Map<number, { x: number; y: number; width: number; height: number }>();
  bn.rootWindowOrigin = () => ({ x: 8, y: 34 });
  bn.rect = (node: any) => rects.get(bn.key(node)) ?? { x: 0, y: 0, width: 0, height: 0 };
  const session = createSignalSession(bn);
  const refs = createSignalViewRefs(session);
  globalThis.__bakeViewRefs = refs;

  const handles = new Map<number, { id: number }>();
  const getEl = (id: number) => {
    let el = handles.get(id);
    if (!el) handles.set(id, (el = { id }));
    return el;
  };
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify: (name) => (/^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null),
    },
    updates: { classify: () => 'update' },
    prepareBatch: (_container, batch) => ({
      apply() {
        session.applyBatch(batch, root, getEl);
        const rootChildren = bn.root().children[0]?.children ?? [];
        const [vNode, tNode, pNode, dpNode] = rootChildren;
        if (vNode) rects.set(bn.key(vNode), { x: 10, y: 20, width: 100, height: 40 });
        if (tNode) rects.set(bn.key(tNode), { x: 10, y: 68, width: 84, height: 18 });
        if (pNode) rects.set(bn.key(pNode), { x: 24, y: 96, width: 120, height: 36 });
        if (dpNode) rects.set(bn.key(dpNode), { x: 24, y: 140, width: 110, height: 32 });
      },
    }),
    getPublicInstance: (_container, id) => getEl(id),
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
      h(View, { ref: vRef }),
      h(Text, { ref: tRef }, 'Label'),
      h(Pressable, { ref: pRef }, h(Text, null, 'Action')),
      h(Pressable, { ref: dpRef, style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }) }, 'Dynamic'),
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
    let neverAttachedCalls = 0;
    refs.ref({ id: 9999 }).measureInWindow(() => {
      neverAttachedCalls++;
    });
    assert.equal(neverAttachedCalls, 0);

    root.render(Screen, { shown: false });
    assert.equal(vRef.current, null);
    assert.equal(tRef.current, null);
    assert.equal(pRef.current, null);
    assert.equal(dpRef.current, null);
    const detached: number[][] = [];
    retainedView.measureInWindow((x, y, w, h) => detached.push([x, y, w, h]));
    assert.deepEqual(detached, [[0, 0, 0, 0]]);
  } finally {
    session.dispose();
    root.dispose();
    delete globalThis.__bakeViewRefs;
  }
});

test('a style that an app component hands on keeps its CSS properties, also when they come later', () => {
  const Wrapper = ({ style, ...props }) => h(View, { ...props, style });
  const { root, batches } = nativeRoot();
  const styles = StyleSheet.create({ card: { flex: 1 } });
  /** The CSS text that the host gets for the last style. */
  const drawn = () => {
    const styled = batches.at(-1).commands.filter((c) => c.props?.style);
    return styled.map((c) => encodeExtraInlineCss(c.props.style));
  };
  const render = (on) =>
    root.render(
      () => h(Wrapper, { style: [styles.card, on && { touchAction: 'pan-y', boxShadow: '0 1px 2px red' }] }),
      {},
    );
  render(false);
  assert.deepEqual(drawn(), ['']);
  render(true);
  assert.deepEqual(drawn(), ['touch-action:pan-y;box-shadow:0 1px 2px red;']);
  render(false);
  assert.deepEqual(drawn(), ['']);
});

test('a Pressable with accessible={false} is a box with the role none, and no button', () => {
  const props = (type, given) => {
    const { root, batches } = nativeRoot();
    root.render(() => h(type, given), {});
    const host = created(batches[0])[0][1];
    root.dispose();
    return host;
  };
  const onPress = () => {};
  for (const given of [{ accessible: false }, { role: 'none' }, { accessibilityRole: 'presentation' }]) {
    const host = props(Pressable, { ...given, onPress });
    assert.equal(host.role, given.role ?? given.accessibilityRole ?? 'none');
    assert.equal(host['data-bake-button'], undefined);
    // A View with a press listener takes no focus from a press either, so no tab index stands in for the mark.
    assert.equal(host.tabIndex, undefined);
  }
  // Disabled, it still takes the press from a button around it.
  const disabled = props(Pressable, { accessible: false, disabled: true, onPress });
  assert.equal(disabled.role, 'none');
  assert.ok(disabled['data-bake-button']);
  // A written role wins, and what is accessible anyway stays what it is.
  assert.equal(props(Pressable, { accessible: false, role: 'link', onPress }).role, 'link');
  assert.equal(props(Pressable, { accessible: true, onPress }).role, 'button');
  assert.equal(props(View, { accessible: false }).role, 'none');
  assert.equal(props(Text, { accessible: false }).role, 'none');
  assert.equal(props(View, {}).role, undefined);
});

test('accessible that changes at run time gives the host what a fresh mount gives', () => {
  const run = (steps) => {
    const { root, batches } = nativeRoot();
    const host = createMockHost();
    const last: any = {};
    const session = createSignalSession({
      ...host,
      attr: (node, name, value) => ((last[name] = value), host.attr(node, name, value)),
      handlers: (node, mask) => ((last.mask = mask), host.handlers(node, mask)),
    });
    for (const accessible of steps) {
      root.render(() => h(Pressable, { accessible, onPress() {} }), {});
      session.applyBatch(batches.at(-1), root, (id) => ({ id }));
    }
    root.dispose();
    return last;
  };
  assert.deepEqual([run([false]).role, run([false]).mask], ['none', HANDLER_PRESS]);
  assert.deepEqual([run([true]).role, run([true]).mask], ['button', HANDLER_PRESS | HANDLER_BUTTON]);
  assert.deepEqual(run([false, true]), run([true]));
  assert.deepEqual(run([true, false]), run([false]));
});
