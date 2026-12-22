// Octane style objects are followed to their properties, as React's are (#626).
import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { markupIssues } from '../src/fail-closed/markup.ts';

const CONSTANTS = `const styles = { a: { userSelect: 'none' }, b: { width: 3 } };
const base = { userSelect: 'none' };
const nested = { ...base, width: 1 };
const name = 'userSelect';
const make = (n) => ({ userSelect: 'none', padding: n });
const made = StyleSheet$1.create({ a: { userSelect: 'none' } });
let changing = { userSelect: 'none' };
`;

/** What the check finds for one style, on an element and on a component: `<line text>`, css. */
function findings(style: string, target = 'ios') {
  const both = [
    `const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
const App = (props, on, size) => universalValue(plan, [${style}]);
App();`,
    `const plan = universalPlan('native', { kind: 'host', type: 'bake-container', propsSlot: 0 });
const App = (props, on, size) => universalValue(plan, [universalProps([['set', 'style', ${style}]])]);
App();`,
  ].map((body) => {
    const code = CONSTANTS + body;
    const { issues, styles } = markupIssues(parseAst(code), target, { code });
    return {
      issues: issues
        .filter((i: any) => i.id.startsWith('inline-style'))
        .map((i: any) => code.slice(i.start).split(/[,}]/)[0]!.trim()),
      css: styles.map((s: any) => s.css),
    };
  });
  assert.deepEqual(both[0], both[1]);
  return both[0]!;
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
