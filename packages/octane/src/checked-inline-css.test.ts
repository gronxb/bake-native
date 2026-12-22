import { createOctaneSignalAdapter } from './signal/adapter.js';
import { expect, test } from 'vitest';
import { createSignalSession, STYLE_KEY } from '@bake-native/core/host';
import {
  inlineCssHost,
  invalidStyles,
  initialStyle,
  rejectedStyle,
  recoveredStyle,
  assertApplied,
} from '../../core/test/inline-css-host.ts';
import { compileNative } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

async function fixture(key: string, initial: string | null) {
  const { code } = compileNative(
    `
    import { createScope } from 'octane/signals';
    export const value$ = createScope({ scopeKey: 'inline' }).signal$(null, ${JSON.stringify(initial)});
    export function App({ style }) @{ <bake-text style={style} /> }
    export function Bound() @{ <bake-text style={{ ${key}: value$ }} /> }
  `,
    'inline.tsrx',
  );
  const { App, Bound, value$ } = await import(
    'data:text/javascript,' +
      encodeURIComponent(
        code
          .replaceAll('bake:renderer', import.meta.resolve('octane/universal/native'))
          .replaceAll('octane/signals', import.meta.resolve('octane/signals')),
      )
  );
  const { host, writes, seen } = inlineCssHost();
  const signal = createSignalSession(host);
  const jobs: (() => void)[] = [];
  const instance = (id) => ({ id });
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      signal,
      events: { classify: () => null },
      updates: { classify: () => 'update' },
      getPublicInstance: (_, id) => instance(id),
      prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, instance), abort() {} }),
    },
    { scheduleMicrotask: (fn) => jobs.push(fn) },
  );
  signal.setHostContext(root, instance);
  return {
    writes,
    seen,
    render: (style) => root.render(App, { style }),
    bind: () => root.render(Bound, {}),
    change(value) {
      value$.set(value);
      while (jobs.length) jobs.shift()!();
    },
  };
}

test.each(invalidStyles)('Octane checks %s on mount and re-render', async (key, value) => {
  for (const update of [false, true]) {
    const { render, writes } = await fixture(key, 'center');
    if (update) {
      render({ textAlign: 'center' });
      expect(writes).toEqual(['textAlign=1']);
    }
    expect(() => render({ [key]: value })).toThrow(/css-value|backgroudColor/);
    expect(writes.join('')).not.toContain(value);
  }
});
test('Octane applies a valid signal change once', async () => {
  const { bind, change, writes, seen } = await fixture('textAlign', 'left');
  bind();
  change('center');
  expect(writes).toEqual(['textAlign=0', 'textAlign=1']);
  expect(seen).toEqual([]);
});
test.each(invalidStyles)('Octane checks %s on signal change', async (key, value) => {
  const { bind, change, writes } = await fixture(
    key,
    key === 'display' ? 'flex' : key === 'boxShadow' ? 'none' : key === 'textAlign' ? 'center' : null,
  );
  bind();
  expect(() => change(value)).toThrow(key === 'backgroudColor' ? /backgroudColor/ : /css-value/);
  expect(writes.join('')).not.toContain(value);
});

test('a rejected adapter signal keeps its value and leaves all host styles intact', () => {
  const { host } = inlineCssHost();
  const adapter = createOctaneSignalAdapter(host);
  const style = adapter.createSignal(initialStyle);
  const mount = () => adapter.element('bake-text', { style });
  const { handle } = mount();
  assertApplied(handle, initialStyle);
  expect(() => style.set(rejectedStyle)).toThrow(/css-value/);
  expect(style()).toBe(rejectedStyle);
  assertApplied(handle, initialStyle);
  expect(() => style.set(rejectedStyle)).not.toThrow();
  expect(mount).toThrow(/css-value/);
  expect(() => style.set({ ...rejectedStyle })).toThrow(/css-value/);
  assertApplied(handle, initialStyle);
  style.set(recoveredStyle);
  assertApplied(handle, recoveredStyle);
});

test('the adapter reuses checked CSS when only a numeric value changes', () => {
  const { host, seen } = inlineCssHost();
  const adapter = createOctaneSignalAdapter(host);
  const style = adapter.createSignal(initialStyle);
  const { handle } = adapter.element('bake-text', { style });
  style.set({ ...initialStyle, width: 11 });
  expect(seen).toEqual(['font-family:monospace;']);
  expect(handle.styles.get(STYLE_KEY.width).value).toBe(11);
});
