// `hidden` on a primitive of `@bake-native/<renderer>` works as in a browser, on the web and on native: it
// takes the element out, and a `display` of the app wins over it. ui-hidden.test.ts has the parts of `/ui`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, newPage, open, openNative, read, RENDERERS, type Renderer } from './built-app.ts';

/** Each primitive with `hidden`, and its element on a native target. */
const PRIMITIVES: Record<string, [jsx: (props: string) => string, native: string]> = {
  view: [(props) => `<View ${props} />`, 'bake-container'],
  safe: [(props) => `<SafeAreaView ${props} />`, 'bake-container'],
  text: [(props) => `<Text ${props}>text</Text>`, 'bake-text'],
  image: [(props) => `<Image alt="" source={{ uri: 'data:,' }} ${props} />`, 'bake-image'],
  background: [(props) => `<ImageBackground source={{ uri: 'data:,' }} ${props} />`, 'bake-container'],
  pressable: [(props) => `<Pressable ${props} />`, 'bake-container'],
  opacity: [(props) => `<TouchableOpacity ${props} />`, 'bake-container'],
  highlight: [(props) => `<TouchableHighlight ${props} />`, 'bake-container'],
  scroll: [(props) => `<ScrollView ${props} />`, 'bake-scroll'],
  field: [(props) => `<TextInput ${props} />`, 'bake-textinput'],
  notes: [(props) => `<TextInput multiline ${props} />`, 'bake-textinput'],
  toggle: [(props) => `<Switch value={false} ${props} />`, 'bake-switch'],
  spinner: [(props) => `<ActivityIndicator ${props} />`, 'bake-spinner'],
};
const names = Object.keys(PRIMITIVES);
const IMPORTS =
  'View, SafeAreaView, Text, Image, ImageBackground, Pressable, TouchableOpacity, TouchableHighlight, ScrollView, TextInput, Switch, ActivityIndicator';

const source = (renderer: Renderer, body: string, state = '') =>
  `import { ${IMPORTS} } from '@bake-native/${renderer}';
import { useState } from '${renderer}';
export default function App() ${renderer === 'react' ? `{ ${state} return (<View testID="page">${body}</View>); }` : `@{ ${state} <View testID="page">${body}</View> }`}
`;
const native = (id: string, name = id, attrs = '') =>
  `<${PRIMITIVES[name][1]} hidden data-testid="${id}" ${attrs}></${PRIMITIVES[name][1]}>`;
const wanted = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, ['display']]));
const all = (ids: string[], display: string) => Object.fromEntries(ids.map((id) => [id, display]));

for (const renderer of RENDERERS) {
  test(`${renderer}: \`hidden\` hides every primitive`, { timeout: 120_000 }, async () => {
    const body = names.map((name) => PRIMITIVES[name][0](`hidden testID="${name}"`)).join('\n');
    const root = app(renderer, { 'src/styles.css': '.app { color: red; }\n' }, source(renderer, body));
    const css = await build(root, renderer);
    const expected = all(names, 'none');
    assert.deepEqual(
      {
        web: await read(await open(root), wanted(names)),
        native: await read(await openNative(css, names.map((name) => native(name)).join('')), wanted(names)),
      },
      { web: expected, native: expected },
    );
  });

  test(`${renderer}: a \`display\` of the app wins over \`hidden\``, { timeout: 120_000 }, async () => {
    const boxes = ['view', 'text', 'pressable', 'scroll'];
    const ids = boxes.flatMap((name) => [`${name}-class`, `${name}-inline`]);
    const body = boxes
      .flatMap((name) => [
        PRIMITIVES[name][0](`hidden className="shown" testID="${name}-class"`),
        PRIMITIVES[name][0](`hidden style={{ display: 'flex' }} testID="${name}-inline"`),
      ])
      .join('\n');
    const sheet = '.shown { display: flex; }\n';
    const root = app(renderer, { 'src/styles.css': sheet }, source(renderer, body));
    const css = await build(root, renderer);
    const attrs = (id: string) => (id.endsWith('-class') ? 'class="shown"' : 'style="display: flex"');
    // Chromium, without anything of ours.
    const reference = await newPage();
    await reference.setContent(
      `<style>${sheet}</style>${ids.map((id) => `<div hidden data-testid="${id}" ${attrs(id)}></div>`).join('')}`,
    );
    const expected = await read(reference, wanted(ids));
    assert.deepEqual(expected, all(ids, 'flex'));
    assert.deepEqual(
      {
        web: await read(await open(root), wanted(ids)),
        native: await read(
          await openNative(css, ids.map((id) => native(id, id.split('-')[0], attrs(id))).join('')),
          wanted(ids),
        ),
      },
      { web: expected, native: expected },
    );
  });

  test(`${renderer}: only true, "" and "hidden" hide on the web, and it toggles`, { timeout: 120_000 }, async () => {
    const shown = ['false', 'undefined'];
    const hides = ['true', "''", "'hidden'"];
    const id = (value: string) => 'v-' + value.replace(/\W/g, '');
    const body = [
      ...[...shown, ...hides].map((value) => `<View hidden={${value}} testID="${id(value)}" />`),
      '<Pressable testID="press" onPress={() => setOff(!off)}><Text>toggle</Text></Pressable>',
      '<View hidden={off} testID="toggled" />',
      '<Text testID="line">one<Text hidden={off} testID="nested"> two</Text></Text>',
    ].join('\n');
    const root = app(
      renderer,
      { 'src/styles.css': '.app { color: red; }\n' },
      source(renderer, body, 'const [off, setOff] = useState(false);'),
    );
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    assert.deepEqual(await read(page, wanted([...shown, ...hides].map(id))), {
      ...all(shown.map(id), 'flex'),
      ...all(hides.map(id), 'none'),
    });
    const text = () => page.getByTestId('line').innerText();
    for (const [display, line] of [
      ['flex', 'one two'],
      ['none', 'one'],
      ['flex', 'one two'],
    ]) {
      assert.deepEqual(await read(page, wanted(['toggled'])), { toggled: display });
      assert.equal((await text()).trim(), line);
      await page.getByTestId('press').click();
      await page.waitForFunction(
        (before: string) => getComputedStyle(document.querySelector('[data-testid="toggled"]')!).display !== before,
        display,
      );
    }
  });
}
