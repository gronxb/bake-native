import assert from 'node:assert/strict';
import React, { useEffect, useRef } from 'react';
import { test } from 'vitest';
import { checkElement } from '../../packages/core/src/markup-support.js';
import { encodeExtraInlineCss } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine, validateStyleProperty } from '../../packages/core/src/style.js';
import { host, clone } from '../../packages/react/src/checked-host.js';
import { validatePrimitiveProp } from '../../packages/react/src/primitives.contract.js';
import { createRenderer } from '@bake-native/react/signal';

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
      () => host('App.tsx:1', 'windows', 'div', { style }),
      `expected checked-host to allow supported dynamic style ${JSON.stringify(style)}`,
    );
  }

  // Adjacent unsupported values & keys MUST fail closed
  assert.throws(
    () => host('App.tsx:2', 'ios', 'div', { style: { pointerEvents: 'box-none' } }),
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
      () => host('App.tsx:3', 'windows', 'div', { style: { [key]: value } }),
      new RegExp(`inline style \`${key}`),
      `expected checked-host to reject dynamic inline style ${key}: ${value}`,
    );
  }
  assert.throws(() => host('App.tsx:4', 'ios', 'div', { style: 'color: red' }), /Pass an object for style/);

  // cloneElement path must allow verified dynamic styles and still fail closed on unsupported styles & reserved attrs
  const fakeEl = { type: 'div', props: {} };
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
    /`src` reaches <div>/,
  );
});

test('fail-closed: checked-host & markup-support reject unsupported tags, handlers, attributes, and ARIA values', () => {
  for (const target of NATIVE_TARGETS) {
    assert.deepEqual(
      checkElement(
        'canvas',
        [
          ['width', '320'],
          ['height', '180'],
        ],
        [],
        target,
      ),
      [],
    );
    for (const tag of ['iframe', 'marquee', 'embed', 'object']) {
      const issues = checkElement(tag, [], [], target);
      assert.ok(issues.length > 0, `expected <${tag}> to fail closed on ${target}`);
    }
    for (const handler of ['onMouseMove', 'onDragStart', 'onDrop', 'onDoubleClick']) {
      const issues = checkElement('div', [], [handler], target);
      assert.ok(issues.length > 0, `expected ${handler} to fail closed on ${target}`);
    }
    for (const [attr, val] of [
      ['contentEditable', 'true'],
      ['draggable', 'true'],
      ['role', 'marquee'],
      ['aria-bogus-state', 'true'],
    ] as const) {
      const issues = checkElement('div', [[attr, val]], [], target);
      assert.ok(issues.length > 0, `expected ${attr}=${val} to fail closed on ${target}`);
    }
  }

  // During bake (strict mode), spread attributes also throw immediately rather than dropping
  const prevBaking = (globalThis as any).__bakeBaking;
  (globalThis as any).__bakeBaking = true;
  try {
    assert.throws(() => host('App.tsx:8', 'ios', 'iframe', {}), /iframe/i);
    assert.throws(() => host('App.tsx:9', 'windows', 'div', { onDragStart: () => {} }), /onDragStart/);
    assert.throws(() => host('App.tsx:10', 'mac', 'div', { contentEditable: 'true' }), /contentEditable/i);
    assert.throws(() => host('App.tsx:11', 'android', 'div', { role: 'marquee' }), /marquee/i);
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
    const first = host('StrictHost.tsx:1', 'ios', 'div', { contentEditable: 'true', id: 'keep' });
    const second = host('StrictHost.tsx:1', 'ios', 'div', { contentEditable: 'true', id: 'keep' });
    assert.deepEqual(first, { id: 'keep' });
    assert.deepEqual(second, { id: 'keep' });
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].kind, 'warning');
    assert.match(warnings[0].code, /^attribute-/);
    assert.match(warnings[0].message, /StrictHost\.tsx:1:.*contentEditable/i);

    // Opt-in globalThis.__bakeStrictHost throws immediately with bakeHostErrors.
    (globalThis as any).__bakeStrictHost = true;
    assert.throws(
      () => host('StrictHost.tsx:2', 'mac', 'div', { contentEditable: 'true', id: 'keep' }),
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
      () => host('StrictHost.tsx:3', 'android', 'div', { role: 'marquee' }),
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
      () => host('StrictHost.tsx:4', 'windows', 'div', { draggable: 'true' }),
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
  assert.throws(
    () => validatePrimitiveProp('Switch', 'ios_backgroundColor', '#333'),
    /Unsupported Switch prop "ios_backgroundColor"/,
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
    ['backdropFilter', 'blur(8px)'],
    ['cursor', 'pointer'],
    ['userSelect', 'none'],
    ['gridTemplateColumns', '1fr 1fr'],
    ['boxShadow', '0 2px 4px black'],
  ] as const) {
    assert.throws(() => validateStyleProperty(key, val, 'View'), new RegExp(`Unsupported React Native style "${key}"`));
    assert.throws(
      () => StyleSheet.create({ bad: { [key]: val } }),
      new RegExp(`Unsupported React Native style "${key}"`),
    );
  }

  // Text-only styles applied to View must fail closed
  for (const [key, val] of [
    ['color', '#111111'],
    ['fontSize', 14],
    ['fontWeight', '700'],
    ['lineHeight', 20],
    ['textAlign', 'center'],
  ] as const) {
    assert.throws(() => hostStyle(viewKind, { [key]: val }), new RegExp(`Unsupported View style "${key}"`));
    // Same property succeeds on Text and TextInput
    assert.doesNotThrow(() => hostStyle(textKind, { [key]: val }));
    assert.doesNotThrow(() => hostStyle(textInputKind, { [key]: val }));
  }

  // Invalid values for supported keys
  assert.throws(() => hostStyle(viewKind, { width: '10px' }), /Unsupported value for style "width"/);
  assert.throws(() => hostStyle(viewKind, { opacity: 1.5 }), /Unsupported value for style "opacity"/);
  assert.throws(() => hostStyle(viewKind, { flex: -2 }), /Unsupported value for style "flex"/);
  assert.throws(
    () => hostStyle(viewKind, { shadowOffset: { x: 1, y: 2 } }),
    /Unsupported value for style "shadowOffset"/,
  );
  assert.throws(() => hostStyle(viewKind, { transform: 'skewX(15deg)' }), /Unsupported value for style "transform"/);
  assert.throws(() => hostStyle(textKind, { color: 'oklch(0.5 0.2 240)' }), /Unsupported value for style "color"/);
});

test('B1.2: ref.addEventListener registers click without JSX onClick and fails closed on unsupported events', () => {
  let nextId = 1;
  const nodes = new Map<number, any>();
  const makeNode = (tag: number) => {
    const id = nextId++;
    const n = { id, tag, key: 0, mask: 0, parent: null, children: [] as any[] };
    nodes.set(id, n);
    return n;
  };
  const root = makeNode(0);
  const bn: any = {
    root: () => root,
    create: (tag: number) => makeNode(tag),
    insert: (p: any, c: any) => {
      c.parent = p;
      p.children.push(c);
    },
    remove: (p: any, c: any) => {
      p.children = p.children.filter((x: any) => x !== c);
      c.parent = null;
    },
    destroy: () => {},
    key: (n: any) => n.id,
    handlers: (n: any, mask: number) => {
      n.mask = mask;
    },
    attr: () => {},
    style: () => {},
    text: () => {},
    className: () => {},
    clear: (n: any) => {
      n.children = [];
    },
    commit: () => {},
    takeHydrationTree: () => null,
  };
  const renderer = createRenderer(bn);
  const clicks: string[] = [];
  let divRef: any = null;

  function App() {
    const ref = useRef<any>(null);
    useEffect(() => {
      divRef = ref.current;
      const fn = (ev: any) => clicks.push(`${ev.type}:${ev.eventPhase}`);
      divRef.addEventListener('click', fn);
      return () => divRef.removeEventListener('click', fn);
    }, []);
    // Deliberately NO JSX onClick prop
    return React.createElement('div', { ref }, 'tap me');
  }

  renderer.createRoot().render(React.createElement(App));
  assert.ok(divRef, 'expected ref to be populated');
  const divNode = root.children[0];
  assert.ok((divNode.mask & 1) !== 0, 'expected HANDLER_PRESS bit set via ref.addEventListener("click")');

  renderer.dispatch(divNode.id, 'press', 0, '');
  assert.deepEqual(clicks, ['click:2']);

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

test('fail-closed: <fieldset> and <legend> are supported markup; a disabled fieldset and its neighbours still fail', () => {
  for (const target of NATIVE_TARGETS) {
    // shadcn's FieldSet and FieldLegend as the CLI writes them.
    assert.deepEqual(
      checkElement(
        'fieldset',
        [
          ['className', 'flex flex-col gap-4'],
          ['data-slot', 'field-set'],
        ],
        [],
        target,
      ),
      [],
    );
    assert.deepEqual(
      checkElement(
        'legend',
        [
          ['className', 'mb-1.5 font-medium'],
          ['data-slot', 'field-legend'],
          ['data-variant', 'legend'],
        ],
        [],
        target,
      ),
      [],
    );
    assert.deepEqual(
      checkElement(
        'fieldset',
        [
          ['aria-label', 'Profile'],
          ['role', 'radiogroup'],
        ],
        [],
        target,
      ),
      [],
    );

    // fieldset[disabled] does not disable its controls on native targets: it fails closed.
    const disabled = checkElement('fieldset', [['disabled', '']], [], target);
    assert.equal(disabled.length, 1, `expected <fieldset disabled> to fail closed on ${target}`);
    assert.match(disabled[0].message, /disabled/);
    // Calibration: the same attribute on a control is supported.
    assert.deepEqual(checkElement('button', [['disabled', '']], [], target), []);
    // The other form-association attributes of a fieldset fail too.
    for (const attr of ['form', 'name']) {
      assert.ok(
        checkElement('fieldset', [[attr, 'x']], [], target).length > 0,
        `expected <fieldset ${attr}> to fail on ${target}`,
      );
    }
    // The neighbouring unsupported markup still fails.
    for (const tag of ['output', 'datalist']) {
      assert.ok(checkElement(tag, [], [], target).length > 0, `expected <${tag}> to fail closed on ${target}`);
    }
  }
  assert.doesNotThrow(() => host('Field.tsx:1', 'ios', 'fieldset', { className: 'flex flex-col gap-4' }));
  assert.doesNotThrow(() => host('Field.tsx:2', 'android', 'legend', { 'data-variant': 'legend' }));
  const prevBaking = (globalThis as any).__bakeBaking;
  (globalThis as any).__bakeBaking = true;
  try {
    assert.throws(() => host('Field.tsx:3', 'mac', 'fieldset', { disabled: true }), /disabled/);
  } finally {
    (globalThis as any).__bakeBaking = prevBaking;
  }
});

test('fail-closed: shadcn Table markup is supported; column elements, rowSpan and scope still fail', () => {
  for (const target of NATIVE_TARGETS) {
    // shadcn's Table as the CLI writes it (table.tsx, radix-nova).
    const cases: [string, [string, string][]][] = [
      [
        'table',
        [
          ['className', 'w-full caption-bottom text-sm'],
          ['data-slot', 'table'],
        ],
      ],
      [
        'thead',
        [
          ['className', '[&_tr]:border-b'],
          ['data-slot', 'table-header'],
        ],
      ],
      [
        'tbody',
        [
          ['className', '[&_tr:last-child]:border-0'],
          ['data-slot', 'table-body'],
        ],
      ],
      [
        'tfoot',
        [
          ['className', 'border-t bg-muted/50 font-medium [&>tr]:last:border-b-0'],
          ['data-slot', 'table-footer'],
        ],
      ],
      [
        'tr',
        [
          ['className', 'border-b transition-colors hover:bg-muted/50'],
          ['data-slot', 'table-row'],
        ],
      ],
      [
        'th',
        [
          ['className', 'h-10 px-2 text-left align-middle font-medium whitespace-nowrap'],
          ['data-slot', 'table-head'],
        ],
      ],
      [
        'td',
        [
          ['className', 'p-2 align-middle whitespace-nowrap'],
          ['data-slot', 'table-cell'],
          ['colSpan', '3'],
        ],
      ],
      [
        'caption',
        [
          ['className', 'mt-4 text-sm text-muted-foreground'],
          ['data-slot', 'table-caption'],
        ],
      ],
    ];
    for (const [tag, props] of cases)
      assert.deepEqual(checkElement(tag, props, [], target), [], `<${tag}> on ${target}`);

    // What table layout does not implement fails closed, with its own reason.
    for (const tag of ['col', 'colgroup']) {
      const [issue] = checkElement(tag, [], [], target);
      assert.match(issue?.message ?? '', /column elements/, `expected <${tag}> to fail closed on ${target}`);
    }
    assert.match(checkElement('td', [['rowSpan', '2']], [], target)[0]?.message ?? '', /spanning rows/);
    assert.match(checkElement('th', [['scope', 'row']], [], target)[0]?.message ?? '', /scope/);
    // Calibration: colSpan belongs to cells only.
    assert.ok(
      checkElement('div', [['colSpan', '2']], [], target).length > 0,
      `expected <div colSpan> to fail on ${target}`,
    );
  }
  assert.doesNotThrow(() => host('Table.tsx:1', 'ios', 'table', { className: 'w-full caption-bottom text-sm' }));
  assert.doesNotThrow(() => host('Table.tsx:2', 'android', 'td', { colSpan: 3 }));
  const prevBaking = (globalThis as any).__bakeBaking;
  (globalThis as any).__bakeBaking = true;
  try {
    assert.throws(() => host('Table.tsx:3', 'mac', 'td', { rowSpan: 2 }), /rowSpan/);
  } finally {
    (globalThis as any).__bakeBaking = prevBaking;
  }
});

test('fail-closed: aria-roledescription is allowed; unknown aria-* attributes still fail', () => {
  for (const target of NATIVE_TARGETS) {
    assert.deepEqual(
      checkElement(
        'div',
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
        'div',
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
      checkElement('div', [['aria-owns', 'x']], [], target).length > 0,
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

test('fail-closed: s, strike, and del inline line-through tags are accepted on all native targets', () => {
  for (const target of NATIVE_TARGETS) {
    for (const tag of ['s', 'strike', 'del']) {
      assert.deepEqual(checkElement(tag, [], [], target), [], `expected <${tag}> to be supported on ${target}`);
      assert.doesNotThrow(
        () => host('App.tsx:10', target, tag, { className: 'price' }),
        `expected checked-host to allow <${tag}> on ${target}`,
      );
    }
  }
});
