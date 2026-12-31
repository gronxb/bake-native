// The class that an app gives a `Picker` sizes its field on every target. The field has a look of its own in
// ui.css, and a rule of the app wins over it on native as on the web.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, newPage, open, openNative, read, RENDERERS, type Renderer } from './built-app.ts';

const PROPERTIES = ['height', 'padding-left', 'border-top-left-radius', 'flex-direction'];
const RULE = '.chosen { height: 36px; padding: 0 4px; border-radius: 2px; }\n';
const WANTED = { plain: PROPERTIES, chosen: PROPERTIES };

const picker = (id: string, props = '') =>
  `<Picker ${props} testID="${id}" selectedValue="a"><Picker.Item value="a" label="A" /></Picker>`;
const source = (renderer: Renderer) => {
  const body = `<Column>${picker('plain')}${picker('chosen', 'class="chosen"')}</Column>`;
  return `import { Column, Picker } from '@bake-native/${renderer}/ui';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;
};
/** The field as both renderers build it on a native target. */
const native = (id: string, name = '') =>
  `<bake-container class="bake-ui-picker ${name}" data-testid="${id}"></bake-container>`;

for (const renderer of RENDERERS) {
  test(
    `${renderer}: a class of the app wins over the look of the Picker's field on native, as in a browser`,
    { timeout: 120_000 },
    async () => {
      const css = await build(app(renderer, { 'src/styles.css': RULE }, source(renderer)), renderer);
      const reference = await newPage();
      await reference.setContent(`<style>${RULE}</style><div class="chosen" data-testid="chosen"></div>`);
      const { chosen } = await read(reference, { chosen: PROPERTIES });
      assert.equal(chosen, '36px 4px 2px row');
      assert.deepEqual(await read(await openNative(css, native('plain') + native('chosen', 'chosen')), WANTED), {
        plain: '34px 10px 8px row',
        chosen,
      });
    },
  );
}

test('octane: the web shows the same sizes', { timeout: 120_000 }, async () => {
  const root = app('octane', { 'src/styles.css': RULE }, source('octane'));
  await build(root, 'octane');
  assert.deepEqual(await read(await open(root), WANTED), { plain: '34px 10px 8px row', chosen: '36px 4px 2px row' });
});
