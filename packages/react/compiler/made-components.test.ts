// JSX of a component the build cannot resolve builds, and its type is checked when the element is created.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { afterEach, describe, test, vi } from 'vitest';
import { transformWithOxc } from 'vite';
import * as checkedHost from '../src/checked-host.js';
import { reactChecks } from './compiler.ts';
import { lowerViews } from './intrinsics.ts';

const root = dirname(fileURLToPath(import.meta.url));

/** The module's exports after the check's transform, compiled and run with the real React. */
async function run(source: string, target = 'android', scope: Record<string, unknown> = {}, file = 'src/App.tsx') {
  const transformed = reactChecks(root, target).plugin.transform.handler(source, join(root, file));
  const compiled = await transformWithOxc(transformed?.code ?? source, 'App.tsx', { jsx: { runtime: 'classic' } });
  const names: string[] = [];
  const body = compiled.code
    .replace(/^import .*$/gm, '')
    .replace(/export (function|const) (\w+)/g, (_, kind, name) => (names.push(name), `${kind} ${name}`));
  const values = { __bakeCheckedHost: checkedHost, React, ...scope };
  const exports = new Function(...Object.keys(values), `${body}\nreturn { ${names} };`)(...Object.values(values));
  return { exports, checked: Boolean(transformed) };
}

const MADE = {
  'a factory': 'const Made = make(Box); export function App() { return <Made id="a" />; }',
  'a destructured hook result': 'export function App() { const { Made } = useMade(Box); return <Made id="a" />; }',
  'a table': 'const icons = { box: Box }; export function App() { const Made = icons[key]; return <Made id="a" />; }',
  'a member of a made object':
    'const Stack = make({ Made: Box }); export function App() { return <Stack.Made id="a" />; }',
  'a prop':
    'function Slot({ as: Made }) { return <Made id="a" />; } export function App() { return Slot({ as: Box }); }',
};
const scopeOf = (Box: unknown) => ({
  Box,
  key: 'box',
  make: (value: unknown) => value,
  useMade: (Made: unknown) => ({ Made }),
});

afterEach(() => vi.restoreAllMocks());

describe('JSX of a component the build cannot resolve', () => {
  for (const [name, source] of Object.entries(MADE)) {
    test(`${name}: a component renders, on native and on web`, async () => {
      const Component = () => null;
      for (const target of ['android', 'ios', 'web']) {
        const created = (await run(source, target, scopeOf(Component))).exports.App();
        assert.equal(created.type, Component);
        assert.deepEqual(created.props, { id: 'a' });
      }
    });

    test(`${name}: an unknown host tag fails when it is created`, async () => {
      const { exports } = await run(source, 'android', scopeOf('marquee'));
      assert.throws(() => exports.App(), /^TypeError: src\/App\.tsx:1:\d+: <marquee> is not supported/);
    });
  }

  test('a host tag that native takes passes, and an attribute it does not take is reported and left out', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { exports } = await run(
      'const Made = make(Box); export function App() { return <Made key="k" id="a" title="tip">hi</Made>; }',
      'android',
      scopeOf('bake-container'),
    );
    const created = exports.App();
    assert.equal(created.type, 'bake-container');
    assert.equal(created.key, 'k');
    assert.deepEqual({ ...created.props }, { id: 'a', title: undefined, children: 'hi' });
    assert.equal(warn.mock.calls.length, 1);
    assert.match(warn.mock.calls[0][0], /title/);
  });

  test('leaving out an attribute changes no value of the props it keeps', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kept = { id: 'a', hidden: false, style: { opacity: 0.5, width: 10 }, onClick: () => {} };
    const { exports } = await run(
      'const Made = make(Box); export function App() { return <Made title="again" id={kept.id} hidden={kept.hidden} style={kept.style} onClick={kept.onClick} />; }',
      'android',
      { ...scopeOf('bake-container'), kept },
    );
    const { title, ...props } = exports.App().props;
    assert.equal(title, undefined);
    assert.deepEqual(Object.keys(props).sort(), Object.keys(kept).sort());
    for (const name of Object.keys(kept)) assert.ok(Object.is(props[name], kept[name as keyof typeof kept]), name);
  });

  test('on web a tag that only native has fails when it is created', async () => {
    const { exports } = await run(MADE['a factory'], 'web', scopeOf('pressable'));
    assert.throws(() => exports.App(), /<pressable>/);
  });

  test('stays correct as a child, an attribute value, in a fragment, and around other checked sites', async () => {
    const Component = () => null;
    const { exports } = await run(
      `const Made = make(Box);
       export function App({ rest }) {
         return <><Made icon=<Made id="icon" /> {...rest}>text <Made id="first" />{[<Made key="list" />]}</Made></>;
       }
       export function Cloned() { return React.cloneElement(<Made id="a" />, { title: 'b' }); }`,
      'android',
      scopeOf(Component),
    );
    const outer = exports.App({ rest: { id: 'outer' } }).props.children;
    assert.equal(outer.props.id, 'outer');
    assert.equal(outer.props.icon.props.id, 'icon');
    assert.deepEqual(outer.props.children.slice(0, 1), ['text ']);
    assert.equal(outer.props.children[1].props.id, 'first');
    assert.equal(outer.props.children[2][0].key, 'list');
    assert.deepEqual({ ...exports.Cloned().props }, { id: 'a', title: 'b' });
  });

  test('evaluates the props and the type once', async () => {
    let reads = 0;
    const { exports } = await run(
      'const Made = make(Box); export function App() { return <Made id={read()} />; }',
      'ios',
      { ...scopeOf('bake-container'), read: () => `${++reads}` },
    );
    assert.equal(exports.App().props.id, '1');
    assert.equal(reads, 1);
  });

  test('names the place in the source, also on the first line', () => {
    const source = 'export const App = ({ as: Made }) => <bake-container><Made /></bake-container>;';
    const file = join(root, 'src/App.tsx');
    const lowered = lowerViews(source, file, 'ios')!.code;
    const { code } = reactChecks(root, 'ios').plugin.transform.handler(lowered, file)!;
    assert.match(code, new RegExp(`"src/App\\.tsx:1:${source.indexOf('<Made') + 1}"`));
  });

  test('adds nothing where the build resolves the type', async () => {
    const source = `import { memo } from 'react'; import { View } from '@bake-native/react'; import { Row } from './row';
      const Local = () => <View />; const Memo = memo(Local);
      export function App({ on }) { const Either = on ? View : Row; return <View><Row /><Local /><Memo /><Either /></View>; }`;
    for (const target of ['android', 'web'])
      assert.equal(reactChecks(root, target).plugin.transform.handler(source, join(root, 'src/App.tsx')) ?? null, null);
  });

  test('on web leaves files that are not shared with native, and calls, as they are', () => {
    const { handler } = reactChecks(root, 'web').plugin.transform;
    const jsx = MADE['a factory'];
    for (const file of ['src/App.web.tsx', 'node_modules/lib/App.tsx'])
      assert.equal(handler(jsx, join(root, file)) ?? null, null);
    const call = "import { createElement } from 'react'; const Made = make(Box); export const a = createElement(Made);";
    assert.equal(handler(call, join(root, 'src/App.tsx')) ?? null, null);
  });
});
