// `hidden` on a ready-made part of `@bake-native/<renderer>/ui` (ui.css) works as in a browser, on web
// and native: it hides the part, and a `display` of the app's own wins over it.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, newPage, open, openNative, read, RENDERERS, type Renderer } from './built-app.ts';

/** Each part with a `hidden` prop, and the element with the part's class on a native target. */
const PARTS: Record<string, [jsx: string, native: string]> = {
  host: ['<Host hidden testID="host" />', '<bake-container class="bake-ui-host"'],
  fit: ['<Host hidden matchContents testID="fit" />', '<bake-container class="bake-ui-host bake-ui-fit"'],
  column: ['<Column hidden testID="column" />', '<bake-container class="bake-ui-column"'],
  row: ['<Row hidden testID="row" />', '<bake-container class="bake-ui-row"'],
  text: ['<Text hidden testID="text">text</Text>', '<bake-text class="bake-ui-text"'],
  line: ['<Text hidden numberOfLines={1} testID="line">text</Text>', '<bake-text class="bake-ui-text bake-ui-line"'],
  clamped: ['<Text hidden numberOfLines={2} testID="clamped">text</Text>', '<bake-text class="bake-ui-text"'],
  button: ['<Button hidden testID="button" label="Save" />', '<bake-container class="bake-ui-button"'],
  field: ['<TextInput hidden testID="field" />', '<input class="bake-ui-textinput"'],
  notes: ['<TextInput hidden multiline testID="notes" />', '<input class="bake-ui-textinput"'],
};
const names = Object.keys(PARTS);

/** The app of `renderer`: every hidden part inside a shown Host, Column and Row. */
const source = (renderer: Renderer, parts: string[]) => {
  const body = `<Host testID="shown-host"><Column testID="shown-column"><Row testID="shown-row" />${parts.join('\n')}</Column></Host>`;
  return `import { Host, Column, Row, Text, Button, TextInput } from '@bake-native/${renderer}/ui';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;
};
const native = (id: string, part = id) => `${PARTS[part][1]} hidden data-testid="${id}"></bake-container>`;
const SHOWN = ['host', 'column', 'row']
  .map((name) => `<bake-container class="bake-ui-${name}" data-testid="shown-${name}"></bake-container>`)
  .join('');
const wanted = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, ['display']]));

/** What each rule of the app makes of a hidden element, in Chromium without anything of ours. */
async function reference(css: string, ids: string[]): Promise<Record<string, string>> {
  const page = await newPage();
  await page.setContent(`<style>${css}</style>${ids.map((id) => `<div hidden data-testid="${id}"></div>`).join('')}`);
  return read(page, wanted(ids));
}

for (const renderer of RENDERERS) {
  test(`${renderer}: \`hidden\` hides every part that takes it`, { timeout: 120_000 }, async () => {
    const root = app(
      renderer,
      { 'src/styles.css': '.app { color: red; }\n' },
      source(
        renderer,
        names.map((name) => PARTS[name][0]),
      ),
    );
    const css = await build(root, renderer);
    const ids = [...names, 'shown-column', 'shown-row'];
    const expected = {
      ...Object.fromEntries(names.map((name) => [name, 'none'])),
      'shown-column': 'flex',
      'shown-row': 'flex',
    };
    assert.deepEqual(
      {
        web: await read(await open(root), wanted(ids)),
        native: await read(await openNative(css, SHOWN + names.map((name) => native(name)).join('')), wanted(ids)),
      },
      { web: expected, native: expected },
    );
  });

  test(
    `${renderer}: a \`display\` of the app's own wins over \`hidden\`, as in a browser`,
    { timeout: 120_000 },
    async () => {
      const parts = ['host', 'column', 'row', 'text', 'button'];
      const rules: Record<string, string> = { class: 'display: grid;', important: 'display: grid !important;' };
      const ids = parts.flatMap((part) => Object.keys(rules).map((rule) => `${part}-${rule}`));
      const sheet = Object.entries(rules)
        .map(([rule, text]) => `${parts.map((part) => `[data-testid="${part}-${rule}"]`).join(', ')} { ${text} }`)
        .join('\n');
      const jsx = ids.map((id) => PARTS[id.split('-')[0]][0].replace(/testID="\w+"/, `testID="${id}"`));
      const root = app(renderer, { 'src/styles.css': sheet }, source(renderer, jsx));
      const css = await build(root, renderer);
      const expected = await reference(sheet, ids);
      assert.deepEqual(expected, Object.fromEntries(ids.map((id) => [id, 'grid'])));
      assert.deepEqual(
        {
          web: await read(await open(root), wanted(ids)),
          native: await read(
            await openNative(css, ids.map((id) => native(id, id.split('-')[0])).join('')),
            wanted(ids),
          ),
        },
        { web: expected, native: expected },
      );
    },
  );
}
