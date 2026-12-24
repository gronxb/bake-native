// The font, size and white space of text, whichever renderer drew it: the app's when it names them, else
// the system font and the CSS initial values. An app built as `bake build` does it, on the web page it
// gets and with its native stylesheet. The native core's side:
// native/rust/crates/bake-core/tests/text_font.rs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, build, newPage, open, openNative, read, RENDERERS, repo, type Renderer } from './built-app.ts';

const IDS = ['text', 'nested', 'label', 'child', 'inner'];
const LOOK = ['font-family', 'font-size', 'white-space'];
const LOOKS = Object.fromEntries(IDS.map((id) => [id, LOOK]));
const INITIAL = 'system-ui 16px normal';
const all = (look: string) => Object.fromEntries(IDS.map((id) => [id, look]));

const BODY = `<View><Text testID="text">text <Text testID="nested">nested</Text></Text>
  <Pressable accessibilityLabel="Press"><Text testID="label">Press</Text></Pressable>
  <View testID="parent"><Text testID="child">child <Text testID="inner">inner</Text></Text></View></View>`;
const source = (renderer: Renderer) => `import { Pressable, Text, View } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (${BODY}); }` : `@{ ${BODY} }`}
`;
const NATIVE = `<bake-container><bake-text data-testid="text">text <bake-text data-testid="nested">nested</bake-text></bake-text>
  <bake-container class="bake-pressable"><bake-text data-testid="label">Press</bake-text></bake-container>
  <bake-container data-testid="parent"><bake-text data-testid="child">child <bake-text data-testid="inner">inner</bake-text></bake-text></bake-container></bake-container>`;
const at = (id: string) => `:is([id="${id}"], [data-testid="${id}"])`;

/** What the app's stylesheet says, and the look of every text then. */
const CASES: [css: string, look: Record<string, string>][] = [
  ['', all(INITIAL)],
  ['html { font-family: Georgia }', all('Georgia 16px normal')],
  ['body { font-family: Georgia }', all('Georgia 16px normal')],
  [':root { font-family: Georgia }', all('Georgia 16px normal')],
  ['@layer base { html { font-family: Georgia } }', all('Georgia 16px normal')],
  ['body { font-family: Times }', all('Times 16px normal')],
  [':root { --font-sans: Georgia }', all(INITIAL)],
  [':root { --font-sans: Georgia; font-family: var(--font-sans) }', all('Georgia 16px normal')],
  ['html { font-size: 20px; white-space: pre-wrap }', all('system-ui 20px pre-wrap')],
  ['body { font-size: 20px; white-space: pre-wrap }', all('system-ui 20px pre-wrap')],
  // The parent sizes a text, and the text inside that one follows.
  [
    `${at('parent')} { font-size: 24px; white-space: pre-wrap }`,
    { ...all(INITIAL), child: 'system-ui 24px pre-wrap', inner: 'system-ui 24px pre-wrap' },
  ],
  [
    `${at('parent')} { font-size: 24px } ${at('child')} { font-size: 28px; white-space: nowrap }`,
    { ...all(INITIAL), child: 'system-ui 28px nowrap', inner: 'system-ui 28px nowrap' },
  ],
];

for (const renderer of RENDERERS) {
  test(
    `${renderer}: text has the look of the app, else the system font at the initial size`,
    { timeout: 120_000 },
    async () => {
      const root = app(renderer, { 'src/styles.css': '.app { color: red; }\n' }, source(renderer));
      const native = await build(root, renderer);
      const found = [];
      for (const [css] of CASES) {
        const web = await open(root);
        await read(web, LOOKS);
        await web.addStyleTag({ content: css || '/* no font */' });
        found.push({
          css,
          web: await read(web, LOOKS),
          native: await read(await openNative(`${native}\n${css}`, NATIVE), LOOKS),
        });
      }
      assert.deepEqual(
        found,
        CASES.map(([css, look]) => ({ css, web: look, native: look })),
      );
    },
  );

  test(
    `${renderer}: a built page has its own font before every stylesheet of the app`,
    { timeout: 120_000 },
    async () => {
      const css = '@layer base { html { font-family: Georgia; } }\n';
      const root = app(renderer, { 'src/styles.css': css }, source(renderer));
      await build(root, renderer);
      const page = await open(root);
      assert.deepEqual(await read(page, LOOKS), all('Georgia 16px normal'));
      // The build names our layer at the top of a stylesheet with layers, so the font alone does not show the order.
      const sheets: string[] = await page.evaluate(() =>
        [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((sheet) =>
          sheet.localName === 'link' ? 'app' : sheet.textContent!,
        ),
      );
      assert.ok(sheets.includes('app'), 'the page links the stylesheet of the app');
      assert.match(sheets[0], /^\s*@layer bake-controls\s*\{\s*:where\(html\)/);
    },
  );

  test(`${renderer}: a page that is not ours keeps its text as it is`, async () => {
    const ours = ['packages/core/src/controls.css', `packages/${renderer}/src/primitives.css`]
      .map((file) => readFileSync(join(repo, file), 'utf8'))
      .join('\n');
    const attribute = renderer === 'react' ? 'class="bake-text"' : '';
    const body = `<p data-testid="page">page</p>
      <div style="font-family: Georgia"><p data-testid="article">article</p><span ${attribute} data-testid="first">a</span></div>
      <div style="font-family: Courier; font-size: 20px; white-space: pre"><span ${attribute} data-testid="second">b</span></div>`;
    const ids = Object.fromEntries(['page', 'article', 'first', 'second'].map((id) => [id, LOOK]));
    const looks = async (css: string) => {
      const page = await newPage();
      await page.setContent(`<!doctype html><style>${css}</style>${body}`);
      return read(page, ids);
    };
    const without = await looks('');
    assert.deepEqual(
      [without.article, without.first, without.second],
      ['Georgia 16px normal', 'Georgia 16px normal', 'Courier 20px pre'],
    );
    assert.deepEqual(await looks(ours), without);
  });
}
