import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { entryComponent, exportsComponent } from './entry-component.ts';

test('finds an App or default export', () => {
  for (const source of [
    'export function App() @{ <view /> }',
    'export const App = memo(Home);',
    'export default function Home() {}',
    'const Home = 1;\nexport { Home as App, Other };',
    'export { Home as default };',
    '  export async function App() {}',
  ])
    assert.equal(exportsComponent(source), true, source);
});

test('does not take another export, a type or a comment for the component', () => {
  for (const source of [
    'export function Home() {}',
    'export function Application() {}',
    'export type App = string;',
    'export { App as Home };',
    '// export default Home\nexport const Home = 1;',
    '/*\nexport default Home;\n*/\nexport const Home = 1;',
    "export * from './screens';",
  ])
    assert.equal(exportsComponent(source), false, source);
});

test('only a file without either falls back to its first function', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-entry-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'App.tsrx');
  writeFileSync(file, 'export function App() {}\nexport function Later() {}');
  assert.equal(entryComponent('mod', file, ['App', 'default']), 'mod.App ?? mod.default');
  writeFileSync(file, 'export function Home() {}');
  assert.match(
    entryComponent('mod', file, ['default', 'App']),
    /^mod\.default \?\? mod\.App \?\? Object\.values\(mod\)/,
  );
});
