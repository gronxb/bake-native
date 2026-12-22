import { setStyleOverlay } from '../direct-style.js';
import { STYLE_KEY, encodeExtraInlineCss } from './style-keys.js';
import { expect, test, vi } from 'vitest';
import {
  inlineCssHost,
  invalidStyles,
  initialStyle,
  rejectedStyle,
  recoveredStyle,
  assertApplied,
} from '../../test/inline-css-host.ts';
import { createSignalSession } from './signal-driver.js';

test.each(invalidStyles)('plain JS checks %s on mount and update', (key, value) => {
  for (const update of [false, true]) {
    const { host, writes } = inlineCssHost();
    const session = createSignalSession(host);
    const apply = (style, initial) =>
      session.applyBatch(
        {
          commands: initial
            ? [
                { op: 'create', id: 1, type: 'Text', props: { style } },
                { op: 'insert', id: 1, parent: null },
              ]
            : [{ op: 'update', id: 1, props: { style } }],
        },
        { dispatchEvent() {} },
        (id) => ({ id }),
      );
    if (update) {
      apply({ textAlign: 'center' }, true);
      expect(writes).toEqual(['textAlign=1']);
    }
    const bad = Object.freeze({ [key]: value });
    expect(() => apply(bad, !update)).toThrow(/css-value|backgroudColor/);
    if (update) expect(() => apply(bad, false)).toThrow(/css-value|backgroudColor/);
    expect(writes.join('')).not.toContain(value);
  }
});

test('checked encoding requires a host or an explicit SVG exemption', () => {
  expect(() => encodeExtraInlineCss({ textAlign: 'center' })).toThrow(/host/);
  expect(() => encodeExtraInlineCss({}, {})).toThrow(/host/);
  expect(() => encodeExtraInlineCss({}, { checked: false })).toThrow(/host/);
  expect(() => encodeExtraInlineCss({}, { svg: true })).not.toThrow();
});
test('a cached style is checked for every native encoding, even after SVG and mock hosts', () => {
  const { host, seen } = inlineCssHost();
  const style = Object.freeze({ textAlign: 'bogus' });
  encodeExtraInlineCss(style, { svg: true });
  encodeExtraInlineCss(style, { host: {} });
  for (let i = 0; i < 2; i++)
    expect(() => encodeExtraInlineCss(style, { host })).toThrow(
      'Invalid inline style `text-align:bogus;` on native targets: unsupported value (css-value)',
    );
  expect(seen).toEqual(['text-align:bogus;', 'text-align:bogus;']);
});
test('an overlay checks the final declarations once', () => {
  const { host, seen } = inlineCssHost();
  const base = Object.freeze({ fontFamily: 'monospace' });
  const style = Object.freeze({ ...base, width: 10 });
  setStyleOverlay(style, { base, key: 'width', val: 10 });
  expect(encodeExtraInlineCss(style, { host })).toBe('font-family:monospace;');
  expect(seen).toEqual(['font-family:monospace;']);
});
test('release accepts a missing host and never reads the lint binding', async () => {
  vi.stubGlobal('__BAKE_DEV__', false);
  vi.resetModules();
  try {
    const { encodeExtraInlineCss: release } = await import('./style-keys.js');
    const style = Object.freeze({ textAlign: 'bogus' });
    expect(release(style)).toBe('text-align:bogus;');
    expect(
      release(style, {
        host: {
          get lintInlineStyle() {
            throw Error('unexpected lint');
          },
        },
      }),
    ).toBe('text-align:bogus;');
    expect(() => encodeExtraInlineCss(style, { host: inlineCssHost().host })).toThrow(/css-value/);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test.each(['batch', 'direct'])('a %s update keeps the last good style until a complete replacement', (mode) => {
  const { host } = inlineCssHost();
  const session = createSignalSession(host);
  const batch = (commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  batch([
    { op: 'create', id: 1, type: 'bake-text', props: { style: initialStyle } },
    { op: 'insert', id: 1, parent: null },
  ]);
  const node = host.root().children[0];
  const mutations = session.createHostMutations(true);
  const record = {};
  const update = (style) =>
    mode === 'batch'
      ? batch([{ op: 'update', id: 1, props: { style } }])
      : mutations.commitPropUpdate(1, 'bake-text', 'style', style, { style }, record);
  assertApplied(node, initialStyle);
  for (let i = 0; i < 2; i++) {
    expect(() => update(rejectedStyle)).toThrow(/css-value/);
    assertApplied(node, initialStyle);
  }
  update(recoveredStyle);
  assertApplied(node, recoveredStyle);
});

test('retrying the last good reference still applies changed top-level style props', () => {
  const { host } = inlineCssHost();
  const session = createSignalSession(host);
  const batch = (commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  batch([
    { op: 'create', id: 1, type: 'bake-text', props: { style: initialStyle, numberOfLines: 1 } },
    { op: 'insert', id: 1, parent: null },
  ]);
  const update = (style) => batch([{ op: 'update', id: 1, props: { style, numberOfLines: 2 } }]);
  expect(() => update(rejectedStyle)).toThrow(/css-value/);
  update(initialStyle);
  expect(host.root().children[0].styles.get(STYLE_KEY.numberOfLines).value).toBe(2);
});

test.each(['direct', 'batch'])('a %s update checks CSS once per node until it changes', (mode) => {
  const { host, seen } = inlineCssHost();
  const session = createSignalSession(host);
  const batch = (commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  batch(
    [1, 2].flatMap((id) => [
      { op: 'create', id, type: 'bake-text', props: { style: initialStyle } },
      { op: 'insert', id, parent: null },
    ]),
  );
  const mutations = session.createHostMutations(true);
  const record = {};
  for (const style of [{ ...initialStyle, width: 11 }, recoveredStyle]) {
    if (mode === 'direct') mutations.commitPropUpdate(1, 'bake-text', 'style', style, { style }, record);
    else batch([{ op: 'update', id: 1, props: { style } }]);
  }
  expect(seen).toEqual(['font-family:monospace;', 'font-family:monospace;', 'font-family:serif;']);
  assertApplied(host.root().children[0], recoveredStyle);
});

test('100 list rows check once each across 60 opacity frames and reject every invalid CSS retry', () => {
  const { host, seen } = inlineCssHost();
  const session = createSignalSession(host);
  const batch = (commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  const rows = Array.from({ length: 100 }, (_, i) => i + 2);
  const props = (frame) => ({ style: { opacity: 0.3 + frame / 100, fontFamily: 'monospace' } });
  batch([
    { op: 'create', id: 1, type: 'bake-list', props: { listItemCount: 100, listItemHeight: 32 } },
    { op: 'insert', id: 1, parent: null },
    ...rows.flatMap((id) => [
      { op: 'create', id, type: 'bake-text', props: props(0) },
      { op: 'insert', id, parent: 1 },
    ]),
  ]);
  expect(seen).toEqual(Array(100).fill('font-family:monospace;'));
  seen.length = 0;
  for (let frame = 1; frame <= 60; frame++) batch(rows.map((id) => ({ op: 'update', id, props: props(frame) })));
  expect(seen).toEqual([]);
  const children = host.root().children[0].children;
  expect(children).toHaveLength(100);
  for (const child of children) expect(child.styles.get(STYLE_KEY.opacity).value).toBeCloseTo(0.9);
  const reject = () => batch([{ op: 'update', id: 2, props: { style: rejectedStyle } }]);
  expect(reject).toThrow(/css-value/);
  expect(reject).toThrow(/css-value/);
  expect(seen).toEqual(['text-align:bogus;', 'text-align:bogus;']);
  expect(children[0].attrs.get('style')).toBe('font-family:monospace;');
});
