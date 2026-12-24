// The font of text, whichever renderer drew it: the app's when it names one, else the system font.
// An app built as `bake build` does it, on the web page it gets and with its native stylesheet.
// The native core's side: native/rust/crates/bake-core/tests/text_font.rs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { WEB_PAGE_STYLE } from '../src/web-page-style.ts';
import { app, build, newPage, open, openNative, read, RENDERERS, repo, type Renderer } from './built-app.ts';

const IDS = ['text', 'nested', 'label'];
const FONTS = Object.fromEntries(IDS.map((id) => [id, ['font-family']]));
const all = (font: string) => Object.fromEntries(IDS.map((id) => [id, font]));

const BODY = `<View><Text testID="text">text <Text testID="nested">nested</Text></Text>
  <Pressable accessibilityLabel="Press"><Text testID="label">Press</Text></Pressable></View>`;
const source = (renderer: Renderer) => `import { Pressable, Text, View } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (${BODY}); }` : `@{ ${BODY} }`}
`;
const NATIVE = `<bake-container><bake-text data-testid="text">text <bake-text data-testid="nested">nested</bake-text></bake-text>
  <bake-container class="bake-pressable"><bake-text data-testid="label">Press</bake-text></bake-container></bake-container>`;

/** What the app's stylesheet says, and the font every text then has. */
const CASES: [css: string, font: string][] = [
  ['', 'system-ui'],
  ['html { font-family: Georgia }', 'Georgia'],
  ['body { font-family: Georgia }', 'Georgia'],
  [':root { font-family: Georgia }', 'Georgia'],
  ['@layer base { html { font-family: Georgia } }', 'Georgia'],
  ['body { font-family: Times }', 'Times'],
  [':root { --font-sans: Georgia }', 'system-ui'],
  [':root { --font-sans: Georgia; font-family: var(--font-sans) }', 'Georgia'],
];

for (const renderer of RENDERERS) {
  test(`${renderer}: text has the app's font, else the system font`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': '.app { color: red; }\n' }, source(renderer));
    const native = await build(root, renderer);
    const found = [];
    for (const [css] of CASES) {
      const web = await open(root);
      await read(web, FONTS);
      await web.addStyleTag({ content: css || '/* no font */' });
      found.push({
        css,
        web: await read(web, FONTS),
        native: await read(await openNative(`${native}\n${css}`, NATIVE), FONTS),
      });
    }
    assert.deepEqual(
      found,
      CASES.map(([css, font]) => ({ css, web: all(font), native: all(font) })),
    );
  });

  test(
    `${renderer}: a built page has its own font before every stylesheet of the app`,
    { timeout: 120_000 },
    async () => {
      const css = '@layer base { html { font-family: Georgia; } }\n';
      const root = app(renderer, { 'src/styles.css': css }, source(renderer));
      await build(root, renderer);
      const page = await open(root);
      assert.deepEqual(await read(page, FONTS), all('Georgia'));
      // The build names our layer at the top of a stylesheet with layers, so the font alone does not show the order.
      const sheets: string[] = await page.evaluate(() =>
        [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((sheet) =>
          sheet.localName === 'link' ? 'app' : sheet.textContent!,
        ),
      );
      assert.ok(sheets.includes('app'), 'the page links the stylesheet of the app');
      assert.equal(`<style>${sheets[0]}</style>`, WEB_PAGE_STYLE);
    },
  );

  test(`${renderer}: a page that is not ours keeps its fonts`, async () => {
    const ours = ['packages/core/src/controls.css', `packages/${renderer}/src/primitives.css`]
      .map((file) => readFileSync(join(repo, file), 'utf8'))
      .join('\n');
    const attribute = renderer === 'react' ? 'class="bake-text"' : '';
    const body = `<p data-testid="page">page</p>
      <div style="font-family: Georgia"><p data-testid="article">article</p><span ${attribute} data-testid="first">a</span></div>
      <div style="font-family: monospace"><span ${attribute} data-testid="second">b</span></div>`;
    const ids = Object.fromEntries(['page', 'article', 'first', 'second'].map((id) => [id, ['font-family']]));
    const fonts = async (css: string) => {
      const page = await newPage();
      await page.setContent(`<!doctype html><style>${css}</style>${body}`);
      return read(page, ids);
    };
    const without = await fonts('');
    assert.deepEqual([without.article, without.first, without.second], ['Georgia', 'Georgia', 'monospace']);
    assert.deepEqual(await fonts(ours), without);
  });
}
