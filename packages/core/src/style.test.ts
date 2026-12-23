import assert from 'node:assert/strict';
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

test('a var() in a margin or padding stays whole, and an edge or axis next to it is refused', () => {
  for (const checked of [true, false]) {
    const { hostStyle, styleKind } = createStyleEngine(checked);
    const kind = styleKind('View', { paddingTop: 1, display: 'flex' });
    assert.deepEqual(hostStyle(kind, { padding: 'var(--pad)' }), { display: 'flex', padding: 'var(--pad)' });
    assert.deepEqual(hostStyle(styleKind('View'), { margin: '1px VAR(--m, 2px 3px)' }), {
      margin: '1px VAR(--m, 2px 3px)',
    });
    // A var() of one edge is one value.
    assert.deepEqual(hostStyle(styleKind('View'), { paddingTop: 'var(--pad)', paddingVertical: 2 }), {
      paddingTop: 'var(--pad)',
      paddingBottom: 2,
    });
  }
  const { hostStyle, styleKind } = createStyleEngine(true);
  assert.throws(
    () => hostStyle(styleKind('View'), [{ padding: 'var(--pad)' }, { paddingTop: 4 }]),
    /`padding: "var\(--pad\)"` next to `paddingTop`.*Write each side/,
  );
  assert.throws(
    () => hostStyle(styleKind('View'), { margin: 'var(--m)', marginHorizontal: 0 }),
    /next to `marginHorizontal`/,
  );
  assert.throws(
    () => hostStyle(styleKind('View'), { flex: 'var(--flex)', flexShrink: 3 }),
    /`flex: "var\(--flex\)"` next to `flexShrink`/,
  );
  assert.deepEqual(hostStyle(styleKind('View', { flexGrow: 1 }), { flex: 'var(--flex)' }), { flex: 'var(--flex)' });
});
