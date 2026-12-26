// A multiline TextInput on the web has no handle to drag its size with: no native text area has one.
// The app's own `resize` wins, and class `native` keeps the browser's text area as it is.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, read, RENDERERS, type Renderer } from './built-app.ts';

const styles = `@supports not (-bake-native: true) { .tall { resize: vertical; } }`;
const source = (renderer: Renderer) => {
  const react = renderer === 'react';
  const css = react ? 'className' : 'class';
  const body = `<View>
    <TextInput multiline testID="notes" />
    <TextInput multiline testID="chosen" ${css}="tall" />
    <TextInput multiline testID="browser" ${css}="native" />
    <Field multiline testID="universal" />
  </View>`;
  return `import { TextInput, View } from '@bake-native/${renderer}';
import { TextInput as Field } from '@bake-native/${renderer}/ui';
import './styles.css';
export default function App() ${react ? `{ return (${body}); }` : `@{ ${body} }`}`;
};

for (const renderer of RENDERERS) {
  test(`${renderer}: only the app gives a multiline TextInput a resize handle`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': styles }, source(renderer));
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    const wanted = { notes: 'none', chosen: 'vertical', browser: 'both', universal: 'none' };
    const names = Object.fromEntries(Object.keys(wanted).map((id) => [id, ['resize']]));
    assert.deepEqual(await read(page, names), wanted);
  });
}
