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

  for (const [title, style] of [
    ['a member', 'one.a'],
    ['a spread', '{ ...one.a }'],
    ['a spread in a choice', '{ ...(on ? one.a : one.b) }'],
    ['an array', '[one.b, one.a]'],
    ['the same style twice in an array', '[one.a, one.a]'],
    ['StyleSheet.compose', 'StyleSheet$1.compose(one.b, one.a)'],
    ['both sides of a choice', 'on ? one.a : one.a'],
  ])
    test(`${title}: one fault is found once, also with several elements`, () => {
      const code = `var one = { a: { userSelect: 'none' }, b: { width: 3 } };
const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
const App = (on) => [universalValue(plan, [${style}]), universalValue(plan, [${style}]), universalValue(plan, [one.a])];
App();`;
      const { issues, styles } = markupIssues(parseAst(code), 'ios', { code });
      const at = code.indexOf("userSelect: 'none'");
      assert.deepEqual(
        issues.map((i: any) => [i.id, i.start]),
        [['inline-style-property', at]],
      );
      const refused = styles.filter((s: any) => s.css.includes('user-select'));
      assert.deepEqual(refused, [{ css: 'x { user-select: none }', start: at - 2 }]);
    });

  test('a property set to undefined or null sets nothing', () => {
    for (const nothing of ['undefined', 'void 0', 'null', 'on ? undefined : null']) {
      const none = { issues: [], css: [] };
      assert.deepEqual(findings(`{ userSelect: ${nothing} }`), none, nothing);
      assert.deepEqual(findings('one', [`var one = { userSelect: ${nothing} };\n`]), none, nothing);
    }
    assert.deepEqual(findings("{ userSelect: on ? 'none' : undefined }").css, ['x { user-select: none }']);
  });

  test('a field assigned later: its first value is checked, the later one is not', () => {
    const check = (declared: string, style = 'one.a') => findings(style, [`var one = ${declared}\n`]);
    const none = { issues: [], css: [] };
    assert.deepEqual(check("{ a: { userSelect: 'none' } }; one.a = { width: 1 };").issues, [REFUSED]);
    // No first value: nothing is known about it, and nothing is refused.
    assert.deepEqual(check("{}; one.a = { userSelect: 'none' };"), none);
    assert.deepEqual(check('{ a: undefined }; one.a = { width: 1 };'), none);
    assert.deepEqual(check('{ a: null }; Object.assign(one, { a: { width: 1 } });'), none);
    assert.deepEqual(check('{ userSelect: undefined }; one.width = 1;', 'one'), none);
    assert.deepEqual(check('{ width: 1 }; one.height = size;', 'one'), { issues: [], css: ['x { width: 1px }'] });
  });

  test('the side of a choice for another platform is not checked', () => {
    // As the bundle holds BakeNative's `Platform`, and as the dev build leaves `import.meta.env.BAKE_TARGET`.
    const declared = [
      "var Platform = { get OS() { return detectOs(); }, isTV: false };\nvar isWeb = Platform.OS === 'web';\n",
      "const Platform$1 = { get OS() { return detectOs(); } };\nconst isWeb = !('ios' !== 'web');\n",
    ];
    const web = "{ userSelect: 'none' }";
    for (const [i, on] of ["Platform.OS === 'web'", "Platform$1.OS === 'web'"].entries()) {
      const check = (style: string, named = '{}') => findings(style, [`${declared[i]}var one = ${named};\n`]);
      const none = { issues: [], css: [] };
      for (const test of [on, 'isWeb', "import.meta.env.BAKE_TARGET === 'web'"]) {
        for (const side of [`${test} ? ${web} : {}`, `{ ...(${test} ? ${web} : {}) }`, `{ ...(${test} && ${web}) }`]) {
          assert.deepEqual(check(side), none, side);
          assert.deepEqual(check('one', side), none, side);
          assert.deepEqual(check('one.a', `{ a: ${side} }`), none, side);
          assert.deepEqual(check('{ ...one.a }', `{ a: ${side} }`), none, side);
        }
        assert.deepEqual(check(`{ width: ${test} ? 'fit-content' : 3 }`).css, ['x { width: 3px }'], test);
        // The side this target runs, also behind `||`.
        assert.deepEqual(check('one.a', `{ a: ${test} ? {} : ${web} }`).issues, [REFUSED], test);
        assert.deepEqual(check(`{ ...(${test} || ${web}) }`).issues, [REFUSED], test);
      }
      // Both sides when the source does not decide.
      assert.deepEqual(check('one.a', `{ a: on ? ${web} : {} }`).issues, [REFUSED]);
    }
    // An app's own object of that name is not BakeNative's.
    const own = [`var Platform = { OS: read() }; var one = ${web};\n`];
    assert.deepEqual(findings("Platform.OS === 'web' ? one : {}", own).issues, [REFUSED]);
  });

  test('macOS is `mac` in `BAKE_TARGET` and `macos` in `Platform.OS`', () => {
    const checked = (test: string) => {
      const code = `var Platform = { get OS() { return detectOs(); } };
var plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
universalValue(plan, [${test} ? { userSelect: 'none' } : {}]);`;
      return markupIssues(parseAst(code), 'mac', { code }).issues.length > 0;
    };
    assert.ok(checked("Platform.OS === 'macos'"));
    assert.ok(checked("import.meta.env.BAKE_TARGET === 'mac'"));
    assert.ok(!checked("Platform.OS === 'mac'"));
  });

  test('a field set more than once: the last value counts', () => {
    const X = "{ userSelect: 'none' }";
    const refused = (object: string, more = '') =>
      findings('one.a', [`var one = ${object};\n${more}`]).issues.includes(REFUSED);
    assert.ok(!refused(`{ a: ${X}, a: { width: 1 } }`));
    assert.ok(refused(`{ a: { width: 1 }, a: ${X} }`));
    // A spread after the field sets it too.
    assert.ok(!refused(`{ a: ${X}, ...two }`, 'var two = { a: { width: 1 } };\n'));
    assert.ok(refused(`{ a: { width: 1 }, ...two }`, `var two = { a: ${X} };\n`));
    assert.ok(refused('{ ...two }', `var two = { a: ${X} };\n`));
    assert.ok(refused(`{ a: ${X}, ...two }`, 'var two = { b: { width: 1 } };\n'), 'another field');
    assert.ok(refused(`{ a: ${X}, ...(on && two) }`, 'var two = { a: { width: 1 } };\n'), 'perhaps not spread');
    assert.ok(refused(`{ a: ${X}, ...three }`, 'var two = { a: {} }; var three = on && two;\n'), 'by name');
    assert.ok(refused(`{ a: ${X}, ...(on ? two : {}) }`, 'var two = { a: { width: 1 } };\n'), 'one side');
    // What the source cannot show may set the field, unless the field stands after it.
    for (const unknown of ['...props', '...read()', '...(on ? props : {})', '[size]: {}', 'get a() { return {}; }']) {
      assert.ok(!refused(`{ a: ${X}, ${unknown} }`), unknown);
      assert.ok(refused(`{ ${unknown}, a: ${X} }`), unknown);
    }
    assert.ok(!refused('{ a: { width: 1 }, ...one }'), 'an object that spreads itself');
    const chain = Array.from({ length: 40 }, (_, i) => `var v${i + 1} = { ...v${i}, ...(on && v${i}) };\n`).join('');
    assert.ok(refused('{ ...v40 }', `var v0 = { a: ${X} };\n${chain}`), 'each object is read once');
  });

  test('a value is visited once, however many choices lead to it', () => {
    const chain = Array.from({ length: 40 }, (_, i) => `var v${i + 1} = on ? v${i} : v${i};\n`).join('');
    const { issues, css } = findings('v40', [`var v0 = { userSelect: 'none' };\n${chain}`]);
    assert.deepEqual([issues, css], [[REFUSED], ['x { user-select: none }']]);
  });

  test('a value that refers to itself ends', () => {
    assert.deepEqual(
      findings('one', ["var one = on ? two : { userSelect: 'none' }; var two = on ? one : {};\n"]).issues,
      [REFUSED],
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
    const followed = (scope: any) => ['one', 'two'].filter((name) => scope.values.has(name));
    assert.deepEqual(followed(bindings(program)), ['two']);
    assert.deepEqual(followed(bindings(program, { bundled: true })), ['one', 'two']);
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

/** The `style` prop of a component of the app: its elements get it as a value the build cannot follow. */
describe('the style of an Octane component', () => {
  const check = (style: string, target = 'ios', component = 'Card', prop = 'style') => {
    const code = `${CONSTANTS}const Card = defineUniversalComponent('native', function Card(props) { return props; });
const App = (props, on, size) => universalValue(plan, [universalComponent('native', ${component}, universalProps([['set', '${prop}', ${style}]]))]);
App();`;
    const { issues, styles } = markupIssues(parseAst(code), target, { code });
    return {
      issues: issues.map((i: any) => [i.id, code.slice(i.start).split(/[,}]/)[0]!.trim()]),
      css: styles.map((s: any) => s.css),
      notes: [
        ...issues.map((i: any) =>
          i.message.endsWith('write a wrapper that passes it on as `style={props.look}` (inline-style-property).'),
        ),
        ...styles.map((s) => s.component),
      ],
    };
  };

  test('a component of another file or package is no exception', () => {
    for (const component of ['Imported', 'pkg.Card', 'pkg.Card.Root'])
      assert.deepEqual(check("{ userSelect: 'none' }", 'ios', component).issues, [['inline-style-property', REFUSED]]);
  });

  test('a finding says that the object is read as CSS, and another prop name leaves it to the component', () => {
    const { issues, notes } = check('{ cornerRadius: 4, width: 1 }');
    assert.deepEqual([issues.length, notes], [1, [true, true]]);
    assert.deepEqual(check('{ cornerRadius: 4, width: 1 }', 'ios', 'Card', 'look'), { issues: [], css: [], notes: [] });
  });

  test('a variable is read where the object uses it', () => {
    const { issues, css } = check("{ '--soft': 'blur(3px)', filter: 'var(--soft)' }");
    assert.deepEqual([issues, css], [[], ['x { --soft: blur(3px); filter: var(--soft) }']]);
  });

  test('an object is checked as on an element', () => {
    for (const style of [
      "{ width: 1, userSelect: 'none' }",
      'base',
      'styles.a',
      "on ? { userSelect: 'none' } : {}",
      '[styles.b, styles.a]',
      '{ ...props.style, ...base }',
    ]) {
      const { issues, css } = check(style);
      assert.deepEqual(issues, [['inline-style-property', REFUSED]], style);
      assert.ok(
        css.some((c: string) => c.includes('user-select: none')),
        style,
      );
    }
  });

  test('a value the build cannot know is passed on as unknown', () => {
    assert.deepEqual(check('{ filter: size }').issues, []);
    assert.deepEqual(check('{ filter: size }').css, ['x { filter: var(--bake-computed) }']);
    assert.deepEqual(check("{ filter: 'blur(3px)' }").css, ['x { filter: blur(3px) }']);
  });

  test('a container property is one error: the linter does not get it', () => {
    const { issues, css } = check("{ width: 40, containerType: 'inline-size' }");
    assert.deepEqual([issues, css], [[['inline-style-property', "containerType: 'inline-size'"]], ['x { width: 40px }']]);
  });

  test('a style the component gets from elsewhere is left to it', () => {
    for (const style of ['props.style', 'size', 'read()', "'width: 1px'", 'undefined'])
      assert.deepEqual(check(style), { issues: [], css: [], notes: [] }, style);
  });

  test('the web keeps its own styles', () => {
    assert.deepEqual(check("{ userSelect: 'none', filter: 'blur(3px)' }", 'web'), { issues: [], css: [], notes: [] });
  });
});
