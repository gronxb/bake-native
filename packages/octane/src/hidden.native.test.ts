// `hidden` of a primitive reaches the element of the native core, whose sheet has `[hidden] { display: none }`.
// The React version: packages/react/src/hidden.native.test.ts. It goes through `data-bake-attrs`, so an element
// without it costs no binding; core/src/signal/properties.test.ts checks what the core makes of that.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

const { View, SafeAreaView, Text } = await loadPrimitives('ios', 'view');
const components = await loadPrimitives('ios', 'components');
const { Pressable, ScrollView, TextInput, Switch, ActivityIndicator } = components;
const { KeyboardAvoidingView, KeyboardStickyView, CustomView } = components;
const all = {
  View,
  SafeAreaView,
  Text,
  Pressable,
  ScrollView,
  TextInput,
  Switch,
  ActivityIndicator,
  KeyboardAvoidingView,
  KeyboardStickyView,
  CustomView,
  // A view of the app. Its own web renderer gets the prop.
  Defined: components.defineCustomView({ name: 'Box' }),
};

/** The commands for the component's element, per render. */
function commandsOf(component: unknown, ...renders: Record<string, unknown>[]): any[][] {
  const { root, commands } = createTestRoot();
  try {
    return renders.map((props) => {
      const from = commands.length;
      root.render(component, props);
      return (commands.slice(from) as any[]).filter(
        (c) => (c.op === 'create' || c.op === 'update') && c.type !== '#text' && c.props,
      );
    });
  } finally {
    root.unmount();
  }
}

/** Whether the component's element is hidden after each render. */
function states(component: unknown, ...renders: Record<string, unknown>[]): boolean[] {
  let now = false;
  return commandsOf(component, ...renders).map((commands) => {
    for (const { props } of commands) now = props['data-bake-attrs']?.hidden === true;
    return now;
  });
}

test.each(Object.entries(all))('%s passes `hidden` to its element', (_, component) => {
  for (const value of [true, '', 'hidden'])
    assert.deepEqual(states(component, { hidden: value }), [true], JSON.stringify(value));
  for (const props of [{ hidden: false }, { hidden: undefined }, {}])
    assert.deepEqual(states(component, props), [false], JSON.stringify(props));
});

test.each(Object.entries(all))('%s hides and shows after the first commit', (_, component) => {
  assert.deepEqual(states(component, { hidden: true }, { hidden: false }, { hidden: true }), [true, false, true]);
  assert.deepEqual(states(component, {}, { hidden: true }, {}), [false, true, false]);
});

test.each(Object.entries(all))('%s without `hidden` has no attribute for it and no command more', (_, component) => {
  const [first, again] = commandsOf(component, { testID: 'a' }, { testID: 'a' });
  assert.equal(first!.length, 1);
  assert.equal('hidden' in first![0].props, false);
  assert.equal(first![0].props['data-bake-attrs'], undefined);
  assert.deepEqual(again, []);
});

test('no native template has a binding for `hidden`', () => {
  for (const file of ['view.tsrx', 'components.tsrx'])
    assert.doesNotMatch(readFileSync(join(import.meta.dirname, file), 'utf8'), /^\s*hidden=/m, file);
});

test('a computed `until-found` is refused where the renderer checks its props', () => {
  for (const component of Object.values(all))
    assert.throws(() => commandsOf(component, { hidden: 'until-found' }), /find in page/);
});
