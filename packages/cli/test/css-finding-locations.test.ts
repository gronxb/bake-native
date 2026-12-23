// The line to paste into css.webOnly is printed only where css.webOnly works: for CSS a build step generated (#574).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test, vi } from 'vitest';
import { loweredLocations } from '../src/build-checks.ts';
import { checkStyles } from '../src/build-sources.ts';

// The rule names an entry for every finding: it does not know which CSS css.webOnly reaches.
vi.mock('../src/build-checks.ts', async (original) => ({
  ...(await original<typeof import('../src/build-checks.ts')>()),
  lintCSS: ({ sources }: any) =>
    sources
      .filter((s: any) => s.css.includes('brightness'))
      .map((s: any) => ({
        id: 'css-filter-function',
        kind: 'value',
        file: s.file,
        line: s.line,
        column: 1,
        message: 'Refused.',
        webOnly: '--tw-brightness',
      })),
}));

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');
const OWN = '.dim { filter: brightness(0.95); }';
const GENERATED = '.brightness-95 { --tw-brightness: brightness(95%); }';

/** Where `loweredLocations` puts a finding in the second line of a bundled stylesheet. */
function locate(finding: object, written: string, bundled: string) {
  const file = 'src/styles.css';
  const where = loweredLocations(
    {
      sources: [{ file, line: 1, css: `@import "tailwindcss";\n${written}` }],
      bundled: new Map([[file, `\n${bundled}`]]),
    },
    [],
    process.cwd(),
  );
  return where({ id: 'css-filter-function', kind: 'value', file, line: 2, column: 1, message: 'Refused.', ...finding });
}

describe('the css.webOnly line of a finding', () => {
  test('generated CSS: the entry the rule names is printed as the line to add', () => {
    const found = locate({ selector: '.brightness-95', webOnly: '--tw-brightness' }, '@tailwind utilities;', GENERATED);
    assert.equal(
      found.message,
      "Refused. The class `brightness-95` generates this CSS (src/styles.css). To leave it out on the native targets that cannot draw it, add this line to css.webOnly in bake.config.ts: `'--tw-brightness',`",
    );
    assert.ok(!('webOnly' in found));
  });

  test('generated CSS without an entry: the message says what can be listed', () => {
    const found = locate({ selector: '.brightness-95' }, '@tailwind utilities;', GENERATED);
    assert.match(found.message, /list the property or the declaration under css\.webOnly in bake\.config\.ts\.$/);
  });

  test("a rule in the app's own CSS file: its own line, and no line to paste", () => {
    const found = locate({ selector: '.dim', webOnly: 'filter' }, OWN, OWN);
    assert.deepEqual(found, {
      id: 'css-filter-function',
      kind: 'value',
      file: 'src/styles.css',
      line: 2,
      column: 1,
      message: 'Refused.',
    });
  });

  for (const [title, css] of [
    ['a plain stylesheet', '.a { color: red; }'],
    ['a stylesheet that is lowered', '@layer base { .a { color: red; } }'],
  ])
    test(`an inline style beside ${title}: no line to paste`, () => {
      const errors: any[] = [];
      const file = 'src/styles.css';
      const styles: any = { sources: [{ file, line: 1, css }], bundled: new Map([[file, css]]), baseline: undefined };
      const inline = [{ file: 'src/App.tsx', line: 4, css: 'x { filter: brightness(0.95) }' }];
      checkStyles({ root: process.cwd() }, 'ios', postcss, styles, inline as any, css!, [], errors);
      assert.deepEqual(errors, [
        { id: 'css-filter-function', kind: 'value', file: 'src/App.tsx', line: 4, column: 1, message: 'Refused.' },
      ]);
    });
});
