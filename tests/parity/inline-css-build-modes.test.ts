import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function writers(checked: boolean) {
  vi.stubGlobal('__BAKE_DEV__', checked);
  vi.resetModules();
  const { createMockHost } = await import('../../packages/core/src/signal/mock-host.js');
  const { createSignalSession } = await import('../../packages/core/src/signal/signal-driver.js');
  const { STYLE_KEY, UNIT_PERCENT } = await import('../../packages/core/src/signal/style-keys.js');
  const { TAG_ID } = await import('../../packages/core/src/signal/tags.js');
  const { setStyleOverlay } = await import('../../packages/core/src/direct-style.js');
  const { createRendererState } = await import('../../packages/react/src/signal/reconciler/state.js');
  const { applyInitialOrHydratedProps, applyUpdatedProps } =
    await import('../../packages/react/src/signal/reconciler/props.js');
  const { createOctaneSignalAdapter } = await import('../../packages/octane/src/signal/adapter.js');
  const seen: string[] = [];
  const mock = () =>
    createMockHost({
      lintInlineStyle(css) {
        seen.push(css);
        return null;
      },
    });
  const read = (node) => ({ text: node.attrs.get('style') ?? '', opacity: node.styles.get(STYLE_KEY.opacity) });
  function react(type, style, update) {
    const host = mock();
    const state = createRendererState();
    const handle = host.create(TAG_ID[type]);
    state.getMeta(handle).kind = TAG_ID[type];
    const first = { style: update ? { width: 10 } : style };
    applyInitialOrHydratedProps(state, host, handle, type, first);
    if (update) applyUpdatedProps(state, host, handle, type, first, { style });
    return read(handle);
  }
  function core(type, style, update) {
    const host = mock();
    const session = createSignalSession(host);
    const batch = (commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
    batch([
      { op: 'create', id: 1, type, props: { style: update ? { width: 10 } : style } },
      { op: 'insert', id: 1, parent: null },
    ]);
    if (update) batch([{ op: 'update', id: 1, props: { style } }]);
    return read(host.root().children[0]);
  }
  function octane(type, style, update) {
    const adapter = createOctaneSignalAdapter(mock());
    const value = adapter.createSignal(update ? { width: 10 } : style);
    const { handle } = adapter.element(type, { style: value });
    if (update) value.set(style);
    return read(handle);
  }
  const base = Object.freeze({ fontFamily: 'monospace' });
  const overlay = Object.freeze({ ...base, width: 20 });
  setStyleOverlay(overlay, { base, key: 'width', val: 20 });
  return {
    react,
    core,
    octane,
    seen,
    UNIT_PERCENT,
    styles: { string: 'font-family:monospace;', array: [base, { width: 10 }], frozen: base, overlay },
  };
}

test.each(['create', 'update'])('React preserves percentage opacity on SVG %s', async (operation) => {
  const style = { opacity: '50%' };
  const unchecked = await writers(false);
  const release = unchecked.react('svg', style, operation === 'update');
  expect(release).toEqual({ text: '', opacity: { value: 50, unit: unchecked.UNIT_PERCENT } });
  const checked = await writers(true);
  expect(checked.react('svg', style, operation === 'update')).toEqual(release);
  expect(checked.seen).toEqual([]);
});

test.each(['create', 'update'])('React preserves CSS-wide opacity on SVG %s', async (operation) => {
  const style = { opacity: 'inherit' };
  const release = (await writers(false)).react('svg', style, operation === 'update');
  expect(release.text).toBe('opacity:inherit;');
  const checked = await writers(true);
  expect(checked.react('svg', style, operation === 'update')).toEqual(release);
  expect(checked.seen).toEqual([]);
});

test('checked and release builds send the same CSS to each host', async () => {
  async function capture(checked: boolean) {
    const w = await writers(checked);
    const result: Record<string, unknown> = {};
    for (const renderer of ['core', 'react', 'octane'] as const) {
      for (const type of ['svg', 'bake-text'])
        for (const [form, style] of Object.entries(w.styles)) {
          for (const update of [false, true]) {
            const value = w[renderer](type, style, update);
            expect(value.text).toBe('font-family:monospace;');
            result[[renderer, type, form, update].join('/')] = value;
          }
        }
    }
    if (checked) expect(w.seen).toHaveLength(32);
    else expect(w.seen).toEqual([]);
    // Compare each writer with its own release behavior, including explicit SVG inheritance.
    for (const renderer of ['core', 'react', 'octane'] as const) {
      for (const update of [false, true]) {
        result[[renderer, 'svg', 'inherit', update].join('/')] = w[renderer]('svg', { opacity: 'inherit' }, update);
      }
    }
    return result;
  }
  const release = await capture(false);
  expect(await capture(true)).toEqual(release);
});
