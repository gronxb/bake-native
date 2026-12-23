import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { viewUses, type BundleChunk } from '../src/fail-closed/view-uses.ts';

// `//# file` lines split the bundle into source files, as a source map would.
const chunk = (file: string, code: string): BundleChunk => ({
  file,
  code,
  program: parseAst(code),
  sourceOf: (offset) => [...code.slice(0, offset).matchAll(/\/\/# (\S+)/g)].at(-1)?.[1] ?? '',
});
const uses = (chunks: BundleChunk[], ...views: string[]) =>
  viewUses(chunks, new Set(views)).map(({ view, chunk, start }) => `${view}@${chunk.file}#${chunk.sourceOf(start)}`);

const views = `//# native/swatch.ts
const Swatch = defineCustomView({ name: "Swatch", props: ["text"] });
//# native/dial.ts
const Dial = defineCustomView({ name: "Dial" });
`;

test('every use of a named view is found, and a view that is never shown has none', () => {
  const app = chunk('app.js', `${views}//# App.tsx\nmount(jsx(Swatch, {}), jsx(Swatch, {}));`);
  assert.deepEqual(uses([app], 'Swatch', 'Dial'), ['Swatch@app.js#App.tsx', 'Swatch@app.js#App.tsx']);
  assert.deepEqual(uses([app], 'Dial'), []);
  assert.deepEqual(uses([app]), []);
});

test('a use in another chunk is found through ES imports, by the exported name', () => {
  const shared = chunk('assets/shared.js', `${views}export { Swatch as t, Dial as n };`);
  const screen = (code: string) => chunk('assets/screen.js', `//# Screen.tsx\n${code}`);
  assert.deepEqual(
    uses([shared, screen('import { t as Swatch } from "./shared.js";\nmount(Swatch);')], 'Swatch', 'Dial'),
    ['Swatch@assets/screen.js#Screen.tsx'],
  );
  assert.deepEqual(uses([shared, screen('import { t as Swatch } from "./shared.js";')], 'Swatch', 'Dial'), []);
  assert.deepEqual(uses([shared, screen('import { t } from "./other.js";\nmount(t);')], 'Swatch'), []);
});

test('two chunks can each show the view', () => {
  const shared = chunk('shared.js', `${views}export { Swatch };`);
  const screen = (file: string) => chunk(file, `//# ${file}x\nimport { Swatch } from "./shared.js";\nmount(Swatch);`);
  assert.deepEqual(uses([shared, screen('a.js'), screen('b.js')], 'Swatch'), [
    'Swatch@a.js#a.jsx',
    'Swatch@b.js#b.jsx',
  ]);
});
