import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { parseSync } from '@tsrx/oxc/parser';
import { cssBorderStyleWarnings, hasGlobalBorderStyleReset, jsBorderStyleWarnings } from './border-warnings.ts';

function parse(code: string, file = 'App.tsx') {
  const { program } = parseSync(file, code);
  assert.ok(program, 'expected valid AST');
  return program;
}

describe('cssBorderStyleWarnings', () => {
  test('warns when border-width or directional border-*-width is set without border-style', () => {
    const warnings = cssBorderStyleWarnings([
      {
        file: 'src/styles.css',
        line: 1,
        css: [
          '.card { width: 100px; border-width: 2px; border-color: red; }',
          '.divider { border-top-width: 1px; border-top-color: #ccc; }',
        ].join('\n'),
      },
    ]);
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0].id, 'border-width-without-style');
    assert.equal(warnings[0].subject, '.card');
    assert.equal(warnings[0].property, 'border-width');
    assert.equal(warnings[0].line, 1);
    assert.match(warnings[0].message, /border-style: solid/);

    assert.equal(warnings[1].subject, '.divider');
    assert.equal(warnings[1].property, 'border-top-width');
    assert.equal(warnings[1].line, 2);
  });

  test('stays silent when border-style, border shorthand, zero width, or universal Preflight reset is set', () => {
    assert.deepEqual(
      cssBorderStyleWarnings([
        {
          file: 'src/styles.css',
          line: 1,
          css: [
            '.explicit { border-width: 2px; border-style: solid; }',
            '.shorthand { border: 1px solid #e2e8f0; }',
            '.side { border-bottom-width: 1px; border-bottom-style: dashed; }',
            '.side-shorthand { border-bottom: 1px solid #000; border-bottom-width: 2px; }',
            '.zero { border-width: 0; border-top-width: 0px; }',
            '@keyframes pulse { from { border-width: 1px; } to { border-width: 2px; } }',
          ].join('\n'),
        },
      ]),
      [],
    );

    const preflightCss = '*, ::before, ::after { border-width: 0; border-style: solid; }\n.box { border-width: 2px; }';
    assert.equal(hasGlobalBorderStyleReset(preflightCss), true);
    assert.deepEqual(cssBorderStyleWarnings([{ file: 'src/app.css', line: 1, css: preflightCss }]), []);
  });

  test('stays silent in reactNativeCompat mode', () => {
    assert.deepEqual(
      cssBorderStyleWarnings([{ file: 'src/styles.css', line: 1, css: '.card { border-width: 2px; }' }], {
        reactNativeCompat: true,
      }),
      [],
    );
  });
});

describe('jsBorderStyleWarnings', () => {
  test('warns on JSX inline style and StyleSheet.create borderWidth without borderStyle', () => {
    const code = `
      const styles = StyleSheet.create({
        card: { borderWidth: 1, borderColor: '#e2e8f0' },
        good: { borderWidth: 1, borderStyle: 'solid', borderColor: '#e2e8f0' },
        zero: { borderWidth: 0 },
      });
      export function App() {
        return <View style={{ borderBottomWidth: 2, borderBottomColor: '#cbd5e1' }} />;
      }
    `;
    const warnings = jsBorderStyleWarnings(parse(code));
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0].subject, 'StyleSheet "card"');
    assert.equal(warnings[0].property, 'borderWidth');
    assert.match(warnings[0].message, /border-style: solid/);
    assert.equal(warnings[1].subject, '<View>');
    assert.equal(warnings[1].property, 'borderBottomWidth');
  });

  test('warns on compiled jsx() calls and stays silent when borderStyle is set or in reactNativeCompat mode', () => {
    const compiled = `
      export function App() {
        return jsx(View, { style: { borderWidth: 4, borderColor: 'red' } });
      }
    `;
    const warnings = jsBorderStyleWarnings(parse(compiled, 'App.js'));
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].subject, '<View>');

    assert.deepEqual(jsBorderStyleWarnings(parse(compiled, 'App.js'), { reactNativeCompat: true }), []);
    assert.deepEqual(jsBorderStyleWarnings(parse(compiled, 'App.js'), { globalBorderStyleReset: true }), []);

    const ok = `
      export function App() {
        return jsx(View, { style: { borderWidth: 4, borderStyle: 'solid' } });
      }
    `;
    assert.deepEqual(jsBorderStyleWarnings(parse(ok, 'App.js')), []);
  });
});
