// The line to paste into css.webOnly is printed only where css.webOnly works: for CSS a build step
// generated and for CSS of a package (#574).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'vitest';
import { checkStylesheets, type OutsideCss } from '../src/css/check.ts';
import { lowerCss } from '../src/css/lower.ts';
import { markSource } from '../src/css/utils.ts';

const postcss = createRequire(import.meta.resolve('vite'))('postcss');
const OWN = '.dim { filter: brightness(0.95); }';
const GENERATED = '.brightness-95 { --tw-brightness: brightness(95%); }';
const TAILWIND = '@tailwind utilities;';
const LEAVE_OUT = 'To leave it out on the native targets that cannot draw it,';
const ADD = `${LEAVE_OUT} add this line to css.webOnly in bake.config.ts: \`'--tw-brightness',\``;

/** What is reported for a stylesheet: `written` in its file, `css` once bundled. */
function check(css: string, more: { written?: string; path?: string; webOnly?: string; outside?: OutsideCss[] }) {
  const { written = css, path = 'src/styles.css', webOnly, outside = [] } = more;
  // The rule names an entry for every finding: it does not know which CSS css.webOnly reaches.
  const lint = (sources: OutsideCss[]) =>
    sources
      .filter((s) => s.css.includes('brightness'))
      .map((s) => {
        const before = s.css.slice(0, s.css.search(/[^{ ]*: brightness/)).split('\n');
        const at = { line: s.line + before.length - 1, column: before.at(-1)!.length + 1 };
        const rule = { id: 'css-filter-function', kind: 'value', message: 'Refused.' };
        return { ...rule, file: s.file, ...at, ...(webOnly && { webOnly }) };
      });
  const { findings } = checkStylesheets({
    postcss,
    marked: markSource(path, css),
    sheets: [{ name: path, path, css }],
    outside,
    lower: (text) => lowerCss(postcss, text, { lint: (t) => lint([{ file: 'app.css', line: 1, css: t }]) }) as any,
    lint,
    read: () => written,
    display: (p) => p,
    use: () => null,
  });
  return findings;
}

describe('the css.webOnly line of a finding', () => {
  test('generated CSS: the entry the rule names is printed as the line to add', () => {
    const [found, ...rest] = check(GENERATED, { written: TAILWIND, webOnly: '--tw-brightness' });
    assert.equal(
      found.message,
      `Refused. The class \`brightness-95\` generates this CSS (src/styles.css, line 1 after bundling). ${ADD}`,
    );
    assert.ok(!('webOnly' in found));
    assert.deepEqual(rest, []);
  });

  test('generated CSS without an entry: the message says what can be listed', () => {
    const [found] = check(GENERATED, { written: TAILWIND });
    assert.match(found.message, /list the property or the declaration under css\.webOnly in bake\.config\.ts\.$/);
  });

  test('the stylesheet of a package: its own line, and the line to add', () => {
    const path = 'node_modules/chips/chips.css';
    const [found] = check(GENERATED, { path, webOnly: '--tw-brightness' });
    assert.deepEqual(
      [found.file, found.line, found.message],
      [path, 1, `Refused. The rule \`.brightness-95\` sets it. ${ADD}`],
    );
    assert.ok(!('webOnly' in found));
  });

  test("a rule in the app's own CSS file: its own line, and no line to paste", () => {
    assert.deepEqual(check(`.a { color: red; }\n${OWN}`, { webOnly: 'filter' }), [
      { id: 'css-filter-function', kind: 'value', file: 'src/styles.css', line: 2, column: 8, message: 'Refused.' },
    ]);
  });

  for (const [title, css] of [
    ['a plain stylesheet', '.a { color: red; }'],
    ['a stylesheet that is lowered', '@layer base { .a { color: red; } }'],
  ])
    test(`an inline style beside ${title}: no line to paste`, () => {
      const outside = [{ file: 'src/App.tsx', line: 4, css: 'x { filter: brightness(0.95) }' }];
      assert.deepEqual(check(css!, { outside, webOnly: '--tw-brightness' }), [
        { id: 'css-filter-function', kind: 'value', file: 'src/App.tsx', line: 4, column: 5, message: 'Refused.' },
      ]);
    });

  test('a class that gives a variable its value is named, in a stylesheet and in a <style>', () => {
    const css = '.wide,\n.dark .dim { color: red; --tw-brightness: brightness(95%); }';
    const [found] = check(`.a { color: red; }\n${css}`, { webOnly: '--tw-brightness' });
    assert.deepEqual([found.line, found.message], [3, 'Refused. The rule `.wide, .dark .dim` sets it.']);
    const outside = [{ file: 'src/App.tsrx', line: 7, css }];
    const [scoped] = check('.a { color: red; }', { outside, webOnly: '--tw-brightness' });
    assert.deepEqual([scoped.line, scoped.message], [8, 'Refused. The rule `.wide, .dark .dim` sets it.']);
  });

  test('a variable set in :root or in a style attribute has no class to name', () => {
    const declared = '--tw-brightness: brightness(95%);';
    const [root] = check(`:root { ${declared} }`, { webOnly: '--tw-brightness' });
    assert.equal(root.message, 'Refused.');
    const outside = [{ file: 'src/App.tsx', line: 4, css: `x { ${declared} }` }];
    const [inline] = check('.a { color: red; }', { outside, webOnly: '--tw-brightness' });
    assert.equal(inline.message, 'Refused.');
  });
});
