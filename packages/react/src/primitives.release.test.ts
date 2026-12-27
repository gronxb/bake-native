// node --test packages/react/src/primitives.release.test.ts
//
// The primitives in a release bundle on a device (checked.js): nothing is checked while a view
// renders. A prop or style property a view does not have is left out, a value of the wrong type
// is left out, and any other value goes to the host as written, where the style engine drops what
// it cannot read (native/rust/crates/bake-css/tests/adapter_release.rs). Nothing throws, and the
// batch still encodes. primitives.native.test.ts covers the same views where the adapter checks.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createBatchWriter } from '../../core/src/batch-wire.js';
import { encodeExtraInlineCss } from '../../core/src/signal/style-keys.js';
import { transform } from '../../core/src/transform.js';

// A `bake build` release bundle defines both; neither bake flag is set on a device.
globalThis.__BAKE_TARGET__ = 'ios';
globalThis.__BAKE_DEV__ = false;
// The CSS engine knows the names. The adapter asks it once for each one that is not in its own table.
const refused = ['backface-visibility', 'writing-direction', 'constructor', 'to-string', '-gap'];
globalThis.__bn = {
  lintInlineStyle: (css) => (refused.includes(css.split(':')[0]) ? 'the engine does not support it' : null),
};
const { createElement: h, createRef, useState } = await import('react');
const { reactRenderer } = await import('./native-reconciler.js');
const { checked } = await import('./checked.js');
const { Image, Pressable, Text, View } = await import('./primitives.js');
const { StyleSheet, passesThrough, validateStyleProperty } = await import('./style.js');

function nativeRoot() {
  const batches = [];
  const writer = createBatchWriter();
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify: (name) => /^on[A-Z]/.test(name) && { type: name.slice(2).toLowerCase(), priority: 'discrete' },
    },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id }),
    // The host runtime's encoder: a value it cannot write would throw here.
    prepareBatch: (_container, batch) => ({
      apply() {
        writer.encode(batch);
        batches.push(batch);
      },
    }),
  });
  return { root, batches };
}
const created = (batch) =>
  batch.commands.filter((c) => c.op === 'create' && c.type !== '#text').map((c) => [c.type, c.props]);
const events = (batch) => batch.commands.filter((c) => c.op === 'event').map((c) => c.type);

test("a release bundle does not check on a device; the build's first render of it does", async () => {
  assert.equal(checked, false);
  // The same bundle while the build renders its first screen: bake-frame and the layout preview
  // each set their flag before the bundle runs (a module is read again under another query).
  for (const flag of ['__bakeBaking', '__bakeBakePreview']) {
    globalThis[flag] = true;
    try {
      assert.equal(
        (await import(/* @vite-ignore */ new URL(`./checked.js?${flag}`, import.meta.url).href)).checked,
        true,
        flag,
      );
    } finally {
      delete globalThis[flag];
    }
  }
  // A bake dev bundle checks on a device.
  globalThis.__BAKE_DEV__ = true;
  try {
    const devSpec = './checked.js?dev';
    assert.equal((await import(devSpec)).checked, true);
  } finally {
    globalThis.__BAKE_DEV__ = false;
  }
});

test('a prop a view does not have is left out', () => {
  const { root, batches } = nativeRoot();
  const ref = createRef();
  root.render(
    () =>
      h(
        View,
        { className: 'screen', onPress() {}, onClick() {}, title: 'x', contentEditable: true },
        h(Text, { onLayout() {}, ellipsizeMode: 'tail', className: 'title' }, 'Title'),
        h(Image, { source: 'cover.png', onPress() {}, ref, alt: 'Cover' }, h(Text, null, 'child')),
        h(Pressable, { onHoverIn() {}, onPress() {} }, 'Go'),
      ),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    ['bake-container', { className: 'screen' }],
    ['bake-text', { className: 'title' }],
    [
      'bake-image',
      {
        src: 'cover.png',
        alt: 'Cover',
      },
    ],
    ['bake-container', { 'data-bake-button': 'true', role: 'button', accessibilityRole: 'button' }],
  ]);
  assert.deepEqual(events(batches[0]), ['click', 'click']);
  assert.equal(ref.current, null, 'Image does not take a ref');
  root.dispose();
});

test('a prop value of the wrong type is left out', () => {
  const { root, batches } = nativeRoot();
  let pressed = 0;
  root.render(
    () =>
      h(
        View,
        {
          className: () => 'screen',
          nativeID: 7,
          testID: {},
          accessibilityLabel: ['a'],
          accessibilityHint: 3,
          accessibilityRole: {},
          accessibilityState: 'busy',
          ref: 'card',
          onLayout: 'measure',
          style: 'width: 10px',
        },
        h(View, {
          accessibilityState: { selected: true, checked: 'mixed', busy: 'yes', expanded: null },
          style: () => ({ width: 10 }),
        }),
        h(Text, { style: [{ fontSize: 16 }, 'bold', 12, [null, { fontWeight: 'bold' }]] }, 'Title'),
        h(Image, { source: { url: 'cover.png' }, resizeMode: 'tile', alt: 5, accessibilityLabel: 6 }),
        h(Pressable, { onPress: 'go', disabled: 'no', onLayout: 5 }, 'Go'),
        h(
          Pressable,
          {
            onPress() {
              pressed++;
            },
            accessibilityState: { disabled: true },
          },
          'Stop',
        ),
      ),
    {},
  );
  const [screen, state, title, image, go, stop] = created(batches[0]);
  assert.deepEqual(screen, ['bake-container', {}]);
  assert.deepEqual(state, ['bake-container', { 'aria-selected': 'true', 'aria-checked': 'mixed' }]);
  assert.deepEqual(title, ['bake-text', { style: { fontSize: '1rem', fontWeight: 'bold' } }]);
  assert.equal(image[1].src, undefined);
  assert.equal(image[1].alt, '');
  assert.equal(image[1].style.objectFit, 'cover');
  assert.deepEqual([go[1].disabled, go[1]['aria-disabled']], [undefined, undefined]);
  assert.deepEqual([stop[1].disabled, stop[1]['aria-disabled']], [true, 'true']);
  assert.deepEqual(
    events(batches[0]),
    [],
    'no listener for a handler that is not a function, none on a disabled Pressable',
  );
  assert.equal(pressed, 0);
  root.dispose();
});

test('a style property a view does not have and a value that is not a number or a string are left out', () => {
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        View,
        {
          style: {
            width: 120,
            backfaceVisibility: 'hidden',
            writingDirection: 'ltr',
            fontSize: 22,
            color: 'red',
            height: {},
            minWidth: () => 1,
            maxWidth: 10n,
            top: Symbol('top'),
            left: true,
            opacity: null,
            zIndex: undefined,
            padding: [4],
            paddingHorizontal: 8,
            margin: {},
            flex: 'x',
          },
        },
        h(Text, { style: { fontSize: 22, color: 'red', flex: 1, flexGrow: {}, flexBasis: 10n } }, 'Title'),
        h(View, { style: { flex: NaN, width: 10 } }),
      ),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    [
      'bake-container',
      { style: { width: 120, fontSize: '1.375rem', color: 'red', paddingRight: 8, paddingLeft: 8, flex: 'x' } },
    ],
    ['bake-text', { style: { fontSize: '1.375rem', color: 'red', flexGrow: 1, flexShrink: 1, flexBasis: 0 } }],
    ['bake-container', { style: { width: 10 } }],
  ]);
  root.dispose();
});

test('any other value goes to the host as written, for the style engine to read or drop', () => {
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        View,
        {
          style: {
            width: 'wide',
            height: -4,
            opacity: 7,
            display: 'grid',
            backgroundColor: 'no-color',
            transform: 'spin(3)',
            borderWidth: NaN,
            margin: 'wide',
            zIndex: 1.5,
          },
        },
        h(Text, { style: { fontSize: 'big', lineHeight: '20px', fontWeight: 'heavy', textAlign: 'middle' } }, 'Title'),
      ),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    [
      'bake-container',
      {
        style: {
          width: 'wide',
          height: -4,
          opacity: 7,
          display: 'grid',
          backgroundColor: 'no-color',
          transform: 'spin(3)',
          borderWidth: NaN,
          zIndex: 1.5,
          margin: 'wide',
        },
      },
    ],
    ['bake-text', { style: { fontSize: 'big', lineHeight: '20px', fontWeight: 'heavy', textAlign: 'middle' } }],
  ]);
  root.dispose();
});

test('StyleSheet.create and flatten take what they are given', () => {
  const styles = StyleSheet.create({
    card: { padding: 'wide', backfaceVisibility: 'hidden', flex: 1 },
    broken: 'bold',
    title: { fontSize: 18 },
  });
  assert.ok(Object.isFrozen(styles.card));
  assert.equal(styles.broken, 'bold');
  assert.equal(StyleSheet.create(null), null);
  assert.equal(StyleSheet.flatten('bold'), undefined);
  assert.deepEqual(StyleSheet.flatten([{ width: 1 }, 'bold', [{ height: 2 }]]), { width: 1, height: 2 });
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(View, { style: styles.card }, h(Text, { style: styles.broken }, 'a'), h(Text, { style: styles.title }, 'b')),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    [
      'bake-container',
      {
        style: {
          padding: 'wide',
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
        },
      },
    ],
    ['bake-text', {}],
    ['bake-text', { style: { fontSize: '1.125rem' } }],
  ]);
  root.dispose();
});

test('an update with unsupported input changes only what the view has', async () => {
  const { root, batches } = nativeRoot();
  let set;
  function Screen() {
    const [bad, setBad] = useState(false);
    set = setBad;
    return h(
      View,
      bad
        ? { className: 5, style: { width: {}, height: 20, fontSize: 30 }, onPress() {} }
        : { className: 'card', style: { width: 10, height: 10 } },
      h(Text, bad ? { style: { fontSize: {} }, ref: 'x' } : { style: { fontSize: 16 } }, 'Title'),
    );
  }
  root.render(Screen, {});
  root.runInput(() => set(true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    batches
      .slice(1)
      .flatMap((batch) => batch.commands)
      .map((c) => [c.op, c.props]),
    [
      // The Text first: its style has nothing left. Then the View, without the class.
      ['update', { style: {} }],
      ['update', { style: { height: 20, fontSize: '1.875rem' } }],
    ],
  );
  root.dispose();
});

// `bake build` calls `$$bakeAsWritten` for a View or a Text whose props it read in full
// (host-calls.ts): `className`, `children` and a style object of properties that pass through.
test('a view the build read in full hands React its props object', () => {
  for (const [view, props] of [
    [View, {}],
    [
      View,
      {
        className: 'ball',
        style: { position: 'absolute', width: 12, backgroundColor: '#f00', transform: 'translate(4px, 8px)' },
        children: 'x',
      },
    ],
    [Text, { className: 'pill', style: { color: 'red', fontWeight: 600 }, children: ['a', 'b'] }],
    // Not a value the adapter supports, and one the style engine drops: it goes as written.
    [View, { style: { width: 'wide', opacity: NaN } }],
  ]) {
    assert.equal(view.$$bakeAsWritten(props), props);
    // The conversion gives the same element.
    assert.deepEqual(view.$$bakeHost(props), { style: undefined, ...props });
  }
});

test('with a value that is not a string or a number such a view takes the conversion', () => {
  const cyclic: any = {};
  cyclic.self = cyclic;
  for (const [view, props] of [
    [View, { className: 5, style: { width: 10 } }],
    [View, { className: null }],
    [View, { className: 'card', style: { width: 10, height: {} } }],
    [View, { style: { width: 10n } }],
    [View, { style: { top: cyclic, left: () => 4, opacity: Symbol('half'), zIndex: true } }],
    [View, { style: { width: undefined, height: null, opacity: 1 } }],
    [Text, { style: { color: ['red'], fontWeight: 'bold' }, children: 'Title' }],
  ]) {
    const host = view.$$bakeAsWritten(props);
    assert.notEqual(host, props);
    assert.deepEqual(host, view.$$bakeHost(props));
    assert.ok(Object.values(host.style ?? {}).every((value) => typeof value === 'number' || typeof value === 'string'));
    assert.ok(host.className === undefined || typeof host.className === 'string');
  }
  // The batch of such a screen encodes: nothing the writer cannot write reaches it.
  const { root, batches } = nativeRoot();
  root.render(
    () =>
      h(
        'bake-container',
        View.$$bakeAsWritten({ className: 'card', style: { width: 10n, top: cyclic, height: 20 } }),
        h('bake-text', Text.$$bakeAsWritten({ style: { color: 10n, fontWeight: 'bold' }, children: 'Title' })),
      ),
    {},
  );
  assert.deepEqual(created(batches[0]), [
    ['bake-container', { style: { height: 20 }, className: 'card' }],
    ['bake-text', { style: { fontWeight: 'bold' } }],
  ]);
  root.dispose();
});

test('release mode preserves Transform builder instances while dropping plain objects on transform', () => {
  const tr = transform().translate(12, -8).rotate(45).scale(2);
  const styles = StyleSheet.create({ box: { width: 40 } });
  const direct = View.$$bakeHost({ style: { transform: tr } });
  assert.equal(direct.style.transform, tr);

  const patched = View.$$bakeHost({ style: [styles.box, { transform: tr }] });
  assert.equal(patched.style.width, 40);
  assert.equal(patched.style.transform, tr);

  const written = View.$$bakeAsWritten({ style: { transform: tr } });
  assert.equal(written.style.transform, tr);

  const plainObj = View.$$bakeHost({ style: { width: 20, transform: {} } });
  assert.deepEqual(plainObj.style, { width: 20 });
});

test('every property that passes through is one the conversion writes as it is', () => {
  // What the build reads as "written as on the host" (passesThrough) against what convert does.
  const names = [
    'width',
    'height',
    'flexBasis',
    'minWidth',
    'maxWidth',
    'minHeight',
    'maxHeight',
    'padding',
    'paddingHorizontal',
    'paddingVertical',
    'paddingLeft',
    'paddingRight',
    'paddingTop',
    'paddingBottom',
    'margin',
    'marginHorizontal',
    'marginVertical',
    'marginTop',
    'marginRight',
    'marginBottom',
    'marginLeft',
    'top',
    'right',
    'bottom',
    'left',
    'borderWidth',
    'borderRadius',
    'gap',
    'rowGap',
    'columnGap',
    'fontSize',
    'lineHeight',
    'flexGrow',
    'flexShrink',
    'letterSpacing',
    'flex',
    'transform',
    'opacity',
    'zIndex',
    'display',
    'position',
    'alignContent',
    'alignItems',
    'alignSelf',
    'justifyContent',
    'flexDirection',
    'flexWrap',
    'overflow',
    'overflowX',
    'overflowY',
    'inset',
    'borderStyle',
    'fontStyle',
    'textAlign',
    'fontWeight',
    'textOverflow',
    'whiteSpace',
    'fontFamily',
    'backgroundColor',
    'borderColor',
    'color',
    '--gap',
  ];
  // The list is every property the adapter has, and a custom property.
  for (const name of names) validateStyleProperty(name, undefined);
  for (const name of ['backfaceVisibility', 'writingDirection', 'constructor', '__proto__', 'toString', '0', '-gap']) {
    assert.throws(() => validateStyleProperty(name, undefined), /Unsupported React Native style/, name);
    assert.equal(passesThrough('View', name), false, name);
    assert.equal(passesThrough('Text', name), false, name);
  }
  const passing = { View: [], Text: [] };
  for (const [component, view] of [
    ['View', View],
    ['Text', Text],
  ])
    for (const name of names) {
      if (!passesThrough(component, name)) continue;
      passing[component].push(name);
      // Values a conversion would change if the property had one: a number (rem), and the words
      // `fontFamily` and `textAlign` rewrite. Next to a shorthand that would write the property too.
      for (const value of [16, 'System', 'auto']) {
        const style = { padding: 1, margin: 2, flex: 3, [name]: value };
        assert.equal(view.$$bakeHost({ style }).style[name], value, `${component} ${name}`);
        assert.deepEqual(
          view.$$bakeHost({ style: { [name]: value } }).style,
          { [name]: value },
          `${component} ${name}`,
        );
      }
    }
  // A Text converts its font size, line height, family and alignment and expands the shorthands.
  assert.deepEqual(
    names.filter((name) => !passing.Text.includes(name)),
    [
      'padding',
      'paddingHorizontal',
      'paddingVertical',
      'paddingLeft',
      'paddingRight',
      'paddingTop',
      'paddingBottom',
      'margin',
      'marginHorizontal',
      'marginVertical',
      'marginTop',
      'marginRight',
      'marginBottom',
      'marginLeft',
      'fontSize',
      'lineHeight',
      'flex',
      'textAlign',
      'fontFamily',
    ],
  );
  // The text inside a View inherits what the View has.
  assert.deepEqual(passing.View, passing.Text);
});

test('one inline value over a StyleSheet style reaches the host, and goes again', async () => {
  const { createMockHost, createSignalSession, STYLE_KEY_NAMES } = await import('@bake-native/core/host');
  const host = createMockHost();
  const signal = createSignalSession(host);
  const elements = new Map();
  const element = (id) => elements.get(id) ?? elements.set(id, { id }).get(id);
  const driver = {
    id: 'native',
    signal,
    events: { classify: (prop) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => element(id),
    hasPublicInstance: (id) => elements.has(id),
    prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element) }),
  };
  const root = reactRenderer.createRoot(driver);
  signal.setHostContext(root, element);
  const { card } = StyleSheet.create({ card: { width: 100, opacity: 0.5 } });
  const Card = ({ pressed }) => h(View, { style: [card, pressed && { transform: 'scale(0.98)' }] });
  const styles = () =>
    Object.fromEntries([...signal.getHandle(1).styles].map(([id, entry]) => [STYLE_KEY_NAMES[id], entry.value]));

  root.render(Card, { pressed: false });
  assert.deepEqual(styles(), { width: 100, opacity: 0.5 });
  root.render(Card, { pressed: true });
  assert.deepEqual(styles(), { width: 100, opacity: 0.5, scaleX: 0.98, scaleY: 0.98 });
  root.render(Card, { pressed: false });
  assert.deepEqual(styles(), { width: 100, opacity: 0.5 });
  assert.ok(host._stats.commits > 0);
});

test('a custom property over a StyleSheet style reaches the host as text, and goes again', async () => {
  const { createMockHost, createSignalSession } = await import('@bake-native/core/host');
  const signal = createSignalSession(createMockHost());
  const element = (id) => ({ id });
  const driver = {
    id: 'native',
    signal,
    events: { classify: () => null },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => element(id),
    hasPublicInstance: () => true,
    prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element) }),
  };
  const root = reactRenderer.createRoot(driver);
  signal.setHostContext(root, element);
  const { card, theme } = StyleSheet.create({ card: { width: 100 }, theme: { width: 100, '--gap': '4px' } });
  const Card = ({ style }) => h(View, { style });
  for (const [style, expected] of [
    [card, undefined],
    [[card, { '--gap': '8px' }], '--gap:8px;'],
    [[card, { '--gap': '9px' }], '--gap:9px;'],
    [[card, false], undefined],
    [theme, '--gap:4px;'],
    [[theme, { '--gap': 2, '--accent': 'red' }], '--gap:2;--accent:red;'],
    [{ '--gap': null, '--accent': undefined, width: 100 }, undefined],
  ]) {
    root.render(Card, { style });
    assert.equal(signal.getHandle(1).attrs.get('style'), expected);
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
