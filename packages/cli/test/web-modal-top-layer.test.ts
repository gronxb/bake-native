// A <Modal> on the web covers the window from every place in the tree, as on the hosts: no ancestor clips,
// moves or fades it. It and the layers above it are in the browser's top layer, in the order of the stack.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, RENDERERS, type Renderer } from './built-app.ts';

const styles = `.row { width: 200px; height: 60px; overflow: hidden; transform: translate(0px, 0px); opacity: 0.5; color: rgb(1, 2, 3); }
.free { height: 0; }
.panel { padding-top: 100px; }
.inner { padding-top: 200px; }
.own { color: rgb(9, 8, 7); border: 5px solid rgb(9, 8, 7); }
.toast { width: 200px; height: 40px; }`;

const source = (renderer: Renderer) => {
  const react = renderer === 'react';
  const css = react ? 'className' : 'class';
  const button = (label: string, press: string) =>
    `<Pressable testID="${label}" onPress={() => ${press}}><Text>${label}</Text></Pressable>`;
  const toast = (id: string, level: number) =>
    `<Overlay testID="${id}-layer" visible={${id}} level={${level}}><View testID="${id}" ${css}="toast" /></Overlay>`;
  const body = `<View>
    ${button('alone', 'setAlone(true)')}
    ${button('open', 'setOuter(true)')}
    <View ${css}="free">${toast('alone', 0)}</View>
    <View testID="row" ${css}="row">
      <Modal testID="outer" ${css}="panel" visible={outer} transparent onRequestClose={() => setOuter(false)}>
        ${button('first', 'setInner(true)')}
        ${button('swap', 'setLevel(1)')}
        <Text testID="hello">hello</Text>
        <View ${css}="row">
          <Modal testID="inner" ${css}="inner own" visible={inner} transparent level={level} onRequestClose={() => setInner(false)}>
            ${button('second', 'setHigh(true)')}
          </Modal>
        </View>
      </Modal>
    </View>
    ${toast('high', 0.5)}
  </View>`;
  const states = `const [alone, setAlone] = useState(false);
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  const [high, setHigh] = useState(false);
  const [level, setLevel] = useState(0);`;
  return `import { useState } from '${react ? 'react' : 'octane'}';
import { Modal, Overlay, Pressable, Text, View } from '@bake-native/${renderer}';
import './styles.css';
export default function App() ${react ? `{ ${states}\n return (${body}); }` : `@{ ${states}\n ${body} }`}`;
};

/** The layer that is drawn on top at a point. A hit test leaves out what is `inert`, so nothing is while it runs. */
const layerAt = ([x, y]: number[]) => {
  const inert = [...document.querySelectorAll<HTMLElement>('[inert]')];
  for (const el of inert) el.inert = false;
  const layer = document.elementFromPoint(x, y)?.closest('.bake-modal');
  for (const el of inert) el.inert = true;
  return layer?.getAttribute('data-testid') ?? 'page';
};

for (const renderer of RENDERERS) {
  test(`${renderer}: a Modal covers the window from a clipped, moved and faded row`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': styles }, source(renderer));
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    await page.setViewportSize({ width: 390, height: 844 });
    const box = (id: string) =>
      page.getByTestId(id).evaluate((el: Element) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      });
    const at = (x: number, y: number) => page.evaluate(layerAt, [x, y]);
    const top = (id: string) => page.getByTestId(id).evaluate((el: Element) => el.matches(':popover-open'));
    const focus = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    const style = (id: string, name: string) =>
      page.getByTestId(id).evaluate((el: Element, key: string) => getComputedStyle(el).getPropertyValue(key), name);

    // An Overlay on its own stays in the page, as in the core.
    await page.getByTestId('alone').first().click();
    assert.equal(await top('alone-layer'), false, 'an Overlay with no Modal below it');

    // The row clips, moves and fades its content, and the layer still covers the window.
    await page.getByTestId('open').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('outer').waitFor();
    assert.deepEqual(await box('outer'), [0, 0, 390, 844]);
    assert.equal(await at(380, 800), 'outer', 'far from the row');
    assert.equal(await top('outer'), true);
    assert.equal(await top('alone-layer'), false, 'an Overlay below the Modal');
    // What it inherits does not change, and the browser's own look of a popover does not show.
    assert.equal(await style('hello', 'color'), 'rgb(1, 2, 3)');
    assert.equal(await style('outer', 'overflow'), 'visible');
    assert.equal(await style('outer', 'border-top-width'), '0px');
    assert.equal(await focus(), 'first', 'the first control has the focus');

    // A Modal in a Modal, and an Overlay that is above both by its level.
    await page.keyboard.press('Enter');
    await page.getByTestId('inner').waitFor();
    assert.deepEqual(await box('inner'), [0, 0, 390, 844]);
    assert.equal(await at(380, 800), 'inner');
    assert.equal(await focus(), 'second');
    // An app's own style wins over the reset.
    assert.equal(await style('inner', 'color'), 'rgb(9, 8, 7)');
    assert.equal(await style('inner', 'border-top-width'), '5px');
    await page.keyboard.press('Enter');
    await page.getByTestId('high').waitFor();
    assert.equal(await at(20, 20), 'high-layer', 'the Overlay is above both');
    assert.equal(await at(380, 800), 'inner', 'and lets the rest through');

    // The inner Modal gets a higher level than the Overlay. The focus does not move.
    const moved = await page.evaluate(async () => {
      let events = 0;
      const count = () => events++;
      for (const type of ['focusin', 'focusout']) document.addEventListener(type, count);
      document.querySelector<HTMLElement>('[data-testid=swap]')!.click();
      await new Promise((done) => setTimeout(done, 100));
      return events;
    });
    assert.equal(await at(20, 20), 'inner', 'the order follows the level');
    assert.equal(await focus(), 'second');
    assert.equal(moved, 0, 'focus events of a new order');

    // Escape asks the top layer, and the focus goes back the way it came.
    await page.keyboard.press('Escape');
    await page.getByTestId('inner').waitFor({ state: 'detached' });
    assert.equal(await focus(), 'first');
    assert.equal(await at(20, 20), 'high-layer');
    assert.equal(await at(380, 800), 'outer');
    await page.keyboard.press('Escape');
    await page.getByTestId('outer').waitFor({ state: 'detached' });
    assert.equal(await focus(), 'open');
    assert.equal(await top('high-layer'), false, 'the Overlay is back in the page');
    assert.equal(await at(380, 800), 'page');
  });
}

/** A Modal in one of two rows with keys: one button changes the order of the rows, the other one its level. */
const rows = (renderer: Renderer) => {
  const react = renderer === 'react';
  const css = react ? 'className' : 'class';
  const button = (label: string, press: string) =>
    `<Pressable testID="${label}" onPress={() => ${press}}><Text>${label}</Text></Pressable>`;
  const modal = `<Modal testID="modal" ${css}="panel" visible={id === 'modal'} transparent level={level}>
      <TextInput testID="field" autoFocus />${button('move', 'setMoved(true)')}${button('raise', 'setLevel(1)')}
    </Modal>`;
  const items = react
    ? `{ids.map((id) => <View key={id}>${modal}</View>)}`
    : `
{/* bake-allow aot-template-program -- a row holds a component */}
@for (const id of ids; key id) { <View>${modal}</View> }`;
  const body = `<View ${css}="row">${items}<Overlay testID="above" visible level={0.5}><View ${css}="toast" /></Overlay></View>`;
  const states = `const [moved, setMoved] = useState(false);
  const [level, setLevel] = useState(0);
  const ids = moved ? ['box', 'modal'] : ['modal', 'box'];`;
  return `import { useState } from '${react ? 'react' : 'octane'}';
import { Modal, Overlay, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import './styles.css';
export default function App() ${react ? `{ ${states}\n return (${body}); }` : `@{ ${states}\n ${body} }`}`;
};

for (const renderer of RENDERERS) {
  test(`${renderer}: a Modal that moves in the tree still covers the window`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': styles }, rows(renderer));
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    await page.setViewportSize({ width: 390, height: 844 });
    // The app is in a small box of a web page, which clips it.
    await page.addStyleTag({ content: '#root { width: 150px; height: 120px; contain: paint; position: relative }' });
    /** The size of the Modal, and the layers on top far from the root and where the Overlay is. */
    const state = async () => [
      ...(await page.getByTestId('modal').evaluate((el: Element) => [el.clientWidth, el.clientHeight])),
      await page.evaluate(layerAt, [380, 800]),
      await page.evaluate(layerAt, [20, 20]),
    ];
    const press = async (id: string) => {
      await page.getByTestId(id).focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(100);
    };
    await page.getByTestId('modal').waitFor();
    assert.deepEqual(await state(), [390, 844, 'modal', 'above']);
    await press('move');
    assert.deepEqual(await state(), [390, 844, 'modal', 'above'], 'after a move in the tree');
    await press('raise');
    assert.deepEqual(await state(), [390, 844, 'modal', 'modal'], 'after a new level');
    // The browser gives the focus to a field with `autofocus` each time a layer opens. This one was open.
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'raise');
  });
}
