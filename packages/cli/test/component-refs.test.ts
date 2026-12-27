// The refs of ScrollView and of custom views on the web, in both renderers.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, RENDERERS, type Renderer } from './built-app.ts';

function source(renderer: Renderer) {
  const react = renderer === 'react';
  const page = `<View>
    <Pressable testID="turn" onPress={() => setHorizontal(!horizontal)}><Text>Turn</Text></Pressable>
    <Pressable testID="hide" onPress={() => setShown(false)}><Text>Hide</Text></Pressable>
    ${react ? '{shown && (<>' : '@if (shown) { <>'}
      <ScrollView ref={refs.scroller} horizontal={horizontal} testID="scroller" style={{ width: 100, height: 100 }}>
        <View style={{ width: 500, height: 700, flexShrink: 0 }} />
      </ScrollView>
      <CustomView ref={refs.custom} testID="custom" />
      <Named ref={refs.named} testID="named" />
      <Drawn ref={refs.drawn} />
    ${react ? '</>)}' : '</> }'}
  </View>`;
  const state = 'const [horizontal, setHorizontal] = useState(false); const [shown, setShown] = useState(true);';
  return `import { useState } from '${renderer}';
import { CustomView, defineCustomView, Pressable, ScrollView, Text, View } from '@bake-native/${renderer}';
import { renderWeb } from './drawn';
const Named = defineCustomView({ name: 'named-view' });
const Drawn = defineCustomView({ name: 'drawn-view', renderWeb });
const refs = { scroller: { current: null }, custom: { current: null }, named: { current: null }, drawn: { current: null } };
globalThis.refs = refs;
export default function App() ${react ? `{ ${state} return (${page}); }` : `@{ ${state} ${page} }`}
`;
}

for (const renderer of RENDERERS)
  test(`${renderer}: a ScrollView gives its handle, and a custom view its element`, { timeout: 120_000 }, async () => {
    const extension = renderer === 'react' ? 'tsx' : 'tsrx';
    const canvas = 'export const renderWeb = (_, ref) => <canvas ref={ref} data-testid="drawn" />;';
    const files = { [`src/drawn.web.${extension}`]: canvas, 'src/drawn.ts': 'export const renderWeb = undefined;' };
    const root = app(renderer, files, source(renderer));
    await build(root, renderer, 'production', ['web']);
    const page = await open(root);
    const place = () => page.getByTestId('scroller').evaluate((el: Element) => [el.scrollLeft, el.scrollTop]);
    const call = (method: string, options: object) =>
      page.evaluate(([m, o]: any) => (globalThis as any).refs.scroller.current[m](o), [method, options]);

    await page.getByTestId('scroller').waitFor();
    for (const name of ['custom', 'named', 'drawn'])
      assert.equal(
        await page.evaluate((key: string) => (globalThis as any).refs[key].current?.dataset.testid, name),
        name,
      );
    await call('scrollTo', { y: 40, animated: false });
    assert.deepEqual(await place(), [0, 40]);
    await call('scrollToEnd', { animated: false });
    assert.deepEqual(await place(), [0, 600]);
    await page.getByTestId('turn').click();
    await call('scrollToEnd', { animated: false });
    assert.deepEqual(await place(), [400, 0]);
    await page.getByTestId('hide').click();
    await page.getByTestId('scroller').waitFor({ state: 'detached' });
    const left = await page.evaluate(() => Object.values((globalThis as any).refs).map((ref: any) => ref.current));
    assert.deepEqual(left, [null, null, null, null]);
  });
