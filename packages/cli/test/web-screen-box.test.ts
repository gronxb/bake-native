// The box of a screen on the web lays out its page as a native container does: a flex column. So a page root
// with `flex: 1` fills the screen, as it does in a <Modal>.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, RENDERERS, type Renderer } from './built-app.ts';

/** `[screen, style of the page root, style of the box in it, height of the page root]` in a stack of 600 px. */
const PAGES: [string, string, string, number][] = [
  ['fills', 'flex: 1', 'height: 40px', 600],
  ['long', '', 'height: 1500px; flex-shrink: 0', 1500],
  ['scrolls', 'overflow: auto', 'height: 1500px; flex-shrink: 0', 600],
  ['too-high', 'height: 1500px', 'height: 40px', 600],
  ['keeps', 'height: 1500px; flex-shrink: 0', 'height: 40px', 1500],
];

const styles = `.stack { height: 600px; }
.other { flex: 1; }
${PAGES.map(([id, page, inner]) => `.${id} { ${page} }\n.${id}-inner { ${inner} }`).join('\n')}`;

const source = (renderer: Renderer) => {
  const react = renderer === 'react';
  const view = (name: string, children = '') =>
    `<View testID="${name}" ${react ? 'className' : 'class'}="${name}">${children}</View>`;
  const stack = (id: string) =>
    view('stack', `<ScreenStack screens={[{ key: '${id}' }]} renderScreen={() => <Page_${id.replace('-', '_')} />} />`);
  const component = (name: string, body: string) =>
    `function ${name}() ${react ? `{ return (${body}); }` : `@{ ${body} }`}\n`;
  return `import { Modal, View } from '@bake-native/${renderer}';
import { ScreenStack } from '@bake-native/${renderer}/screens';
import './styles.css';
${PAGES.map(([id]) => component(`Page_${id.replace('-', '_')}`, view(id, view(`${id}-inner`)))).join('')}
export default ${component(
    'App',
    `<View>${PAGES.map(([id]) => stack(id)).join('')}
    <ScreenStack stackId="away" active={false} screens={[{ key: 'away' }]} renderScreen={() => ${view('away')}} />
    <Modal visible>${view('other')}</Modal></View>`,
  )}`;
};

for (const renderer of RENDERERS) {
  test(`${renderer}: a page root is laid out in its screen as in a View`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': styles }, source(renderer));
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    await page.setViewportSize({ width: 390, height: 844 });
    const ids = [...PAGES.map(([id]) => id), 'other', 'away'];
    const height = (id: string) =>
      page.getByTestId(id).evaluate((box: HTMLElement) => Math.round(box.getBoundingClientRect().height));
    await page.getByTestId('other').waitFor();
    const got = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await height(id)])));
    // The Modal is the control, and the page of a stack that is not active has no box.
    const pages = Object.fromEntries(PAGES.map(([id, , , wanted]) => [id, wanted]));
    assert.deepEqual(got, { ...pages, other: 844, away: 0 });
  });
}
