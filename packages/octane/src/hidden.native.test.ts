// `hidden` of a primitive reaches the element of the native core, whose sheet has `[hidden] { display: none }`.
// The React version: packages/react/src/hidden.native.test.ts.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

const { View, SafeAreaView, Text } = await loadPrimitives('ios', 'view');
const { Pressable, ScrollView, TextInput, Switch, ActivityIndicator } = await loadPrimitives('ios', 'components');
const all = { View, SafeAreaView, Text, Pressable, ScrollView, TextInput, Switch, ActivityIndicator };

/** What `hidden` of the component's element is after each render. */
function states(component: unknown, ...renders: Record<string, unknown>[]): boolean[] {
  const { root, commands } = createTestRoot();
  let now = false;
  try {
    return renders.map((props) => {
      const from = commands.length;
      root.render(component, props);
      for (const c of commands.slice(from) as any[])
        if ((c.op === 'create' || c.op === 'update') && c.type !== '#text' && 'hidden' in (c.props ?? {}))
          now = c.props.hidden === true;
      return now;
    });
  } finally {
    root.unmount();
  }
}

test.each(Object.entries(all))('%s passes `hidden` to its element', (_, component) => {
  for (const value of [true, '', 'hidden'])
    assert.deepEqual(states(component, { hidden: value }), [true], JSON.stringify(value));
  for (const props of [{ hidden: false }, { hidden: undefined }, {}])
    assert.deepEqual(states(component, props), [false], JSON.stringify(props));
});

test.each(Object.entries(all))('%s hides and shows after the first commit', (_, component) => {
  assert.deepEqual(states(component, {}, { hidden: true }, { hidden: false }), [false, true, false]);
});
