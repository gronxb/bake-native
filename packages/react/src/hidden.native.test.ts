// `hidden` of a primitive reaches the element of the native core, whose sheet has `[hidden] { display: none }`.
// The Octane version: packages/octane/src/hidden.native.test.ts.
import assert from 'node:assert/strict';
import { test } from 'vitest';

globalThis.__BAKE_TARGET__ = 'ios';
const { reactRenderer } = await import('./native-reconciler.js');
const primitives = await import('./primitives.js');
const components = await import('./components.js');

/** The commands of one mounted component, per render. */
function commits(component, ...renders) {
  const batches = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: () => false },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id }),
    prepareBatch: (_container, batch) => ({ apply: () => batches.push(batch.commands) }),
  });
  try {
    for (const props of renders) root.render(component, props);
    return batches;
  } finally {
    root.dispose();
  }
}
const found = (commands, op) => commands.find((c) => c.op === op && c.type !== '#text' && c.props);

const { View, SafeAreaView, Text, Pressable } = primitives;
const { ScrollView, TextInput, Switch, ActivityIndicator, KeyboardAvoidingView, KeyboardStickyView, CustomView } =
  components;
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

test.each(Object.entries(all))('%s passes `hidden` to its element', (_, component) => {
  for (const value of [true, '', 'hidden'])
    assert.equal(found(commits(component, { hidden: value })[0], 'create').props.hidden, true, JSON.stringify(value));
  for (const props of [{ hidden: false }, { hidden: undefined }, {}])
    assert.equal(Boolean(found(commits(component, props)[0], 'create').props.hidden), false, JSON.stringify(props));
});

test.each(Object.entries(all))('%s hides and shows after the first commit', (_, component) => {
  const [, off, on] = commits(component, {}, { hidden: true }, { hidden: false });
  assert.equal(found(off, 'update').props.hidden, true);
  assert.equal(Boolean(found(on, 'update').props.hidden), false);
});

test('`until-found` is refused: a native target has no find in page', () => {
  for (const component of Object.values(all))
    assert.throws(() => commits(component, { hidden: 'until-found' }), /hidden/);
});
