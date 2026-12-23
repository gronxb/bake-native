// Octane style objects are followed to their properties, as React's are (#626).
import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { refineLine } from '../src/fail-closed/escape-hatch.ts';
import { markupIssues } from '../src/fail-closed/markup.ts';
import { bindings } from '../src/fail-closed/source-bindings.ts';

const CONSTANTS = `const styles = { a: { userSelect: 'none' }, b: { width: 3 } };
const base = { userSelect: 'none' };
const nested = { ...base, width: 1 };
const name = 'userSelect';
const make = (n) => ({ userSelect: 'none', padding: n });
const made = StyleSheet$1.create({ a: { userSelect: 'none' } });
let changing = { userSelect: 'none' };
changing = { width: 1 };
`;
/** The bundler writes a file's own constants as `var`. */
const BUNDLED = CONSTANTS.replace(/^(const|let) /gm, 'var ');

/** What the check finds for one style, on an element and on a component: `<line text>`, css. */
function findings(style: string, constants = [CONSTANTS, BUNDLED]) {
  const [first, ...rest] = constants.flatMap((declared) =>
    [
      `const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
const App = (props, on, size) => universalValue(plan, [${style}]);
App();`,
      `const plan = universalPlan('native', { kind: 'host', type: 'bake-container', propsSlot: 0 });
const App = (props, on, size) => universalValue(plan, [universalProps([['set', 'style', ${style}]])]);
App();`,
    ].map((body) => {
      const code = declared + body;
      const { issues, styles } = markupIssues(parseAst(code), 'ios', { code });
      return {
        issues: issues
          .filter((i: any) => i.id.startsWith('inline-style'))
          .map((i: any) => code.slice(i.start).split(/[,}]/)[0]!.trim()),
        css: styles.map((s: any) => s.css),
      };
    }),
  );
  for (const other of rest) assert.deepEqual(other, first);
  return first!;
}

const REFUSED = "userSelect: 'none'";

describe('Octane style objects', () => {
  for (const [title, style] of [
    ['a member', 'styles.a'],
    ['a member by its quoted key', "styles['a']"],
    ['a constant', 'base'],
    ['a spread', '{ ...base }'],
    ['a spread of a spread', '{ ...nested }'],
    ['a spread of a member', '{ width: 1, ...styles.a }'],
    ['one side of a choice', 'on ? styles.a : styles.b'],
    ['an optional spread', '{ ...(on && base) }'],
    ['an item of an array', '[styles.b, styles.a]'],
    ['StyleSheet.create', 'made.a'],
    ['StyleSheet.flatten', 'StyleSheet$1.flatten([styles.b, base])'],
    ['a getter', '() => styles.a'],
  ]) {
    test(`${title}: refused at the property`, () => {
      const { issues, css } = findings(style!);
      assert.deepEqual(issues, [REFUSED]);
      assert.ok(
        css.some((c: string) => c.includes('user-select: none')),
        css.join(),
      );
    });
  }

  test('a computed key with a constant name is refused', () => {
    const { issues, css } = findings("{ [name]: 'none' }");
    assert.deepEqual(issues, ["[name]: 'none'"]);
    assert.deepEqual(css, ['x { user-select: none }']);
  });

  test('the line is that of the property, also with the element further down', () => {
    const code = `const styles = { a: { userSelect: 'none' } };
const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0], ['id', 1]] });
universalValue(plan, [styles.a, 'x']);`;
    const source = "const styles = { a: { userSelect: 'none' } };\n\n<bake-container\n  style={styles.a} />";
    const { issues } = markupIssues(parseAst(code), 'ios', { code });
    const found = issues.filter((i: any) => i.id === 'inline-style-property');
    assert.deepEqual(
      found.map((i: any) => refineLine(source, code.slice(0, i.start).split('\n').length, i)),
      [1],
    );
  });

  test('a supported style passes', () => {
    assert.deepEqual(findings('styles.b'), { issues: [], css: ['x { width: 3px }'] });
  });

  test('what the source does not show is left alone', () => {
    for (const style of [
      'make(3)',
      'props.style',
      'changing',
      'styles[size]',
      '{ ...props.style }',
      "{ [size]: 'none' }",
    ]) {
      assert.deepEqual(findings(style), { issues: [], css: [] }, style);
    }
  });

  test('a `var` is followed only when it gets one value', () => {
    const follows = (declared: string) => findings('one', [declared]).issues.length > 0;
    assert.ok(follows("var one = { userSelect: 'none' };\n"));
    assert.ok(
      follows("var one; function init() { one = { userSelect: 'none' }; }\n"),
      'a module the bundler starts later',
    );
    for (const declared of [
      "var one = { userSelect: 'none' }; one = {};\n",
      "var one = { userSelect: 'none' }; function set(v) { one = v; }\n",
      "var one = { userSelect: 'none' }; ({ one } = {});\n",
      "var one = { userSelect: 'none' }; for (one of []);\n",
      "var one = { userSelect: 'none' }; var one = {};\n",
      "var one = { userSelect: 'none' }; one ||= {};\n",
    ])
      assert.ok(!follows(declared), declared);
    assert.ok(follows("var one = { userSelect: 'none' }; function other(one) { one = {}; }\n"), 'another variable');
  });

  test('in source code, which React checks, a `var` is not followed', () => {
    const program = parseAst("var one = 'div'; const two = 'div';");
    assert.deepEqual([...bindings(program).values.keys()], ['two']);
    assert.deepEqual([...bindings(program, { bundled: true }).values.keys()], ['one', 'two']);
  });

  test('a name in an inner scope hides the constant', () => {
    const code = `${CONSTANTS}const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
const App = (base) => universalValue(plan, [base]);
App();`;
    const { issues, styles } = markupIssues(parseAst(code), 'ios', { code });
    assert.deepEqual([issues, styles], [[], []]);
  });

  test('a value only known at run time is passed on as unknown', () => {
    assert.deepEqual(findings('{ width: size, height: 3 }').css, ['x { width: var(--bake-computed); height: 3px }']);
    assert.deepEqual(findings("{ color: on ? 'red' : size }").css, ['x { color: red; color: var(--bake-computed) }']);
  });
});
