import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { Alert } from './platform.js';
import { inSourceOrder } from './style-order.js';
import { createStyleEngine } from './style.js';

test('web hostStyle applies shadowOpacity to shadowColor in boxShadow, matching native', () => {
  const { hostStyle, styleKind } = createStyleEngine(true);
  const viewKind = styleKind('View');
  const s = hostStyle(viewKind, {
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 6,
    shadowOpacity: 0.16,
    elevation: 4,
  });
  assert.equal(s.boxShadow, '0px 3px 6px rgba(15, 23, 42, 0.16)');

  const zero = hostStyle(viewKind, {
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 6,
    shadowOpacity: 0,
  });
  assert.equal(zero.boxShadow, undefined);
});

test('borderStyle takes every line style a stylesheet takes on native', () => {
  const css = readFileSync(new URL('../../../native/rust/crates/bake-css/src/support.rs', import.meta.url), 'utf8');
  const list = /P::BorderTopStyle[^{]*?if !matches!\(t\.as_str\(\), ([^)]*)\)/.exec(css);
  assert.ok(list);
  const stylesheet = [...list[1]!.matchAll(/"(\w+)"/g)].map((match) => match[1]!);
  assert.ok(stylesheet.includes('none') && stylesheet.includes('solid'));
  const { hostStyle, styleKind } = createStyleEngine(true);
  for (const borderStyle of stylesheet)
    assert.equal(hostStyle(styleKind('View'), { borderStyle }).borderStyle, borderStyle);
  assert.throws(() => hostStyle(styleKind('View'), { borderStyle: 'groove' }), /borderStyle/);
});

test('hostStyle accepts pointerEvents: auto | none and rejects unknown values', () => {
  const { hostStyle, styleKind } = createStyleEngine(true);
  const viewKind = styleKind('View');

  assert.equal(hostStyle(viewKind, { pointerEvents: 'none' }).pointerEvents, 'none');
  assert.equal(hostStyle(viewKind, { pointerEvents: 'auto' }).pointerEvents, 'auto');
  // The CSS engine of the host decides a keyword, as in a development bundle on a device.
  const globals = globalThis as { __bn?: unknown };
  globals.__bn = { lintInlineStyle: (css: string) => (css.includes('bogus') ? 'not supported' : null) };
  try {
    assert.throws(() => hostStyle(viewKind, { pointerEvents: 'bogus' }), /pointerEvents/);
  } finally {
    delete globals.__bn;
  }
});

test('Alert.alert invokes confirm/cancel button callbacks for multi-button dialogs', async () => {
  const prevModules = (globalThis as Record<string, unknown>).__bnModules;
  let confirmResult = true;
  (globalThis as Record<string, unknown>).__bnModules = {
    BakeDialogs: {
      confirm: async () => confirmResult,
      alert: async () => {},
    },
  };
  try {
    const calls: string[] = [];
    Alert.alert('Discard?', 'Unsaved edits will be lost.', [
      { text: 'Keep Editing', style: 'cancel', onPress: () => calls.push('cancel') },
      { text: 'Discard', style: 'destructive', onPress: () => calls.push('discard') },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ['discard']);

    confirmResult = false;
    Alert.alert('Discard?', 'Unsaved edits will be lost.', [
      { text: 'Keep Editing', style: 'cancel', onPress: () => calls.push('cancel') },
      { text: 'Discard', style: 'destructive', onPress: () => calls.push('discard') },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ['discard', 'cancel']);
  } finally {
    if (prevModules === undefined) delete (globalThis as Record<string, unknown>).__bnModules;
    else (globalThis as Record<string, unknown>).__bnModules = prevModules;
  }
});

test('hostStyle flex shorthand overrides earlier flexGrow/flexShrink defaults and accepts font stacks', () => {
  const { hostStyle, styleKind } = createStyleEngine(false);
  const scrollKind = styleKind('ScrollView');
  const s = hostStyle(scrollKind, [{ flexGrow: 1, flexShrink: 1 }, { flex: 0 }]);
  // On the web a number for flex stays one declaration, so an update with an invalid text leaves it there.
  assert.equal(s.flex, '0 0 auto');
  assert.equal(s.flexGrow, undefined);

  const grown = hostStyle(scrollKind, [{ flexGrow: 1, flexShrink: 1 }, { flex: 2 }]);
  assert.equal(grown.flex, '2 1 0px');
  assert.equal(grown.flexShrink, undefined);

  const textKind = styleKind('Text');
  const font = hostStyle(textKind, { fontFamily: "'JetBrains Mono', ui-monospace, monospace" });
  assert.equal(font.fontFamily, "'JetBrains Mono', ui-monospace, monospace");
});

test('a var() in a margin or padding stays whole, and the order of the style decides about an edge or axis next to it', () => {
  for (const checked of [true, false]) {
    const { hostStyle, styleKind } = createStyleEngine(checked);
    const kind = styleKind('View', { paddingTop: 1, display: 'flex' });
    // The default stays in front of the text: it holds where the browser refuses the text.
    const both = '/*paddingTop:1px;padding:var(--pad)*/';
    assert.deepEqual(Object.entries(hostStyle(kind, { padding: 'var(--pad)' })!), [
      ['paddingTop', '1px' + both],
      ['display', 'flex'],
      ['padding', 'var(--pad)' + both],
    ]);
    assert.deepEqual(hostStyle(styleKind('View'), { margin: '1px VAR(--m, 2px 3px)' }), {
      margin: '1px VAR(--m, 2px 3px)',
    });
    // A var() of one edge is one value.
    assert.deepEqual(hostStyle(styleKind('View'), { paddingVertical: 2, paddingTop: 'var(--pad)' }), {
      paddingTop: 'var(--pad)',
      paddingBottom: 2,
    });
  }
  const { hostStyle, styleKind } = createStyleEngine(true);
  // On the web both values carry a comment with both, so a change of one writes both.
  const read = (style: unknown) =>
    Object.entries(hostStyle(styleKind('View'), style)!).map(([name, value]) => [
      name,
      String(value).replace(/\/\*.*\*\/$/, ''),
    ]);
  assert.deepEqual(read([{ padding: 'var(--pad)' }, { paddingTop: 4 }]), [
    ['padding', 'var(--pad)'],
    ['paddingTop', '4px'],
  ]);
  assert.deepEqual(read([{ paddingTop: 4 }, { padding: 'var(--pad)' }]), [
    ['paddingTop', '4px'],
    ['padding', 'var(--pad)'],
  ]);
  assert.deepEqual(read({ margin: 'var(--m)', marginHorizontal: 0 }), [
    ['margin', 'var(--m)'],
    ['marginRight', '0px'],
    ['marginLeft', '0px'],
  ]);
  assert.deepEqual(read({ flex: 'var(--flex)', flexShrink: 3 }), [
    ['flex', 'var(--flex)'],
    ['flexShrink', '3'],
  ]);
  assert.deepEqual(
    Object.entries(hostStyle(styleKind('View', { flexGrow: 1 }), { flex: 'var(--flex)' })!).map(([name]) => name),
    ['flexGrow', 'flex'],
  );
});

test('a style gets a comment only when a shorthand stands next to a longhand of it', () => {
  const { hostStyle, styleKind } = createStyleEngine(false);
  const kind = styleKind('View');
  for (const style of [
    { padding: 8 },
    { padding: '4px 8px' },
    { flex: 1 },
    { paddingVertical: 1, paddingTop: 0 },
    { padding: 'var(--pad)', marginTop: 2 },
  ])
    assert.doesNotMatch(JSON.stringify(hostStyle(kind, style)), /\/\*/, JSON.stringify(style));
  for (const style of [
    { padding: 8, paddingLeft: 2 },
    { flex: 1, flexGrow: 2 },
    { borderRadius: 4, borderTopLeftRadius: 0 },
    { padding: 'var(--pad)', paddingTop: 4 },
    { padding: '4px 8px', paddingLeft: 2 },
    { flex: '1 1 0%', flexGrow: 2 },
    { padding: 'calc(1px + 2px)', paddingTop: 4 },
    // An invalid text for a side leaves the number of the shorthand there, so the shorthand stays one value.
    { padding: 8, paddingTop: '2px' },
  ])
    assert.match(JSON.stringify(hostStyle(kind, style)), /\/\*/, JSON.stringify(style));
});

test('a text that CSS cannot read does not take away the side before it', () => {
  // Decision by Audit on #763: this row stays.
  for (const padding of ['( ', 'var(--pad))']) {
    assert.equal(inSourceOrder({ paddingTop: 4, padding }).paddingTop, 4, padding);
  }
  assert.deepEqual(Object.keys(inSourceOrder({ paddingTop: 4, padding: 'var(--pad)' })), ['paddingTop', 'padding']);
});
