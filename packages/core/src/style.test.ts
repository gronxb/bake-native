import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { Alert } from './platform.js';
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
  assert.throws(() => hostStyle(viewKind, { pointerEvents: 'bogus' }), /pointerEvents/);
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
  assert.equal(s.flexGrow, 0);
  assert.equal(s.flexShrink, 0);
  assert.equal(s.flexBasis, 'auto');

  const grown = hostStyle(scrollKind, [{ flexGrow: 1, flexShrink: 1 }, { flex: 2 }]);
  assert.equal(grown.flexGrow, 2);
  assert.equal(grown.flexShrink, 1);
  assert.equal(grown.flexBasis, 0);

  const textKind = styleKind('Text');
  const font = hostStyle(textKind, { fontFamily: "'JetBrains Mono', ui-monospace, monospace" });
  assert.equal(font.fontFamily, "'JetBrains Mono', ui-monospace, monospace");
});
