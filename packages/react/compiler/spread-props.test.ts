import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test, vi } from 'vitest';
import { transformWithOxc } from 'vite';
import { reactChecks } from './compiler.ts';

async function check(body: string, target = 'ios') {
  // One line, every source column live, as in the identity transform before tree shaking.
  const code =
    "import { View, Pressable } from '@bake-native/react'; import { Platform } from '@bake-native/react'; " +
    "import { ArrangementView, font, foregroundStyle, Host, Image, Text, VStack } from '@bake-native/react/ui/swift-ui'; " +
    body;
  const errors = await diagnostics(code, target);
  return errors.map((e) => [e.id, e.subject].filter(Boolean).join(' '));
}

async function diagnostics(code: string, target: string, file = 'src/App.tsx') {
  const checks = reactChecks(process.cwd(), target);
  const map = {
    version: 3,
    sources: [file],
    sourcesContent: [code],
    names: [],
    mappings: 'AAAA' + ',CAAC'.repeat(code.length - 1),
  };
  await checks.plugin.generateBundle.call(
    { getModuleIds: () => [], getModuleInfo: () => null },
    { dir: process.cwd() },
    { 'app.js': { type: 'chunk', fileName: 'app.js', code, map } },
  );
  return checks.errors;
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

const icon = 'export const Icon = (props) => <svg {...props} />;';
const TARGETS = ['web', 'ios', 'android', 'macos', 'windows'];

test.each(TARGETS)(
  'a shared <svg> takes a spread and still has its written attributes checked on %s',
  async (target) => {
    assert.deepEqual(await diagnostics(icon, target), []);
    for (const [written, column] of [
      ['<svg {...props} badAttr="x" />', 48],
      ['<svg badAttr="x" {...props} />', 37],
    ] as const)
      assert.deepEqual(
        (await diagnostics(icon.replace('<svg {...props} />', written), target)).map((e) => [
          e.id,
          e.subject,
          e.file,
          e.line,
          e.column,
        ]),
        [['attribute-unknown', 'badAttr', 'src/App.tsx', 1, column]],
      );
  },
);

test('only <svg> takes a spread on web', async () => {
  for (const tag of ['path', 'g', 'div', 'span'])
    assert.deepEqual(
      (await diagnostics(icon.replace('<svg', `<${tag}`), 'web'))
        .filter((e) => e.id === 'markup-spread')
        .map((e) => [e.line, e.column]),
      [[1, 34 + tag.length]],
      tag,
    );
  for (const file of ['src/App.web.tsx', 'node_modules/icons/Icon.tsx'])
    assert.deepEqual(await diagnostics(icon, 'web', file), []);
});

const SVG_IMPORTS = "import { Svg, Svg as Root, View } from '@bake-native/react'; import { Own } from './Own'; ";

test('the web build adds no call to an SVG root with a spread', () => {
  const { transform } = reactChecks(process.cwd(), 'web').plugin;
  for (const code of [
    icon,
    SVG_IMPORTS + 'export const Icon = (props) => <Svg {...props} />;',
    SVG_IMPORTS + 'const Alias = Root; export const Icon = (props) => <Alias {...props} />;',
    SVG_IMPORTS + 'export const Icon = ({ icon, ...p }) => { const T = icon ? Svg : Own; return <T {...p} />; };',
    SVG_IMPORTS + 'export const Icon = ({ icon, ...p }) => { const T = icon ? Svg : View; return <T {...p} />; };',
  ])
    assert.ok(!transform.handler(code, resolve('src/App.tsx')), code);
});

test('an <svg> on web renders every value of a spread, which it reads once and in order', async () => {
  const code = icon.replace('{...props}', 'width={1} {...props()} height={3}');
  const lowered = reactChecks(process.cwd(), 'web').lowerViews(code, resolve('src/App.tsx'), 'web', true);
  const { code: js } = await transformWithOxc(lowered.code, 'App.tsx', { jsx: { runtime: 'classic' } });
  const name = /import \{ Svg(?: as (\w+))? \}/.exec(js)![1] ?? 'Svg';
  const body = js.replace(/^(?:\/\*.*?\*\/ )?import .*$/gm, '').replace('export const Icon', 'const Icon');
  // On web the package exports Svg as the string 'svg'.
  const Icon = new Function('React', name, `${body}\nreturn Icon;`)(React, 'svg');
  const passed = {
    viewBox: '0 0 8 8',
    width: 2,
    height: 2,
    cursor: 'pointer',
    style: { display: 'block', cursor: 'pointer', transition: 'opacity 1s' },
    onMouseEnter: () => {},
  };
  const read = vi.fn(() => passed);
  const error = vi.spyOn(console, 'error');
  const warn = vi.spyOn(console, 'warn');
  try {
    const element = Icon(read);
    assert.equal(read.mock.calls.length, 1);
    assert.equal(element.type, 'svg');
    assert.deepEqual(element.props, { ...passed, height: 3 });
    assert.equal(
      renderToStaticMarkup(element),
      '<svg width="2" viewBox="0 0 8 8" height="3" cursor="pointer" ' +
        'style="display:block;cursor:pointer;transition:opacity 1s"></svg>',
    );
    assert.equal(error.mock.calls.length + warn.mock.calls.length, 0);
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
});
