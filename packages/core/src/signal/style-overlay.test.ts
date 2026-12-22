// `style={[sheet, override]}` in a release build, on one node over time: the engine hands the host
// the sheet with one replaced value, and each step must leave the node as the merged style says.
import { expect, it, vi } from 'vitest';

// A release bundle defines both. The modules read them once, when they load.
vi.stubGlobal('__BAKE_TARGET__', 'ios');
vi.stubGlobal('__BAKE_DEV__', false);
const { createStyleEngine } = await import('../style.js');
const { createMockHost } = await import('./mock-host.js');
const { STYLE_KEY_NAMES } = await import('./schema.js');
const { createSignalSession } = await import('./signal-driver.js');

const engine = () => {
  const created = createStyleEngine(false);
  const { card } = created.StyleSheet.create({ card: { width: 100, opacity: 0.5 } });
  return { card, resolve: (style: unknown) => created.hostStyle(created.styleKind('View'), style) };
};

type Step = [name: string, override: unknown[], styles: Record<string, number>, css?: string];
const steps: Step[] = [
  ['no override', [], { width: 100, opacity: 0.5 }],
  ['a transform', [{ transform: 'scale(2)' }], { width: 100, opacity: 0.5, scaleX: 2, scaleY: 2 }],
  ['another transform', [{ transform: 'translateX(3px)' }], { width: 100, opacity: 0.5, translateX: 3 }],
  ['a value that needs CSS', [{ width: '5vmin' }], { opacity: 0.5 }, 'width:5vmin;'],
  ['a value removed with null', [{ width: null }], { opacity: 0.5 }],
  ['a native value again', [{ width: 7 }], { width: 7, opacity: 0.5 }],
  ['a blank value', [{ opacity: '  ' }], { width: 100 }],
  ['one opacity', [{ opacity: 0.7 }], { width: 100, opacity: 0.7 }],
  ['the next opacity, written in place', [{ opacity: 0.9 }], { width: 100, opacity: 0.9 }],
  ['three entries', [null, { transform: 'scale(2)' }], { width: 100, opacity: 0.5, scaleX: 2, scaleY: 2 }],
  ['two overrides', [{ width: 7 }, { transform: 'scale(2)' }], { width: 7, opacity: 0.5, scaleX: 2, scaleY: 2 }],
];

function mount(style: unknown) {
  const host = createMockHost();
  const session = createSignalSession(host);
  const send = (commands: object[]) =>
    session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
  send([
    { op: 'create', id: 1, type: 'View', props: { style } },
    { op: 'insert', id: 1, parent: null },
  ]);
  const node = host.root().children[0];
  return {
    update: (next: unknown) => send([{ op: 'update', id: 1, props: { style: next } }]),
    read: () => ({
      styles: Object.fromEntries(
        [...node.styles].map(([id, entry]: [number, { value: number }]) => [STYLE_KEY_NAMES[id], entry.value]),
      ),
      css: node.attrs.get('style') ?? '',
    }),
  };
}

it.each(steps)('first render: %s', (_name, override, styles, css = '') => {
  const { card, resolve } = engine();
  expect(mount(resolve(override.length ? [card, ...override] : card)).read()).toEqual({ styles, css });
});

it.each(steps)('every other override, then %s', (_name, override, styles, css = '') => {
  const { card, resolve } = engine();
  for (const [, before] of steps) {
    const view = mount(resolve([card, ...before]));
    view.update(resolve([card, ...override]));
    expect(view.read()).toEqual({ styles, css });
  }
});

// The same case runs through React and Octane in their own packages.
it('not pressed, pressed, not pressed', () => {
  const { card, resolve } = engine();
  const style = (pressed: boolean) => resolve([card, pressed && { transform: 'scale(0.98)' }]);
  const view = mount(style(false));
  expect(view.read()).toEqual({ styles: { width: 100, opacity: 0.5 }, css: '' });
  view.update(style(true));
  expect(view.read()).toEqual({ styles: { width: 100, opacity: 0.5, scaleX: 0.98, scaleY: 0.98 }, css: '' });
  view.update(style(false));
  expect(view.read()).toEqual({ styles: { width: 100, opacity: 0.5 }, css: '' });
});
