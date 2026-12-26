import assert from 'node:assert/strict';
import React, { useEffect, useRef } from 'react';
import { test } from 'vitest';
import { checkElement } from '../../packages/core/src/markup-support.js';
import { encodeExtraInlineCss, HANDLER_KEY, HANDLER_PRESS } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine, validateStyleProperty } from '../../packages/core/src/style.js';
import { host, clone } from '../../packages/react/src/checked-host.js';
import { validatePrimitiveProp } from '../../packages/react/src/primitives.contract.js';
import { createMockHost } from '../../packages/core/src/signal/mock-host.js';
import { nativeHost } from '../../packages/react/test/native-host.ts';

const NATIVE_TARGETS = ['ios', 'android', 'mac', 'windows'] as const;

test('fail-closed: checked-host validates dynamic inline styles via spread and cloneElement', () => {
  // Supported values in the strict bake-core allowlist pass
  for (const style of [
    { pointerEvents: 'none' },
    { pointerEvents: 'auto' },
    { backgroundColor: '#ff0000' },
    { transform: 'translateX(-20%)' },
    { transform: 'scale(1.1) rotate(15deg)' },
    { width: '100px', height: '50%', aspectRatio: 16 / 9 },
    { left: '25%', top: 12, opacity: 0.5, zIndex: 20 },
    { lineHeight: 1.5 },
    { lineHeight: '1.5' },
    { lineHeight: 0 },
    { lineHeight: 'normal' },
    { lineHeight: '24px' },
    { lineHeight: '150%' },
    { lineHeight: '1.5em' },
    { lineHeight: '1.5rem' },
    { verticalAlign: 'baseline' },
    { verticalAlign: 'sub' },
    { verticalAlign: 'super' },
    { verticalAlign: 'text-top' },
    { verticalAlign: 'text-bottom' },
    { verticalAlign: 'middle' },
    { verticalAlign: 'top' },
    { verticalAlign: 'bottom' },
    { verticalAlign: '-2px' },
    { verticalAlign: '50%' },
    { verticalAlign: 4 },
    { verticalAlign: 0 },
    { paddingInline: 16, marginBlock: 8, insetInlineStart: 12 },
    { paddingInline: '8px 24px', marginBlock: '4px 12px', marginInline: '0 auto' },
    { insetInline: 'auto 16px', insetBlock: '4px 8px', inset: '4px 8px' },
    { inlineSize: 200, blockSize: 'fit-content', minInlineSize: 'min-content', maxInlineSize: 'none' },
    { borderInlineStart: '2px solid #2563eb', borderStartStartRadius: 10, borderEndEndRadius: 4 },
    { borderInlineWidth: '1px 2px', borderInlineStyle: 'solid none', borderInlineColor: '#111 rgb(37, 99, 235)' },
    { direction: 'rtl', scrollMarginInline: '8px 16px', scrollPaddingBlockStart: 'auto' },
    {
      '--radix-accordion-content-height': '48px',
      '--gap': 8,
      '--hsl': '222.2 84% 4.9%',
      '--font': "'Geist', sans-serif",
      '--mix': 'color-mix(in oklab, currentcolor 50%, transparent)',
      '--safe': 'env(safe-area-inset-top)',
      '--ref': 'var(--popover)',
    },
  ]) {
    assert.doesNotThrow(
      () => host('App.tsx:1', 'windows', 'bake-container', { style }),
      `expected checked-host to allow supported dynamic style ${JSON.stringify(style)}`,
    );
  }

  // Adjacent unsupported values & keys MUST fail closed
  assert.throws(
    () => host('App.tsx:2', 'ios', 'bake-container', { style: { pointerEvents: 'box-none' } }),
    /inline style `pointerEvents: box-none`/,
  );
  for (const [key, value] of [
    ['cursor', 'grab'],
    ['backdropFilter', 'blur(8px)'],
    ['filter', 'brightness(0.9)'],
    ['userSelect', 'none'],
    ['transform', 'skewX(15deg)'],
    ['opacity', 1.5],
    ['aspectRatio', -1],
    ['width', '-10px'],
    ['lineHeight', -1],
    ['lineHeight', '-1.5'],
    ['lineHeight', '-10px'],
    ['lineHeight', 'auto'],
    ['lineHeight', '12pt'],
    ['lineHeight', '1e999'],
    ['lineHeight', Number.POSITIVE_INFINITY],
    ['lineHeight', Number.NaN],
    ['verticalAlign', 'auto'],
    ['verticalAlign', 'center'],
    ['verticalAlign', '10ch'],
    ['verticalAlign', '12pt'],
    ['verticalAlign', Number.NaN],
    ['verticalAlign', Number.POSITIVE_INFINITY],
    ['verticalAlign', true],
    ['verticalAlign', { a: 1 }],
    ['paddingInline', -8],
    ['paddingInline', '-8px 16px'],
    ['paddingInline', '8px 12px 16px'],
    ['paddingInline', '10ch'],
    ['paddingInline', 'auto'],
    ['paddingInlineStart', -4],
    ['marginInline', '4px 8px 12px'],
    ['insetInline', '10ch'],
    ['borderInlineStart', '2px dashed red'],
    ['borderInlineStart', '2px thin'],
    ['borderInlineStart', 'thin thick'],
    ['borderInlineStart', '10% solid red'],
    ['borderInlineStartWidth', '10%'],
    ['borderInlineWidth', '1px 10%'],
    ['borderInlineColor', 'thin'],
    ['borderInlineStartColor', 'medium'],
    ['borderBlockEndColor', 'thick'],
    ['borderInlineStyle', 'dotted'],
    ['borderStartStartRadius', '8px 16px'],
    ['scrollMarginInline', '10%'],
    ['scrollMarginInlineStart', '5%'],
    ['scrollMarginBlock', '4px 10%'],
    ['scrollMarginBlockEnd', '2%'],
    ['inlineSize', 'stretch'],
    ['direction', 'auto'],
    ['--radix-bg', 'url(https://example.com/a.png)'],
    ['--bg', 'color-mix(in bogus, red, blue)'],
    ['--bg', 'color(display-p3 1 0 0)'],
    ['--x', '12px; color: red'],
    ['--x', '{bad}'],
    ['--x', 'calc(10px + 2px'],
    ['--x', '"unterminated'],
    ['--x', 'env(keyboard-inset-height)'],
    ['--x', 'unknown-fn(1)'],
    ['--x', 'var()'],
    ['--x', '10ch'],
    ['--x', '   '],
    ['--x', true],
    ['--x', NaN],
    ['--x', { a: 1 }],
  ] as const) {
    assert.throws(
      () => host('App.tsx:3', 'windows', 'bake-container', { style: { [key]: value } }),
      new RegExp(`inline style \`${key}`),
      `expected checked-host to reject dynamic inline style ${key}: ${value}`,
    );
  }
  assert.throws(() => host('App.tsx:4', 'ios', 'bake-container', { style: 'color: red' }), /Pass an object for style/);

  // cloneElement path must allow verified dynamic styles and still fail closed on unsupported styles & reserved attrs
  const fakeEl = { type: 'bake-container', props: {} };
  assert.doesNotThrow(() => clone('App.tsx:5', 'mac', () => null, fakeEl, { style: { opacity: 0.5 } }));
  assert.throws(
    () => clone('App.tsx:5', 'mac', () => null, fakeEl, { style: { backdropFilter: 'blur(4px)' } }),
    /inline style `backdropFilter: blur\(4px\)`/,
  );
  assert.throws(
    () => clone('App.tsx:6', 'android', () => null, fakeEl, { 'data-bake-custom': '1' }),
    /reserved native view attribute/,
  );
  assert.throws(
    () => clone('App.tsx:7', 'ios', () => null, fakeEl, { src: 'https://example.com/a.png' }),
    /`src` reaches <bake-container>/,
  );
});

test('fail-closed: checked-host & markup-support reject unsupported tags, handlers, attributes, and ARIA values', () => {
  for (const target of NATIVE_TARGETS) {
    assert.deepEqual(
      checkElement(
        'bake-custom',
        [
          ['width', '320'],
          ['height', '180'],
        ],
        [],
        target,
      ),
      [],
    );
    for (const tag of ['div', 'canvas', 'iframe', 'marquee', 'embed', 'object']) {
      const issues = checkElement(tag, [], [], target);
      assert.ok(issues.length > 0, `expected <${tag}> to fail closed on ${target}`);
    }
    for (const handler of ['onMouseMove', 'onDragStart', 'onDrop', 'onDoubleClick']) {
      const issues = checkElement('bake-container', [], [handler], target);
      assert.ok(issues.length > 0, `expected ${handler} to fail closed on ${target}`);
    }
    for (const [attr, val] of [
      ['contentEditable', 'true'],
      ['draggable', 'true'],
      ['role', 'marquee'],
      ['aria-bogus-state', 'true'],
    ] as const) {
      const issues = checkElement('bake-container', [[attr, val]], [], target);
      assert.ok(issues.length > 0, `expected ${attr}=${val} to fail closed on ${target}`);
    }
  }

  // During bake (strict mode), spread attributes also throw immediately rather than dropping
  const prevBaking = (globalThis as any).__bakeBaking;
  (globalThis as any).__bakeBaking = true;
  try {
    assert.throws(() => host('App.tsx:8', 'ios', 'iframe', {}), /iframe/i);
    assert.throws(() => host('App.tsx:9', 'windows', 'bake-container', { onDragStart: () => {} }), /onDragStart/);
    assert.throws(() => host('App.tsx:10', 'mac', 'bake-container', { contentEditable: 'true' }), /contentEditable/i);
    assert.throws(() => host('App.tsx:11', 'android', 'bake-container', { role: 'marquee' }), /marquee/i);
  } finally {
    (globalThis as any).__bakeBaking = prevBaking;
  }
});

test('fail-closed: checked-host defaults to drop+warn on spread attributes and throws in opt-in strict host mode', () => {
  const prevStrict = (globalThis as any).__bakeStrictHost;
  const prevBaking = (globalThis as any).__bakeBaking;
  const prevPreview = (globalThis as any).__bakeBakePreview;
  const prevWarning = (globalThis as any).__bakeReportWarning;
  const prevEnv = process.env.BAKE_STRICT_HOST;
  const warnings: any[] = [];
  (globalThis as any).__bakeStrictHost = false;
  (globalThis as any).__bakeBaking = false;
  (globalThis as any).__bakeBakePreview = false;
  delete process.env.BAKE_STRICT_HOST;
  (globalThis as any).__bakeReportWarning = (report: any) => warnings.push(report);
  try {
    // Default non-baking runtime: unsupported spread attribute-* props are dropped and reported once.
    const first = host('StrictHost.tsx:1', 'ios', 'bake-container', { contentEditable: 'true', id: 'keep' });
    const second = host('StrictHost.tsx:1', 'ios', 'bake-container', { contentEditable: 'true', id: 'keep' });
    assert.deepEqual(first, { id: 'keep' });
    assert.deepEqual(second, { id: 'keep' });
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].kind, 'warning');
    assert.match(warnings[0].code, /^attribute-/);
    assert.match(warnings[0].message, /StrictHost\.tsx:1:.*contentEditable/i);

    // Opt-in globalThis.__bakeStrictHost throws immediately with bakeHostErrors.
    (globalThis as any).__bakeStrictHost = true;
    assert.throws(
      () => host('StrictHost.tsx:2', 'mac', 'bake-container', { contentEditable: 'true', id: 'keep' }),
      (err: any) => {
        assert.ok(err instanceof TypeError);
        assert.ok(Array.isArray(err.bakeHostErrors));
        assert.equal(err.bakeHostErrors.length, 1);
        assert.equal(err.bakeHostErrors[0].at, 'StrictHost.tsx:2');
        assert.match(err.bakeHostErrors[0].id, /^attribute-/);
        assert.match(err.bakeHostErrors[0].message, /contentEditable/i);
        return true;
      },
    );
    assert.throws(
      () => host('StrictHost.tsx:3', 'android', 'bake-container', { role: 'marquee' }),
      (err: any) =>
        err instanceof TypeError &&
        Array.isArray(err.bakeHostErrors) &&
        err.bakeHostErrors[0]?.at === 'StrictHost.tsx:3' &&
        /^attribute-/.test(err.bakeHostErrors[0]?.id ?? ''),
    );

    // Opt-in process.env.BAKE_STRICT_HOST === '1' also enforces zero silent attribute drops.
    (globalThis as any).__bakeStrictHost = false;
    process.env.BAKE_STRICT_HOST = '1';
    assert.throws(
      () => host('StrictHost.tsx:4', 'windows', 'bake-container', { draggable: 'true' }),
      (err: any) =>
        err instanceof TypeError &&
        Array.isArray(err.bakeHostErrors) &&
        err.bakeHostErrors[0]?.at === 'StrictHost.tsx:4' &&
        /^attribute-/.test(err.bakeHostErrors[0]?.id ?? '') &&
        /draggable/i.test(err.bakeHostErrors[0]?.message ?? ''),
    );
  } finally {
    (globalThis as any).__bakeStrictHost = prevStrict;
    (globalThis as any).__bakeBaking = prevBaking;
    (globalThis as any).__bakeBakePreview = prevPreview;
    (globalThis as any).__bakeReportWarning = prevWarning;
    if (prevEnv === undefined) delete process.env.BAKE_STRICT_HOST;
    else process.env.BAKE_STRICT_HOST = prevEnv;
  }
});

test('fail-closed: RN primitive contract rejects unsupported props, roles, states, and invalid values', () => {
  // Unsupported props (including view flattening prop!)
  assert.throws(() => validatePrimitiveProp('View', 'collapsable', true), /Unsupported View prop "collapsable"/);
  assert.throws(() => validatePrimitiveProp('View', 'onPress', () => {}), /Unsupported View prop "onPress"/);
  assert.throws(() => validatePrimitiveProp('Text', 'onLayout', () => {}), /Unsupported Text prop "onLayout"/);
  assert.throws(() => validatePrimitiveProp('Text', 'selectable', true), /Unsupported Text prop "selectable"/);
  assert.throws(() => validatePrimitiveProp('Image', 'blurRadius', 4), /Unsupported Image prop "blurRadius"/);
  assert.throws(
    () => validatePrimitiveProp('Pressable', 'hitSlop', { top: 8 }),
    /Unsupported Pressable prop "hitSlop"/,
  );

  // Invalid accessibilityRole / accessibilityState
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityRole', 'menubar'),
    /Unsupported accessibilityRole "menubar"/,
  );
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityState', { invalid: true }),
    /Unsupported accessibilityState\.invalid/,
  );
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityState', { invalid: undefined }),
    /Unsupported accessibilityState\.invalid/,
  );
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityState', { disabled: 'yes' }),
    /Unsupported accessibilityState\.disabled/,
  );
  assert.doesNotThrow(() =>
    validatePrimitiveProp('Pressable', 'accessibilityState', { busy: undefined, disabled: true }),
  );
  assert.throws(
    () => validatePrimitiveProp('Text', 'numberOfLines', -1),
    /numberOfLines must be a non-negative integer/,
  );
  assert.throws(
    () => validatePrimitiveProp('Text', 'numberOfLines', 1.5),
    /numberOfLines must be a non-negative integer/,
  );

  // C1.1 strict component contracts: unsupported RN props on ScrollView/TextInput/Modal/Switch fail closed
  assert.throws(() => validatePrimitiveProp('ScrollView', 'bounces', false), /Unsupported ScrollView prop "bounces"/);
  assert.doesNotThrow(() => validatePrimitiveProp('TextInput', 'autoCapitalize', 'words'));
  assert.doesNotThrow(() => validatePrimitiveProp('TextInput', 'autoCorrect', false));
  assert.throws(
    () => validatePrimitiveProp('TextInput', 'spellCheck', false),
    /Unsupported TextInput prop "spellCheck"/,
  );
  assert.throws(
    () => validatePrimitiveProp('Modal', 'presentationStyle', 'pageSheet'),
    /Unsupported Modal prop "presentationStyle"/,
  );
  for (const color of ['trackColor', 'thumbColor', 'ios_backgroundColor'])
    assert.throws(
      () => validatePrimitiveProp('Switch', color, '#333'),
      new RegExp(`${color}.*each platform draws the switch in its own colors.*remove ${color}`),
    );

  // C1.2 RN & ARIA accessibility props: positive & negative validation
  assert.doesNotThrow(() => validatePrimitiveProp('View', 'accessible', true));
  assert.doesNotThrow(() => validatePrimitiveProp('View', 'accessibilityLiveRegion', 'polite'));
  assert.doesNotThrow(() => validatePrimitiveProp('View', 'importantForAccessibility', 'no-hide-descendants'));
  assert.doesNotThrow(() =>
    validatePrimitiveProp('View', 'accessibilityValue', { min: 0, max: 100, now: 42, text: '42%' }),
  );
  assert.doesNotThrow(() => validatePrimitiveProp('View', 'aria-haspopup', 'dialog'));
  assert.doesNotThrow(() => validatePrimitiveProp('View', 'role', 'dialog'));
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityLiveRegion', 'loud'),
    /Unsupported accessibilityLiveRegion/,
  );
  assert.throws(
    () => validatePrimitiveProp('View', 'importantForAccessibility', 'always'),
    /Unsupported importantForAccessibility/,
  );
  assert.throws(() => validatePrimitiveProp('View', 'accessibilityValue', { now: '42' }), /accessibilityValue\.now/);
  assert.throws(
    () => validatePrimitiveProp('View', 'accessibilityValue', { bogus: 1 }),
    /Unsupported accessibilityValue\.bogus/,
  );
  assert.throws(() => validatePrimitiveProp('View', 'aria-haspopup', 'popup'), /Unsupported aria-haspopup/);
});

test('fail-closed: RN StyleSheet and checked style engine reject unsupported style keys and values', () => {
  const { StyleSheet, hostStyle, styleKind } = createStyleEngine(true);
  const viewKind = styleKind('View');
  const textKind = styleKind('Text');
  const textInputKind = styleKind('TextInput');

  // Unsupported CSS/RN keys
  for (const [key, val] of [
    ['backfaceVisibility', 'hidden'],
    ['writingDirection', 'rtl'],
    ['containerType', 'inline-size'],
    ['textDecorationColor', 'red'],
    ['userSelect', 'none'],
    ['maskImage', 'none'],
    ['borderCurve', 'continuous'],
    ['resizeMode', 'cover'],
    ['constructor', 'x'],
  ] as const) {
    assert.throws(() => validateStyleProperty(key, val, 'View'), new RegExp(`Unsupported React Native style "${key}"`));
    assert.throws(
      () => StyleSheet.create({ bad: { [key]: val } }),
      new RegExp(`Unsupported React Native style "${key}"`),
    );
  }

  // Every property of the CSS engine is one, and the text inside a View inherits what is set there.
  for (const [key, val] of [
    ['backdropFilter', 'blur(8px)'],
    ['cursor', 'pointer'],
    ['gridTemplateColumns', '1fr 1fr'],
    ['boxShadow', '0 2px 4px black'],
    ['color', '#111111'],
    ['fontWeight', '700'],
  ] as const) {
    for (const kind of [viewKind, textKind, textInputKind])
      assert.deepEqual(hostStyle(kind, { [key]: val }), { [key]: val });
  }

  // Invalid values for supported keys: the tables of the encoder refuse these without a host.
  assert.throws(() => hostStyle(viewKind, { width: Number.NaN }), /inline style `width: NaN`/);
  assert.throws(() => hostStyle(viewKind, { shadowOffset: { x: 1, y: 2 } }), /inline style `shadowOffset: /);
  assert.throws(
    () => hostStyle(viewKind, { transform: [{ translateX: 4 }] }),
    /Unsupported value for style "transform"/,
  );
  assert.throws(() => hostStyle(textKind, { color: 12 }), /Unsupported value for style "color"/);
  // CSS values pass, and the CSS engine of the host decides the rest (style.oracle.test.ts asks the real one).
  assert.equal(hostStyle(viewKind, { width: '10px' })?.width, '10px');
  assert.equal(hostStyle(textKind, { color: 'oklch(0.5 0.2 240)' })?.color, 'oklch(0.5 0.2 240)');
  const globals = globalThis as { __bn?: unknown };
  const asked: string[] = [];
  globals.__bn = {
    lintInlineStyle(css: string) {
      asked.push(css);
      return `\`${css}\` is not supported`;
    },
  };
  try {
    assert.throws(
      () => hostStyle(viewKind, { width: '10foo' }),
      /inline style `width: "10foo"`: `width: 10foo` is not/,
    );
    assert.throws(() => hostStyle(viewKind, { flex: -2 }), /inline style `flex: -2`/);
    assert.throws(() => hostStyle(viewKind, { transform: 'skewX(15deg)' }), /inline style `transform: "skewX/);
    assert.throws(() => hostStyle(viewKind, { zIndex: 1.5 }), /inline style `zIndex: 1.5`/);
    assert.doesNotThrow(() => hostStyle(viewKind, { width: 10, flex: -1 }));
    assert.deepEqual(asked, ['width: 10foo', 'flex: -2', 'transform: skewX(15deg)', 'z-index: 1.5']);
  } finally {
    delete globals.__bn;
  }
});

test('B1.2: ref.addEventListener registers click without JSX onClick and fails closed on unsupported events', () => {
  const bn = createMockHost();
  const renderer = nativeHost(bn);
  const clicks: string[] = [];
  let divRef: any = null;
  const click = (ev: any) => clicks.push(`${ev.type}:${ev.eventPhase}`);

  function App() {
    const ref = useRef<any>(null);
    useEffect(() => {
      divRef = ref.current;
      divRef.addEventListener('click', click);
      return () => divRef.removeEventListener('click', click);
    }, []);
    // Deliberately NO JSX onClick prop
    return React.createElement('bake-container', { ref }, 'tap me');
  }

  renderer.render(React.createElement(App));
  assert.ok(divRef, 'expected ref to be populated');
  const divNode = bn.root().children[0];
  assert.ok((divNode.handlers & 1) !== 0, 'expected HANDLER_PRESS bit set via ref.addEventListener("click")');

  renderer.dispatch(bn.key(divNode), 'press', 0, '');
  assert.deepEqual(clicks, ['click:2']);

  const key = () => {};
  divRef.addEventListener('keydown', key, true);
  assert.equal(divNode.handlers, HANDLER_PRESS | HANDLER_KEY);
  divRef.removeEventListener('click', click);
  assert.equal(divNode.handlers, HANDLER_KEY);
  divRef.removeEventListener('keydown', key, true);
  assert.equal(divNode.handlers, 0);

  // Unsupported event MUST fail closed with E_UNSUPPORTED
  assert.throws(
    () => divRef.addEventListener('mousemove', () => {}),
    (err: any) => err?.code === 'E_UNSUPPORTED' && /mousemove/.test(String(err.message)),
  );
  assert.throws(
    () => divRef.addEventListener('dragstart', () => {}),
    (err: any) => err?.code === 'E_UNSUPPORTED' && /dragstart/.test(String(err.message)),
  );
});

test('fail-closed: HTML document tags (fieldset, legend, table, s, strike, del) fail closed on native targets', () => {
  const htmlTags = [
    'fieldset',
    'legend',
    'output',
    'datalist',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'col',
    'colgroup',
    's',
    'strike',
    'del',
  ];
  for (const target of NATIVE_TARGETS) {
    for (const tag of htmlTags) {
      const issues = checkElement(tag, [], [], target);
      assert.ok(issues.length > 0, `expected <${tag}> to fail closed on ${target}`);
      assert.equal(issues[0].id, `element-${tag}`);
    }
    // Calibration: v4 primitives remain supported.
    assert.deepEqual(
      checkElement(
        'bake-container',
        [
          ['role', 'radiogroup'],
          ['aria-label', 'Profile'],
        ],
        [],
        target,
      ),
      [],
    );
    assert.deepEqual(checkElement('bake-text', [['className', 'price']], [], target), []);
  }
  assert.throws(() => host('Field.tsx:1', 'ios', 'fieldset', { className: 'flex flex-col gap-4' }), /fieldset/);
  assert.throws(() => host('Table.tsx:1', 'ios', 'table', { className: 'w-full' }), /table/);
  assert.throws(() => host('Price.tsx:1', 'android', 'del', { className: 'price' }), /del/);
});

test('fail-closed: aria-roledescription is allowed; unknown aria-* attributes still fail', () => {
  for (const target of NATIVE_TARGETS) {
    assert.deepEqual(
      checkElement(
        'bake-container',
        [
          ['role', 'region'],
          ['aria-roledescription', 'carousel'],
        ],
        [],
        target,
      ),
      [],
    );
    assert.deepEqual(
      checkElement(
        'bake-container',
        [
          ['role', 'group'],
          ['aria-roledescription', 'slide'],
        ],
        [],
        target,
      ),
      [],
    );
    assert.ok(
      checkElement('bake-container', [['aria-owns', 'x']], [], target).length > 0,
      `expected aria-owns to fail on ${target}`,
    );
  }
});

test('fail-closed: encodeExtraInlineCss warns (and throws in strict mode) on unreadable inline CSS custom properties', () => {
  const prevStrict = (globalThis as any).__bakeStrictHost;
  const prevWarning = (globalThis as any).__bakeReportWarning;
  const prevEnv = process.env.BAKE_STRICT_HOST;
  const warnings: any[] = [];
  (globalThis as any).__bakeStrictHost = false;
  delete process.env.BAKE_STRICT_HOST;
  (globalThis as any).__bakeReportWarning = (report: any) => warnings.push(report);
  try {
    // Valid custom properties pass silently and encode cleanly.
    assert.equal(
      encodeExtraInlineCss({ '--gap': 8, '--bg': '#111', '--hsl': '222.2 84% 4.9%' }),
      '--gap:8;--bg:#111;--hsl:222.2 84% 4.9%;',
    );
    assert.equal(warnings.length, 0);

    // Unreadable values emit a warning and are not injected raw to corrupt sibling declarations.
    const out = encodeExtraInlineCss({
      '--bad-semi': '12px; color: red',
      '--bad-brace': '{bad}',
      '--bad-fn': 'color(rec2020 1 0 0)',
      '--ok': '16px',
    });
    assert.equal(out, '--ok:16px;');
    assert.equal(warnings.length, 3);
    assert.ok(warnings.every((w) => w.kind === 'warning' && w.code === 'css-value'));

    // In strict host mode, unreadable runtime custom properties throw immediately.
    (globalThis as any).__bakeStrictHost = true;
    assert.throws(
      () => encodeExtraInlineCss({ '--bad-strict': 'color-mix(in bogus, red, blue)' }),
      /--bad-strict.*color-mix/,
    );
  } finally {
    (globalThis as any).__bakeStrictHost = prevStrict;
    (globalThis as any).__bakeReportWarning = prevWarning;
    if (prevEnv === undefined) delete process.env.BAKE_STRICT_HOST;
    else process.env.BAKE_STRICT_HOST = prevEnv;
  }
});

test('SVG rejects unsupported attributes and handlers with the native rule ID', () => {
  for (const [tag, name, rule] of [
    ['text', 'numberOfLines', 'element-text'],
    ['path', 'bogus', 'attribute-unknown'],
    ['path', 'onMouseEnter', 'event-onMouse'],
    ['svg', 'bogus', 'attribute-unknown'],
    ['svg', 'onMadeUp', 'event-unknown'],
  ]) {
    const handler = name.startsWith('on');
    const issues = checkElement(tag, handler ? [] : [[name, '2']], handler ? [name] : [], 'ios');
    assert.deepEqual(
      issues.map((issue) => issue.id),
      [rule],
      name,
    );
  }
  assert.deepEqual(checkElement('path', [], ['onWheel', 'onPointerDown'], 'mac'), []);
  assert.deepEqual(
    checkElement('path', [], ['onWheel', 'onPointerDown'], 'ios').map((issue) => issue.id),
    ['event-target'],
  );
});
