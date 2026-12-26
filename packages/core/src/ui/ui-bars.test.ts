// The header and tab bar of web, macOS and Windows have one definition in ui.css, outside both
// `@supports` blocks. A block may hold only what its side alone needs, and each such rule is listed here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

type Side = 'native' | 'web' | 'shared';
type Rule = { side: Side; dark: boolean; selectors: string[]; declarations: string[] };

const SIDES: Record<string, Side> = {
  '@supports (-bake-native: true)': 'native',
  '@supports not (-bake-native: true)': 'web',
};
const BAR = /\.bake-ui-(?:header|tab|badge)/;

/** The style rules of a stylesheet, each with the `@supports` side it is in. */
function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const open: string[] = [];
  let text = '';
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (char === '{') {
      open.push(text.trim());
      text = '';
    } else if (char === '}') {
      const prelude = open.pop()!;
      if (!prelude.startsWith('@')) {
        rules.push({
          side: open.map((at) => SIDES[at]).find(Boolean) ?? 'shared',
          dark: open.includes('@media (prefers-color-scheme: dark)'),
          selectors: prelude.split(/,(?![^(]*\))/).map((selector) => selector.trim()),
          declarations: text
            .split(';')
            .map((declaration) => declaration.trim())
            .filter(Boolean),
        });
      }
      text = '';
    } else text += char;
  }
  assert.deepEqual(open, []);
  return rules;
}

const barRules = (css: string) => rulesOf(css).filter((rule) => rule.selectors.some((selector) => BAR.test(selector)));
/** What the two blocks say about the bars, one line per declaration. */
const differences = (css: string) =>
  barRules(css)
    .filter((rule) => rule.side !== 'shared')
    .flatMap((rule) =>
      rule.declarations.map((declaration) => `${rule.side}: ${rule.selectors.join(', ')} { ${declaration} }`),
    );

const css = readFileSync(new URL('./ui.css', import.meta.url), 'utf8');

const ALLOWED = [
  // React's bake-text has a font of its own (primitives.css); the web's span and div inherit the bar's.
  'native: :where(.bake-ui-header, .bake-ui-tabbar) bake-text { font-family: inherit }',
  'native: :where(.bake-ui-header, .bake-ui-tabbar) bake-text { font-size: inherit }',
  'native: :where(.bake-ui-header, .bake-ui-tabbar) bake-text { white-space: inherit }',
  // Safari before 18 knows only the prefixed name.
  'web: :where(.bake-ui-header) { -webkit-backdrop-filter: blur(20px) }',
  'web: :where(.bake-ui-header.bake-ui-header-transparent) { -webkit-backdrop-filter: none }',
  // A browser gives a button a font of its own.
  'web: button:where(.bake-ui-header-item) { font: inherit }',
];

test('the header and tab bar have one definition, and each side adds only the listed rules', () => {
  assert.deepEqual(differences(css), ALLOWED);
});

test('a bar size added to one side only is found, also inside a media query', () => {
  for (const [at, side] of Object.entries(SIDES)) {
    assert.deepEqual(differences(`${css}\n${at} { .bake-ui-tab-label { font-size: 12px; } }`), [
      ...ALLOWED,
      `${side}: .bake-ui-tab-label { font-size: 12px }`,
    ]);
    assert.deepEqual(
      differences(`${css}\n${at} { @media (prefers-color-scheme: dark) { .bake-ui-badge { color: red } } }`),
      [...ALLOWED, `${side}: .bake-ui-badge { color: red }`],
    );
  }
});

test('a shared rule has no weight, or that of the one element whose default it replaces', () => {
  for (const { side, selectors, declarations } of barRules(css)) {
    if (side !== 'shared') continue;
    const [plain, element, ...more] = selectors;
    assert.match(plain, /^:where\([^()]+\)$/);
    assert.deepEqual(more, []);
    // controls.css styles every plain button, and React's primitives.css sets the size of every Text.
    const wanted =
      plain.startsWith(':where(.bake-ui-header-item') && !plain.includes('-icon-svg')
        ? `button${plain}`
        : declarations.some((declaration) => declaration.startsWith('font-size:')) && plain !== ':where(.bake-ui-tab)'
          ? `bake-text${plain}`
          : undefined;
    assert.equal(element, wanted, plain);
  }
});

test('a transparent header has no background, no blur and no border, in the light and in the dark', () => {
  const looks = (classes: string[], side: Side, dark: boolean) => {
    const look: Record<string, string> = {};
    // No shared rule has more weight than another (the test above), so the last one wins.
    for (const rule of barRules(css)) {
      if ((rule.side !== 'shared' && rule.side !== side) || (rule.dark && !dark)) continue;
      const own = rule.selectors.some((selector) => {
        const compound = /^:where\(((?:\.[\w-]+)+)\)$/.exec(selector)?.[1];
        return compound
          ?.slice(1)
          .split('.')
          .every((name) => classes.includes(name));
      });
      if (!own) continue;
      for (const declaration of rule.declarations) {
        const [name, value] = declaration.split(/:\s*/);
        if (name === 'border-bottom') look['border-bottom-width'] = value.split(' ')[0];
        else look[name] = value;
      }
    }
    return [look['background-color'], look['backdrop-filter'], look['border-bottom-width']];
  };
  const header = ['bake-ui-header'];
  const transparent = [...header, 'bake-ui-header-transparent'];
  for (const side of ['native', 'web'] as const) {
    assert.deepEqual(looks(header, side, false), ['rgba(249, 249, 249, 0.85)', 'blur(20px)', '1px']);
    assert.deepEqual(looks(header, side, true), ['rgba(28, 28, 30, 0.85)', 'blur(20px)', '1px']);
    for (const dark of [false, true])
      assert.deepEqual(looks(transparent, side, dark), ['transparent', 'none', '0'], `${side} dark=${dark}`);
  }
});
