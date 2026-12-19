import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { parseSync } from 'bake-native/compiler';
import { reactChecks } from './compiler.ts';
import { exportsOf, namespaceLookup } from './namespace-exports.ts';

function resolver(files: Record<string, string>) {
  return namespaceLookup(
    async (id) => (Object.hasOwn(files, id) ? id : undefined),
    (id) => exportsOf(parseSync(id + '.tsx', files[id]).program, (v) => v?.type === 'ArrowFunctionExpression'),
  );
}

test('a namespace survives aliases, local exports, star forwarding and cycles', async () => {
  const lookup = resolver({
    entry: "export * from 'sibling'; export * from 'barrel'",
    sibling: "export * from 'entry'",
    barrel: "export { Toggle as Switch } from 'index'",
    index: "import * as All from 'parts'; export { All as Toggle }",
    parts: "export { default as Root } from 'root'",
    root: 'export default () => <button/>',
  });
  assert.deepEqual(await lookup('App', 'entry', 'Switch', 'Root'), { module: 'parts', name: 'Root' });
  assert.equal(await lookup('App', 'entry', 'Switch', 'Missing'), undefined);
});

test('an ambiguous, shadowed or type-only export does not authorize a namespace member', async () => {
  const lookup = resolver({
    a: "export * as Switch from 'parts'",
    b: "export * as Switch from 'other'",
    parts: 'export function Root() {}',
    other: 'export class Root {}',
    ambiguous: "export * from 'a'; export * from 'b'",
    explicit: "export * from 'a'; export const Switch = { Root: 'marquee' }",
    types: "export type * as Switch from 'parts'",
  });
  for (const entry of ['ambiguous', 'explicit', 'types']) {
    assert.equal(await lookup('App', entry, 'Switch', 'Root'), undefined, entry);
  }
});

test('JSX consults the resolved barrel, tracks its changes and retains lexical scope checks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'react-namespaces-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const put = (name: string, code: string) => writeFileSync(join(root, name + '.tsx'), code);
  const check = async (jsx: string) => {
    const source = "import {Switch as Toggle} from 'alias'; " + jsx;
    const checks = reactChecks(root, 'android');
    const map = {
      version: 3,
      sources: ['App.tsx'],
      sourcesContent: [source],
      names: [],
      mappings: 'AAAA' + ',CAAC'.repeat(source.length - 1),
    };
    const context = {
      resolve(specifier: string) {
        return { id: join(root, specifier + '.tsx') };
      },
    };
    await checks.plugin.generateBundle.call(
      context,
      { dir: root },
      { 'app.js': { type: 'chunk', fileName: 'app.js', code: source, map } },
    );
    return checks.errors.map((e) => e.id);
  };
  const app = 'export function App() {return <Toggle.Root/>}';
  put('alias', "export * as Switch from 'parts'");
  put('parts', "import {forwardRef} from 'react'; const Root = forwardRef(() => <button/>); export { Root };");
  assert.deepEqual(await check(app), []);
  assert.deepEqual(await check('const X = Toggle.Root; export function App() {return <X/>}'), []);
  assert.deepEqual(await check('export function App({Toggle}) {return <Toggle.Root/>}'), ['react-element']);
  assert.deepEqual(await check('export function App({name}) {const X = Toggle[name]; return <X/>}'), ['react-element']);
  assert.deepEqual(await check('export function App() {return <Toggle.Missing/>}'), ['react-element']);
  put('parts', "export const Root = 'marquee'");
  assert.deepEqual(await check(app), ['react-element']);
  put('parts', 'export const Root = makeUnknownTag()');
  assert.deepEqual(await check(app), ['react-element']);
  put('alias', 'export const Switch = {Root: () => null}');
  assert.deepEqual(await check(app), ['react-element']);
});
