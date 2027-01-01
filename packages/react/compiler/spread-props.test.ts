import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import React from 'react';
import { test, vi } from 'vitest';
import { transformWithOxc } from 'vite';
import * as checkedHost from '../src/checked-host.js';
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

async function compileIcon(code: string, target: string, scope: Record<string, unknown> = {}) {
  const transformed = reactChecks(process.cwd(), target).plugin.transform.handler(code, resolve('src/App.tsx'));
  const compiled = await transformWithOxc(transformed?.code ?? code, 'App.tsx', { jsx: { runtime: 'classic' } });
  const body = compiled.code.replace(/^(?:\/\*.*?\*\/ )?import .*$/gm, '').replace('export const Icon', 'const Icon');
  return new Function('React', '__bakeCheckedHost', ...Object.keys(scope), body + '\nreturn Icon;')(
    React,
    checkedHost,
    ...Object.values(scope),
  );
}

test.each(['web', 'ios', 'android', 'macos', 'windows'])('shared SVG spreads validate props on %s', async (target) => {
  assert.deepEqual(await diagnostics(icon, target), []);
  const bad = icon.replace('/>', 'badAttr="x" />');
  assert.deepEqual(
    (await diagnostics(bad, target)).map(({ id, subject, file, line, column }) => [id, subject, file, line, column]),
    [['attribute-unknown', 'badAttr', 'src/App.tsx', 1, 48]],
  );

  const Icon = await compileIcon(icon, target);
  const props = { viewBox: '0 0 8 8', width: 8 };
  assert.deepEqual(Icon(props).props, props);
  assert.throws(() => Icon({ 'data-bake-view': 'private' }), /reserved native view attribute data-bake-view/);
});

test('web checks a shared SVG spread once, between the surrounding attributes', async () => {
  const Icon = await compileIcon(icon.replace('{...props}', 'width={1} {...props()} height={3}'), 'web');
  const read = vi.fn(() => ({ width: 2, height: 2, badSvgAttr: true }));
  const warn = vi.fn();
  vi.stubGlobal('__bakeReportWarning', warn);
  try {
    assert.deepEqual(Icon(read).props, { width: 2, height: 3 });
    assert.equal(read.mock.calls.length, 1);
    assert.equal(warn.mock.calls.length, 1);
    assert.match(warn.mock.calls[0][0].message, /badSvgAttr/);
    vi.stubGlobal('__bakeStrictHost', true);
    assert.throws(() => Icon(read), /badSvgAttr/);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('web leaves browser-only SVG spreads alone and still rejects other shared host spreads', async () => {
  const checks = reactChecks(process.cwd(), 'web');
  for (const file of ['src/App.web.tsx', 'node_modules/icons/Icon.tsx']) {
    assert.deepEqual(await diagnostics(icon, 'web', file), []);
    assert.ok(!checks.plugin.transform.handler(icon, resolve(file)));
  }
  assert.deepEqual(
    (await diagnostics(icon.replace('<svg', '<path'), 'web')).map((e) => e.id),
    ['markup-spread'],
  );
});

test('web also checks SVG spreads after the build lowers the root to an aliased Svg import', async () => {
  const checks = reactChecks(process.cwd(), 'web');
  const lowered = checks.lowerViews('const Svg = 1; ' + icon, resolve('src/App.tsx'), 'web', true);
  assert.match(lowered.code, /import { Svg as BakeSvg } from '@bake-native\/react'/);
  const Icon = await compileIcon(lowered.code, 'web', { BakeSvg: 'svg' });
  assert.deepEqual(Icon({ width: 8 }).props, { width: 8 });
  assert.throws(() => Icon({ 'data-bake-view': 'private' }), /reserved native view attribute data-bake-view/);
});

const Own = () => null;
const View = () => null;

test.each([
  ['Svg', 'Own', 1],
  ['Svg', 'View', 2],
  ['Root', 'Own', 3],
  ['Alias', 'View', 4],
  ["'svg'", 'View', 5],
])('web checks a spread on `%s : %s` only while the tag is the SVG root', async (root, other, line) => {
  const Icon = await compileIcon(
    // A warning is reported once for each place, so each case has a line of its own.
    '\n'.repeat(line) +
      "import { Svg, Svg as Root, View } from '@bake-native/react'; import { Own } from './Own'; const Alias = Svg; " +
      `export const Icon = ({ icon, ...props }) => { const T = icon ? ${root} : ${other}; return <T {...props} />; };`,
    'web',
    { Svg: 'svg', Root: 'svg', View, Own },
  );
  const props = { onPress: () => {}, testID: 'icon', pointerEvents: 'none', customProp: 1 };
  const warn = vi.fn();
  vi.stubGlobal('__bakeReportWarning', warn);
  try {
    for (const strict of [false, true]) {
      vi.stubGlobal('__bakeStrictHost', strict);
      const element = Icon({ icon: false, ...props });
      assert.equal(element.type, { Own, View }[other]);
      assert.deepEqual(element.props, props);
      assert.equal(warn.mock.calls.length, 0);
    }
    assert.throws(() => Icon({ icon: true, width: 8, customProp: 1 }), /customProp/);
    vi.stubGlobal('__bakeStrictHost', false);
    const element = Icon({ icon: true, width: 8, customProp: 1 });
    assert.equal(element.type, 'svg');
    assert.deepEqual(element.props, { width: 8 });
    assert.equal(warn.mock.calls.length, 1);
    assert.match(warn.mock.calls[0][0].message, /customProp/);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('web checks a spread on a renamed Svg import', async () => {
  const Icon = await compileIcon(
    "import { Svg as Root } from '@bake-native/react'; const Alias = Root; export const Icon = (props) => <Alias {...props} />;",
    'web',
    { Root: 'svg' },
  );
  assert.deepEqual(Icon({ width: 8 }).props, { width: 8 });
  assert.throws(() => Icon({ 'data-bake-view': 'private' }), /reserved native view attribute data-bake-view/);
});
