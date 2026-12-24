// pnpm exec vitest run packages/octane/src/template-blocks.test.ts
// Octane compiles the body of every template block to a host plan of its own. The build checks
// have to judge that plan by the elements the block stands in, on native and on the web (the web
// build checks the same native plans).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { markupIssues } from '../../compiler/src/fail-closed/markup.ts';
import { lowerViews } from '../compiler/lower-views.ts';
import { compileNative } from '../test/native-templates.ts';

const TARGETS = ['ios', 'android', 'macos', 'windows', 'web'];
const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');

/** The `id subject` of each finding in the native plans of `source`. */
function check(source: string, target: string): string[] {
  const id = '/app/src/App.tsrx';
  let { code } = compileNative(lowerViews(source, id, 'native')?.code ?? source, id);
  // The bundler links Octane's import aliases to the exported names.
  for (const [, name, alias] of code.matchAll(/(\w+) as (__octane\w+)/g)) {
    code = code.replace(new RegExp(`\\b${alias}\\b`, 'g'), name);
  }
  return markupIssues(parseAst(code), target, { code, postcss }).issues.map((i) => `${i.id} ${i.subject}`);
}

/** The findings of an app whose root renders `markup`. */
function findings(markup: string, target: string): string[] {
  return check(
    `import { View, Text } from '@bake-native/octane';
function Wrap({ children, icon }) @{ <>{children}{icon}</> }
export function App({ on, kind, items }) @{ <>${markup}</> }`,
    target,
  );
}

// `BODY` stands for the block's content.
const BLOCKS: Record<string, string> = {
  '@for': '@for (const n of items; key n) { BODY }',
  '@for with a local': '@for (const n of items; key n) { const w = n * 2; BODY }',
  '@empty': '@for (const n of items; key n) { <Wrap /> } @empty { BODY }',
  '@if': '@if (on) { BODY }',
  '@else': '@if (on) { <Wrap /> } @else if (kind) { BODY } @else { BODY }',
  '@switch': "@switch (kind) { @case 'a': { BODY } @default: { BODY } }",
  '@try': '@try { BODY } @pending { BODY } @catch (e) { BODY }',
  'a conditional expression': '{on ? BODY : null}',
  'a logical expression': '{on && BODY}',
  'an array map': '{items.map((n) => BODY)}',
  'blocks in blocks': '@for (const n of items; key n) { @if (on) { @for (const m of items; key m) { BODY } } }',
};

describe('template blocks', () => {
  for (const [name, block] of Object.entries(BLOCKS)) {
    const inBlock = (body: string) => block.replaceAll('BODY', body);
    for (const target of TARGETS) {
      test(`${target}: a shape in ${name} belongs to the <svg> around the block`, () => {
        const shape = inBlock('<rect width="1" height="1" />');
        assert.deepEqual(findings(`<svg viewBox="0 0 9 9">${shape}</svg>`, target), []);
        assert.deepEqual(findings(`<svg viewBox="0 0 9 9"><g>${shape}</g></svg>`, target), []);
      });
    }

    // Octane does not scope a component's <style> into a callback, so no rule reaches that shape.
    if (name === 'an array map') continue;
    test(`CSS that SVG does not draw is refused on a shape in ${name}`, () => {
      const shape = inBlock('<rect class="dot" width="1" height="1" />');
      const found = findings(`<svg>${shape}</svg><style>.dot { transform: rotate(5deg); }</style>`, 'ios');
      assert.deepEqual([...new Set(found)], ['svg-css transform']);
    });
  }

  test('a shape passed to a component inside <svg> belongs to that <svg>', () => {
    for (const target of TARGETS) {
      assert.deepEqual(findings('<svg><Wrap><rect width="1" height="1" /></Wrap></svg>', target), []);
      assert.deepEqual(findings('<svg><Wrap icon={<rect width="1" height="1" />} /></svg>', target), []);
    }
  });

  test('a shape in a block outside <svg> is refused', () => {
    for (const target of TARGETS) {
      for (const block of Object.values(BLOCKS)) {
        const shape = block.replaceAll('BODY', '<rect width="1" height="1" />');
        assert.throws(() => findings(`<View>${shape}</View>`, target), /element-svg-context/);
      }
    }
  });

  test('a row style from a local record is checked on a shape in a compact @for', () => {
    const source = `export function App() @{
      const rows = [{ id: 1, style: { transform: 'rotate(5deg)' } }];
      <svg>@for (const row of rows; key row.id) { <rect style={row.style} /> }</svg>
    }`;
    assert.deepEqual(check(source, 'ios'), ['svg-css transform']);
  });
});
