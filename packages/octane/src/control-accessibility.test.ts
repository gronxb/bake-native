// The accessibility props of the components that write their own host element: each one reaches the element
// once, with the value that React's component sends (packages/react/src/host-attributes.js).
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { applyA11yProps } from '../../react/src/host-attributes.js';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const PROPS: [name: string, props: Record<string, unknown>][] = [
  ['accessibilityLabel', { accessibilityLabel: 'Label' }],
  ['accessibilityHint', { accessibilityHint: 'Hint' }],
  ['accessibilityState', { accessibilityState: { busy: true, disabled: false, expanded: true, checked: 'mixed' } }],
  ['accessibilityValue', { accessibilityValue: { min: 0, max: 9, now: 3, text: 'three' } }],
  ['accessibilityLiveRegion', { accessibilityLiveRegion: 'polite' }],
  ['no live region', { accessibilityLiveRegion: 'none' }],
  ['accessibilityElementsHidden', { accessibilityElementsHidden: true }],
  ['importantForAccessibility', { importantForAccessibility: 'no-hide-descendants' }],
  ['aria-describedby', { 'aria-describedby': 'help' }],
  ['aria-required', { 'aria-required': 'true' }],
  ['aria-label', { 'aria-label': 'Label' }],
  ['data-kind', { 'data-kind': 'k' }],
  // An aria-* attribute wins over the prop with the same meaning. Only hiding wins over aria-hidden.
  [
    'both',
    {
      accessibilityLabel: 'prop',
      'aria-label': 'aria',
      accessibilityHint: 'prop',
      'aria-description': 'aria',
      accessibilityState: { busy: true, disabled: true },
      'aria-busy': 'false',
      'aria-disabled': 'false',
      accessibilityElementsHidden: true,
      'aria-hidden': 'false',
    },
  ],
];

const COMPONENTS: [file: string, name: string, props: Record<string, unknown>][] = [
  ['components', 'TextInput', {}],
  ['components', 'TextInput', { multiline: true }],
  ['components', 'Switch', { value: true }],
  ['components', 'ActivityIndicator', {}],
  ['components', 'ScrollView', {}],
  ['components', 'Modal', { visible: true, trapFocus: false }],
  ['components', 'Chart', { points: [1, 2] }],
  ['components', 'CustomView', {}],
  ['view', 'Image', { source: { uri: 'https://example.com/a.png' } }],
];

/** The attributes that assistive technology and tests read, on the first element that `component` makes. */
function sent(component: unknown, props: Record<string, unknown>) {
  const commands: any[] = [];
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      events: { classify: () => null },
      updates: { classify: () => 'update' },
      getPublicInstance: () => null,
      prepareBatch: (_: unknown, batch: any) => ({ apply: () => commands.push(...batch.commands), abort() {} }),
    } as any,
    { scheduleMicrotask: queueMicrotask } as any,
  );
  try {
    root.render(component as any, props);
    const { 'data-bake-attrs': bag = {}, ...own } = commands.find((c) => c.op === 'create').props;
    const attributes = (from: Record<string, unknown>) =>
      Object.entries(from).filter(([name, value]) => value != null && /^(?:aria-|data-kind$|role$)/.test(name));
    // The host skips a name of the bag that the template has as a key, also when the template's value is undefined.
    const twice = Object.keys(bag as any).filter((name) => Object.hasOwn(own, name));
    assert.deepEqual(twice, [], 'an attribute of the template is not in the bag too');
    return Object.fromEntries([...attributes(own), ...attributes(bag as any)]);
  } finally {
    root.unmount();
  }
}

for (const target of ['web', 'ios', 'android', 'mac', 'windows'])
  describe(target, () => {
    for (const [file, name, own] of COMPONENTS)
      test(`${name}${own.multiline ? ' of several lines' : ''} sends every accessibility prop`, async () => {
        const component = (await loadPrimitives(target, file))[name];
        const plain = sent(component, own);
        for (const [label, props] of PROPS) {
          const want: Record<string, unknown> = {};
          applyA11yProps(want, props);
          assert.deepEqual(sent(component, { ...own, ...props }), { ...plain, ...want }, label);
        }
        assert.equal(
          sent(component, { ...own, accessibilityRole: 'header' }).role,
          plain.role === 'progressbar' ? 'progressbar' : 'heading',
        );
      });
  });
