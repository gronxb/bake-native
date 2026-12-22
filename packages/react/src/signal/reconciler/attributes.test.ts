import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import React from 'react';
import { test } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { reactRenderer } from '../../native-reconciler.js';
import { createRenderer } from '../reconciler.js';

const crates = resolve(import.meta.dirname, '../../../../../native/rust/crates');
const READ = /(?:\bget_attr(?:_exact)?|\bname\.eq_ignore_ascii_case)\(\s*"([^"]+)"/g;

/** Every attribute name, lowercase, that the core or a host compares or reads by name. */
function attributesReadInRust() {
  const names = new Set<string>();
  for (const file of globSync('{bake-core,bake-host-*,bake-abi}/src/**/*.rs', { cwd: crates })) {
    if (/tests?\.rs$|[\\/]tests[\\/]/.test(file)) continue;
    const source = readFileSync(join(crates, file), 'utf8').split('#[cfg(test)]')[0];
    for (const [, name] of source.matchAll(READ)) names.add(name.toLowerCase());
  }
  return [...names].sort();
}

// Props that travel by a call of their own, never as an attribute.
const OWN_PATH = ['class', 'classname', 'style'];
const PROP_NAMES = Object.fromEntries(
  [
    'accessibilityHint',
    'accessibilityLabel',
    'accessibilityRole',
    'htmlFor',
    'maxLength',
    'secureTextEntry',
    'tabIndex',
    'testID',
  ].map((prop) => [prop.toLowerCase(), prop]),
);
const TYPES = ['container', 'text', 'textinput', 'image', 'modal', 'list', 'slider', 'switch', 'custom'].map(
  (type) => `bake-${type}`,
);
// An `<svg>` rejects an attribute SVG does not define, so only its own names are tried on one.
const typesFor = (name: string) => (name === 'width' || name === 'height' ? [...TYPES, 'svg'] : TYPES);

function nodeFromCore(type: string, props: object) {
  const session = createSignalSession(createMockHost());
  const commands = [
    { op: 'create', id: 1, type, props },
    { op: 'insert', id: 1, parent: null },
  ];
  session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
  return session.getHandle(1);
}

/** The path of a React app: its commands go through the same core session as Octane's. */
function nodeFromReact(type: string, props: object) {
  const session = createSignalSession(createMockHost());
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: () => null },
    updates: { classify: () => 'update' },
    getPublicInstance: (_container: unknown, id: number) => ({ id }),
    prepareBatch: (_container: unknown, batch: any) => ({
      apply: () => {
        session.applyBatch(batch, root, (id: number) => ({ id }));
        node ??= session.getHandle(batch.commands.find((c: any) => c.op === 'create').id);
      },
    }),
  } as any);
  let node: any;
  root.render(() => React.createElement(type, props), {});
  return node;
}

/** `@bake-native/react/signal`, which writes its nodes itself. */
function nodeFromReactSignal(type: string, props: object) {
  const host = createMockHost();
  const element = React.createElement('bake-container', null, React.createElement(type, props));
  createRenderer(host).createRoot().render(element);
  return host.root().children[0].children[0];
}

/** The names no node type receives as an attribute. */
const missing = (names: string[], mount: typeof nodeFromCore) =>
  names.filter((name) =>
    typesFor(name).every((type) => {
      const { attrs } = mount(type, { [PROP_NAMES[name] ?? name]: '1' });
      return ![...attrs.keys()].some((key: string) => key.toLowerCase() === name);
    }),
  );

// Known gaps, exact in both directions: a new one fails, and so does one that is fixed but still listed.
const EVERYWHERE = ['required', 'selected', 'title'];
const IN_REACT_SIGNAL = ['alt', 'for', 'htmlfor'];

test('an attribute the core or a host reads reaches the node, except the known gaps', () => {
  const names = attributesReadInRust().filter((name) => !OWN_PATH.includes(name));
  // The scan itself: names from the core's setter, its readers and a host.
  for (const name of ['aria-label', 'placeholder', 'rows', 'size', 'step']) assert.ok(names.includes(name), name);
  assert.deepEqual(missing(names, nodeFromCore), EVERYWHERE);
  assert.deepEqual(missing(names, nodeFromReact), EVERYWHERE);
  assert.deepEqual(missing(names, nodeFromReactSignal), [...EVERYWHERE, ...IN_REACT_SIGNAL].sort());
});
