import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';

async function check(body: string, target = 'ios') {
  const checks = reactChecks(process.cwd(), target);
  // One line, every source column live, as in the identity transform before tree shaking.
  const code =
    "import { View, Pressable } from '@bake-native/react'; import { Platform } from '@bake-native/react'; " +
    "import { ArrangementView, font, foregroundStyle, Host, Image, Text, VStack } from '@bake-native/react/ui/swift-ui'; " +
    body;
  const map = {
    version: 3,
    sources: ['src/App.tsx'],
    sourcesContent: [code],
    names: [],
    mappings: 'AAAA' + ',CAAC'.repeat(code.length - 1),
  };
  await checks.plugin.generateBundle.call(
    { getModuleIds: () => [], getModuleInfo: () => null },
    { dir: process.cwd() },
    { 'app.js': { type: 'chunk', fileName: 'app.js', code, map } },
  );
  return checks.errors.map((e) => [e.id, e.subject].filter(Boolean).join(' '));
}
const jsx = (element: string, target?: string) => check(`export const A = (p) => ${element};`, target);
const modifiers = (value: string) => jsx(`<Image systemName="gear" modifiers={${value}} />`);

test('modifiers can spread every array that the source shows', async () => {
  for (const list of [
    '[font({ size: 20 }), ...(p.color ? [foregroundStyle(p.color)] : [])]',
    '[...[font({ size: 20 })]]',
    '[...[]]',
    '[...(p.a ? [font({ size: 20 })] : p.b ? [] : [...[foregroundStyle(p.color)]])]',
    '[...([font({ size: 20 })] as const)]',
  ])
    assert.deepEqual(await modifiers(list), [], list);
  assert.deepEqual(
    await check(
      'const base = [font({ size: 20 })]; const all = [...base, foregroundStyle("red")]; ' +
        'export const A = () => <Image systemName="gear" modifiers={all} />;',
    ),
    [],
  );
});

test('a modifier the build does not know is refused inside a spread too', async () => {
  for (const list of [
    '[...[wrong()]]',
    '[...(p.x ? [wrong()] : [])]',
    '[...(p.x ? [] : [font({ size: 20 }), { $type: "wrong" }])]',
    '[...[...[wrong()]]]',
  ])
    assert.deepEqual(await modifiers(list), ['ui-modifier'], list);
});

test('a spread that is not always an array the build can read stays refused', async () => {
  for (const list of [
    '[...p.modifiers]',
    '[...(p.x ? [font({ size: 20 })] : p.rest)]',
    '[...(p.x && [font({ size: 20 })])]',
    '[...(p.x ? [font({ size: 20 })] : null)]',
    '[...make()]',
  ])
    assert.deepEqual(await modifiers(list), ['ui-modifier'], list);
  assert.deepEqual(
    await check('const loop = [...loop]; export const A = () => <Image systemName="gear" modifiers={loop} />;'),
    ['ui-modifier'],
  );
});

test('a choice of written out objects can be spread on a SwiftUI component', async () => {
  for (const props of [
    'p.x ? { spacing: 4 } : {}',
    'p.x ? { spacing: 4 } : p.y ? { alignment: "leading" } : undefined',
    'p.x && { spacing: 4 }',
    '(p.x ? { spacing: 4 } : {}) as object',
  ])
    assert.deepEqual(await jsx(`<VStack {...(${props})} />`), [], props);
});

test('each side of a spread choice is checked', async () => {
  assert.deepEqual(await jsx('<VStack {...(p.x ? { spacing: 4 } : { wrong: 1 })} />'), ['ui-prop wrong']);
  assert.deepEqual(await jsx('<VStack {...(p.x && { alignment: "top" })} />'), ['ui-value alignment']);
  assert.deepEqual(await jsx('<VStack {...(p.x ? { modifiers: [wrong()] } : {})} />'), ['ui-modifier']);
  assert.deepEqual(await jsx('<View {...(p.x ? { wrong: 1 } : {})} />'), ['react-prop wrong']);
});

test('a side that the source does not show still needs written out props', async () => {
  for (const props of ['p', 'p.x ? { spacing: 4 } : p.rest', 'p.rest ?? {}', 'p.x ? { ...p.rest } : {}'])
    assert.deepEqual(await jsx(`<VStack {...(${props})} />`), ['markup-spread'], props);
  assert.deepEqual(await jsx('<Host {...p} colorScheme="dark" />'), ['markup-spread']);
  assert.deepEqual(await jsx('<View {...p} />'), []);
});

test('a style inside a spread choice is checked like a style prop', async () => {
  // A name that the CSS engine does not know, and a value that is not of the property's type.
  for (const [style, error] of [
    ['{ backfaceVisibility: "hidden" }', 'react-style backfaceVisibility'],
    ['{ opacity: true }', 'react-style opacity'],
  ]) {
    assert.deepEqual(await jsx(`<View style={${style}} />`), [error]);
    const bad = `{ style: ${style} }`;
    for (const props of [`p.on ? ${bad} : {}`, `p.on ? {} : ${bad}`, `p.on && ${bad}`, `p.on ? ${bad} : p.rest`])
      assert.deepEqual(await jsx(`<View {...(${props})} />`), [error], props);
  }
  assert.deepEqual(await jsx('<View {...(p.on ? { style: { flex: 1 } } : {})} />'), []);
});

test('a side for another target is not checked', async () => {
  const on = (os: string) =>
    jsx(`<View {...(Platform.OS === "${os}" ? { style: { backfaceVisibility: "hidden" } } : {})} />`);
  assert.deepEqual(await on('web'), []);
  assert.equal((await on('ios')).length, 1);
});

test('ArrangementView takes the props of its type', async () => {
  const panes = (props: string) => jsx(`<ArrangementView ${props}><Text>a</Text><Text>b</Text></ArrangementView>`);
  for (const arrangement of ['split', 'overlay'])
    for (const axes of ['horizontal', 'vertical', 'both'])
      assert.deepEqual(await panes(`arrangement="${arrangement}" axes="${axes}" modifiers={[font({ size: 20 })]}`), []);
  assert.deepEqual(await panes('arrangement="stack"'), ['ui-value arrangement']);
  assert.deepEqual(await panes('axes="all"'), ['ui-value axes']);
  assert.deepEqual(await panes('spacing={4}'), ['ui-prop spacing']);
});
