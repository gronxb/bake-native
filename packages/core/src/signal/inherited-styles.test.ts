// Every inherited CSS property of the native support list, set in `style` on a parent, must reach the
// core: as a numeric key or in the `style` attribute. The core then hands it to the children
// (`native/rust/crates/bake-core/tests/inline_inheritance.rs`).
import { expect, it, vi } from 'vitest';

vi.stubGlobal('__BAKE_TARGET__', 'ios');
vi.stubGlobal('__BAKE_DEV__', false);
const { createMockHost } = await import('./mock-host.js');
const { STYLE_KEY_NAMES } = await import('./schema.js');
const { createSignalSession } = await import('./signal-driver.js');

/** Property, value, and what the core receives. */
const cases: [string, string | number, string][] = [
  ['color', 'red', 'color=4294901760'],
  ['fontSize', 20, 'fontSize=20'],
  ['fontWeight', 700, 'fontWeight=700'],
  ['fontStyle', 'italic', 'fontStyle=1'],
  ['lineHeight', 1.5, 'lineHeight=1.5'],
  ['letterSpacing', 2, 'letterSpacing=2'],
  ['textAlign', 'center', 'textAlign=1'],
  ['direction', 'rtl', 'direction=1'],
  ['textTransform', 'uppercase', 'textTransform=1'],
  ['whiteSpace', 'pre-wrap', 'whiteSpace=3'],
  ['wordBreak', 'break-all', 'wordBreak=1'],
  ['overflowWrap', 'anywhere', 'overflowWrap=2'],
  ['visibility', 'hidden', 'visibility=1'],
  ['pointerEvents', 'none', 'pointerEvents=1'],
  ['cursor', 'pointer', 'cursor=1'],
  ['fontFamily', 'Georgia', 'font-family:Georgia;'],
  ['fontVariantNumeric', 'tabular-nums', 'font-variant-numeric:tabular-nums;'],
  ['fontSynthesisWeight', 'none', 'font-synthesis-weight:none;'],
  ['fontSynthesisStyle', 'none', 'font-synthesis-style:none;'],
  ['WebkitFontSmoothing', 'antialiased', '-webkit-font-smoothing:antialiased;'],
  ['tabSize', 4, 'tab-size:4;'],
  ['textWrap', 'balance', 'text-wrap:balance;'],
  ['textUnderlineOffset', 4, 'text-underline-offset:4px;'],
  ['textShadow', '1px 1px 2px red', 'text-shadow:1px 1px 2px red;'],
  ['colorScheme', 'dark', 'color-scheme:dark;'],
  ['accentColor', 'red', 'accent-color:red;'],
  ['--gap', '4px', '--gap:4px;'],
  ['fill', 'red', 'fill:red;'],
  ['stroke', 'red', 'stroke:red;'],
  ['strokeWidth', 2, 'stroke-width:2;'],
  ['fillOpacity', 0.5, 'fill-opacity:0.5;'],
  ['strokeOpacity', 0.5, 'stroke-opacity:0.5;'],
];

function mount(style: object | undefined) {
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
    update: (next: object) => send([{ op: 'update', id: 1, props: { style: next } }]),
    // What a `$` signal bound to `style` does.
    signal: (next: object) => session.hostMutations.commitPropUpdate(1, 'View', 'style', next, { style: next }, {}),
    received: () =>
      [...node.styles]
        .map(([id, entry]: [number, { value: number }]) => `${STYLE_KEY_NAMES[id]}=${entry.value}`)
        .join() + (node.attrs.get('style') ?? ''),
  };
}

it.each(cases)('inline %s: %s reaches the core', (property, value, expected) => {
  expect(mount({ [property]: value }).received()).toBe(expected);
});

it.each(cases)('an update of %s to %s reaches the core, and so does its removal', (property, value, expected) => {
  const view = mount({});
  view.update({ [property]: value });
  expect(view.received()).toBe(expected);
  view.update({});
  expect(view.received()).toBe('');
});

it.each(cases)('a signal write of %s: %s reaches the core, and so does its removal', (property, value, expected) => {
  const view = mount({ opacity: 1 });
  expect(view.signal({ [property]: value })).toBe(1);
  expect(view.received()).toBe(expected);
  view.signal({});
  expect(view.received()).toBe('');
});
