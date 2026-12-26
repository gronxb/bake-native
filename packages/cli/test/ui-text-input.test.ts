// The look of the universal `TextInput` (controls.css and ui.css): no background, and the color and font of the
// place it is in, on web and native. A rule or a utility of the app wins over it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, build, newPage, open, openNative, read, RENDERERS, type Renderer, repo, TAILWIND } from './built-app.ts';

const LOOK = [
  'background-color',
  'color',
  'font-family',
  'font-size',
  'line-height',
  'padding-left',
  'border-top-width',
  'border-top-left-radius',
  'margin-left',
  'box-sizing',
];
const FIELD = '15px 20px 10px 1px 8px 0px border-box';
/** What the field shows in `.place`, and with the class `.chosen` of the app. */
const inPlace = (dark: boolean) =>
  `rgba(0, 0, 0, 0) ${dark ? 'rgb(242, 242, 247)' : 'rgb(28, 28, 30)'} Georgia ${FIELD}`;
const CHOSEN = 'rgb(1, 2, 3) rgb(4, 5, 6) Verdana 20px 30px 3px 2px 1px 7px content-box';
const RULES = `
:root { color-scheme: light dark; }
.place { color: #1c1c1e; font-family: Georgia; }
@media (prefers-color-scheme: dark) { .place { color: #f2f2f7; } }
.chosen {
  background-color: rgb(1, 2, 3); color: rgb(4, 5, 6); font-family: Verdana; font-size: 20px; line-height: 30px;
  padding: 3px; border: 2px solid red; border-radius: 1px; margin: 7px; box-sizing: content-box;
}
`;
const IDS = ['line', 'secret', 'notes', 'chosen', 'chosen-notes'];
const WANTED = Object.fromEntries(IDS.map((id) => [id, LOOK]));
const looks = (dark: boolean) =>
  Object.fromEntries(IDS.map((id) => [id, id.startsWith('chosen') ? CHOSEN : inPlace(dark)]));

/** The same fields as elements of the core or of a browser. */
const fields = (notes: string) =>
  `<div class="place">${[
    '<input type="text" class="bake-ui-textinput" id="line">',
    '<input type="password" class="bake-ui-textinput" id="secret">',
    `<${notes} class="bake-ui-textinput" id="notes"></${notes}>`,
    '<input class="bake-ui-textinput chosen" id="chosen">',
    `<${notes} class="bake-ui-textinput chosen" id="chosen-notes"></${notes}>`,
  ].join('')}</div>`;

async function expectLooks(page: any, name: string) {
  for (const dark of [false, true]) {
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
    assert.deepEqual(await read(page, WANTED), looks(dark), `${name}, ${dark ? 'dark' : 'light'}`);
  }
}

const component = (renderer: Renderer, body: string) => `import { View } from '@bake-native/${renderer}';
import { TextInput } from '@bake-native/${renderer}/ui';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;

const source = (renderer: Renderer) =>
  component(
    renderer,
    `<View ${renderer === 'react' ? 'className' : 'class'}="place">
    <TextInput testID="line" /><TextInput secureTextEntry testID="secret" /><TextInput multiline testID="notes" />
  </View>`,
  );

for (const renderer of RENDERERS) {
  test(`${renderer}: a built app shows it on web and native`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': RULES }, source(renderer));
    const css = await build(root, renderer);
    await expectLooks(await openNative(css, fields('input')), 'native');
    const web = await open(root);
    const wanted = Object.fromEntries(['line', 'secret', 'notes'].map((id) => [id, LOOK]));
    for (const dark of [false, true]) {
      await web.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      const look = inPlace(dark);
      assert.deepEqual(await read(web, wanted), { line: look, secret: look, notes: look }, `web, dark=${dark}`);
    }
  });
}

/** The field takes no class of its own, so a utility reaches it from the element around it. */
const UTILITIES = {
  'bg-[#010203]': ['background-color', 'rgb(1, 2, 3)'],
  'text-[#040506]': ['color', 'rgb(4, 5, 6)'],
  'font-[Verdana]': ['font-family', 'Verdana'],
  'border-4': ['border-top-width', '4px'],
};
for (const renderer of RENDERERS) {
  test(`${renderer}: a utility in a layer wins on web and native`, { timeout: 120_000 }, async () => {
    const around = Object.keys(UTILITIES)
      .map((name) => `[&_input]:${name}`)
      .join(' ');
    const body = `<View ${renderer === 'react' ? 'className' : 'class'}="${around}"><TextInput testID="line" /></View>`;
    const root = app(renderer, { 'src/styles.css': TAILWIND }, component(renderer, body));
    const css = await build(root, renderer);
    const native = `<div class="${around}"><input type="text" class="bake-ui-textinput" id="line"></div>`;
    const rows = Object.values(UTILITIES);
    const wanted = { line: rows.map(([property]) => property) };
    const look = { line: rows.map(([, value]) => value).join(' ') };
    assert.deepEqual(await read(await openNative(css, native), wanted), look, 'native');
    assert.deepEqual(await read(await open(root), wanted), look, 'web');
  });
}

test('on the web no order and no layer of the sheets changes it', { timeout: 60_000 }, async () => {
  const sheet = (name: string) => readFileSync(join(repo, 'packages/core/src', name), 'utf8');
  const [controls, ui] = [sheet('controls.css'), sheet('ui/ui.css')];
  const layer = (name: string, css: string) => `@layer ${name} { ${css} }`;
  const orders: Record<string, string[]> = {
    'controls, ui': [controls, ui],
    'ui, controls': [ui, controls],
    'layers controls, ui': [layer('a', controls), layer('b', ui)],
    'layers ui, controls': [layer('a', ui), layer('b', controls)],
    'only ui in a layer': [layer('a', ui), controls],
    'only controls in a layer': [ui, layer('a', controls)],
  };
  for (const [name, sheets] of Object.entries(orders)) {
    const page = await newPage();
    await page.setContent([...sheets, RULES].map((css) => `<style>${css}</style>`).join('') + fields('textarea'));
    await expectLooks(page, name);
  }
});
