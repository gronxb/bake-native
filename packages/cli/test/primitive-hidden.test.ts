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
  avoiding: [(props) => `<KeyboardAvoidingView ${props} />`, 'bake-container'],
  sticky: [(props) => `<KeyboardStickyView ${props} />`, 'bake-container'],
  custom: [(props) => `<CustomView ${props} />`, 'bake-custom'],
  defined: [(props) => `<Box ${props} />`, 'bake-custom'],
};
const names = Object.keys(PRIMITIVES);
const IMPORTS =
  'View, SafeAreaView, Text, Image, ImageBackground, Pressable, TouchableOpacity, TouchableHighlight, ScrollView, TextInput, Switch, ActivityIndicator, KeyboardAvoidingView, KeyboardStickyView, CustomView, defineCustomView';

const source = (renderer: Renderer, body: string, state = '') =>
  `import { ${IMPORTS} } from '@bake-native/${renderer}';
import { useState } from '${renderer}';
const Box = defineCustomView({ name: 'Box' });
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

  test(`${renderer}: a hidden Text with a limit of lines is hidden, and it toggles`, { timeout: 120_000 }, async () => {
    const long = 'one two three four five six seven eight';
    const body = [
      '<Pressable testID="press" onPress={() => setOff(!off)}><Text>toggle</Text></Pressable>',
      ...[1, 2].map((n) => `<Text hidden={off} numberOfLines={${n}} testID="lines-${n}">${long}</Text>`),
      `<Text hidden numberOfLines={2} style={{ display: 'flex' }} testID="own">${long}</Text>`,
    ].join('\n');
    const root = app(
      renderer,
      { 'src/styles.css': '.app { color: red; }\n' },
      source(renderer, body, 'const [off, setOff] = useState(true);'),
    );
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    const lines = ['lines-1', 'lines-2'];
    const shown = { ...(await read(page, wanted(['own']))) };
    assert.notEqual(shown.own, 'none', 'a `display` of the app wins');
    for (const off of [true, false, true]) {
      const seen = await read(page, wanted(lines));
      for (const id of lines) assert.equal(seen[id] === 'none', off, `${id}: ${seen[id]}, hidden ${off}`);
      if (!off) {
        const clamp = await read(page, { 'lines-1': ['-webkit-line-clamp'], 'lines-2': ['-webkit-line-clamp'] });
        assert.deepEqual(clamp, { 'lines-1': '1', 'lines-2': '2' });
      }
      await page.getByTestId('press').click();
      await page.waitForFunction(
        (before: string) => getComputedStyle(document.querySelector('[data-testid="lines-2"]')!).display !== before,
        seen['lines-2'],
      );
    }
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
