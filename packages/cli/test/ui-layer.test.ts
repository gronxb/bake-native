// The ready-made parts (`@bake-native/<renderer>/ui`, `Switch`, `Slider`) are in the cascade layer
// `bake-ui`, whose place the app names: its reset loses to them, its components and utilities win.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, openNative, read, RENDERERS, type Renderer } from './built-app.ts';

/** Each part, the elements it draws on native, and what decides its look. */
const LOOK = ['background-color', 'opacity', 'width', 'height', 'margin-left', 'padding-left', 'border-top-width'];
const PARTS: Record<string, [jsx: (id: string) => string, native: (id: string) => string]> = {
  switch: [
    (id) => `<Switch value={false} testID="${id}" />`,
    (id) => `<input type="checkbox" role="switch" data-testid="${id}">`,
  ],
  slider: [
    (id) => `<Slider value={0.5} testID="${id}" />`,
    (id) =>
      `<bake-container class="bake-ui-slider" data-testid="${id}"><bake-container class="bake-ui-slider-track"></bake-container><bake-container class="bake-ui-slider-fill" style="width: 50%"></bake-container><bake-container class="bake-ui-slider-thumb" style="left: 50%"></bake-container></bake-container>`,
  ],
  button: [
    (id) => `<Button label="Save" testID="${id}" />`,
    (id) => `<bake-container class="bake-ui-button bake-ui-button-filled" data-testid="${id}">Save</bake-container>`,
  ],
  field: [(id) => `<TextInput testID="${id}" />`, (id) => `<input class="bake-ui-textinput" data-testid="${id}">`],
};
const names = Object.keys(PARTS);
/** A property each part states, and the app's own value for it. */
const OWN: Record<string, [property: string, value: string]> = {
  switch: ['width', '99px'],
  slider: ['width', '99px'],
  button: ['background-color', 'rgb(1, 2, 3)'],
  field: ['padding-left', '33px'],
};
const RULES = ['base', 'utilities', 'unlayered'];

const source = (renderer: Renderer, parts: string[], css: string) => {
  const root = parts.filter((jsx) => /^<(?:Switch|Slider)/.test(jsx));
  const body = `<View>${root.join('\n')}<Host>${parts.filter((jsx) => !root.includes(jsx)).join('\n')}</Host></View>`;
  return `import { Switch, Slider, View } from '@bake-native/${renderer}';
import { Host, Button, TextInput } from '@bake-native/${renderer}/ui';
import './${css}';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;
};
/** The look of every part, and of the thumb a slider draws. */
const looks = (page: any, ids: string[]): Promise<Record<string, string>> =>
  read(page, Object.fromEntries(ids.map((id) => [id, LOOK]))).then(async (found) => ({
    ...found,
    ...(await page.evaluate((look: string[]) => {
      const style = getComputedStyle(document.querySelector('.bake-ui-slider-thumb')!);
      return { thumb: look.map((name) => style.getPropertyValue(name)).join(' ') };
    }, LOOK)),
  }));

const own = (rule: string) =>
  names.map((part) => `[data-testid="${part}-${rule}"] { ${OWN[part].join(': ')}; }`).join('\n');
/** What the reset sets for the whole page, and a width that does not follow the padding. */
const PAGE = `html { font-family: Arial; }\n[data-testid^="field"] { width: 200px; }\n`;
const reset = (layer: string) =>
  `@import "tailwindcss/preflight.css" layer(${layer}) supports(not (-bake-native: true));`;
const sheet = (line: string, resetIn: string) => `${line}
@import "tailwindcss/theme.css" layer(theme);
${reset(resetIn)}
@import "tailwindcss/utilities.css" layer(utilities) source("./");
@layer base { ${own('base')} }
@layer utilities { ${own('utilities')} }
${own('unlayered')}
${PAGE}`;
const ORDERS: Record<string, string> = {
  "Tailwind's order": sheet('@layer theme, base, bake-ui, components, utilities;', 'base'),
  "the starters' order": sheet('@layer theme, preflight, base, bake-ui, utilities;', 'preflight'),
};

for (const renderer of RENDERERS)
  for (const [order, css] of Object.entries(ORDERS))
    for (const [when, file] of [
      ['first', 'app.css'],
      ['last', 'styles.css'],
    ])
      test(
        `${renderer}: a reset leaves the parts alone and the app's classes win, ${order}, our CSS ${when}`,
        { timeout: 120_000 },
        async () => {
          const ids = names.flatMap((part) => ['plain', ...RULES].map((rule) => `${part}-${rule}`));
          const jsx = ids.map((id) => PARTS[id.split('-')[0]][0](id));
          const body = ids.map((id) => PARTS[id.split('-')[0]][1](id)).join('');
          const see = async (text: string) => {
            const root = app(renderer, { [`src/${file}`]: text }, source(renderer, jsx, file));
            const native = await build(root, renderer);
            return {
              web: await looks(await open(root), ids),
              native: await looks(await openNative(native, body), ids),
            };
          };
          const plain = await see(`${PAGE}html { line-height: 1.5; }\n`);
          const found = await see(css);
          for (const side of ['web', 'native'] as const) {
            const expected = { ...plain[side] };
            for (const id of ids) {
              const [part, rule] = id.split('-');
              if (rule !== 'utilities' && rule !== 'unlayered') continue;
              const values = expected[id].split(/ (?![^(]*\))/);
              values[LOOK.indexOf(OWN[part][0])] = OWN[part][1];
              expected[id] = values.join(' ');
            }
            assert.deepEqual(found[side], expected, side);
          }
        },
      );
