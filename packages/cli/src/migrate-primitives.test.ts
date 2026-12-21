import { expect, test } from 'vitest';
import { migratePrimitives } from './migrate-primitives.ts';

const react = (names: string) => 'import { ' + names + " } from '@bake-native/react';\n";

test.each([
  ['div', ''],
  ['section', ''],
  ['header', 'banner'],
  ['footer', 'contentinfo'],
  ['main', 'main'],
  ['nav', 'navigation'],
  ['article', 'article'],
  ['aside', 'complementary'],
])('converts <%s> and preserves landmark semantics', (tag, role) => {
  const props = ' className="a" style={style} testID="b" aria-label="menu"';
  const extra = role ? ' accessibilityRole="' + role + '"' : '';
  expect(migratePrimitives('A.tsx', '<' + tag + props + '></' + tag + '>')).toEqual({
    code: '<view' + extra + props + '></view>',
    converted: 1,
    flags: [],
  });
});

test.each([1, 2, 3, 4, 5, 6])('preserves heading level %i and nested text', (n) => {
  const before = '<h' + n + '><span>Hi</span></h' + n + '>';
  expect(migratePrimitives('A.jsx', before)).toEqual({
    code: '<text accessibilityRole="heading" aria-level={' + n + '}><text>Hi</text></text>',
    converted: 2,
    flags: [],
  });
});

test.each([
  [
    '<img src={url} alt="A" className="x" style={s} data-testid="pic" />',
    '<image source={url} alt="A" className="x" style={s} testID="pic" />',
  ],
  ['<button type="button" onClick={go}>Go</button>', '<pressable onPress={go}>Go</pressable>'],
  ['<input type="text" value={name} />', '<input value={name} />'],
  ['<textarea class="field" />', '<input multiline class="field" />'],
  ['<textarea multiline />', '<input multiline />'],
  ['<nav role="group" aria-label="x"/>', '<view role="group" aria-label="x"/>'],
  ['<h3 role="heading" aria-level={2} />', '<text role="heading" aria-level={2} />'],
  ['<Text><span>Hi</span></Text>', '<Text><text>Hi</text></Text>'],
  ['<p><span>{message}</span></p>', '<text><text>{message}</text></text>'],
  ['<main accessibilityRole="region" />', '<view accessibilityRole="region" />'],
])('rewrites %s and is idempotent', (before, after) => {
  const result = migratePrimitives('Card.tsx', before);
  expect(result.code).toBe(after);
  expect(result.flags).toEqual([]);
  expect(migratePrimitives('Card.tsx', result.code)).toEqual({ ...result, converted: 0 });
});

test.each([
  ['react', 'tsx'],
  ['octane', 'tsrx'],
])('%s migrates aliases and SVG once while retaining generic and value uses', (renderer, ext) => {
  const file = 'App.' + ext;
  const pkg = '@bake-native/' + renderer;
  const before = `import { View as Box, List as Rows, Text as Copy, Svg as Icon, type ViewRef, Pressable } from '${pkg}';
const Button = Pressable;
const ui = <Box><Copy><span>Hi</span></Copy><Pressable/><Rows<T> data={rows}/><Rows/>
  <Icon><g><text x="1">Hi</text></g><svg-text>Label</svg-text></Icon><textarea/><input/></Box>`;
  const after = `import { List as Rows, type ViewRef, Pressable } from '${pkg}';
const Button = Pressable;
const ui = <view><text><text>Hi</text></text><pressable/><Rows<T> data={rows}/><list/>
  <svg><g><svg-text x="1">Hi</svg-text></g><svg-text>Label</svg-text></svg><input multiline/><input/></view>`;
  expect(migratePrimitives(file, before)).toEqual({ code: after, converted: 8, flags: [] });
  expect(migratePrimitives(file, after)).toEqual({ code: after, converted: 0, flags: [] });
  expect(migratePrimitives('App.web.' + ext, before)).toEqual({ code: before, converted: 0, flags: [] });
});

test('keeps directives, CRLF, type-only imports and unrelated components', () => {
  const prefix = "'use client';\r\nimport type { View } from '@bake-native/react';\r\n";
  const before = prefix + react('Text as Copy').replace('\n', '\r\n') + 'const f = (Text) => <div><Text/><Copy/></div>';
  expect(migratePrimitives('Card.tsx', before).code).toBe(prefix + 'const f = (Text) => <view><Text/><text/></view>');
});

test.each([
  ['<div>Hi <Icon /></div>', 'Text'],
  ['<div>Hi {show && <Icon />}</div>', 'Text'],
  ['<p>Hello {ok ? <Icon /> : null}</p>', 'Text'],
  ['<div>Hi <span>there</span></div>', 'Text'],
  ['<span>Hi <img /></span>', 'Text'],
  ['<p>Hello <button /></p>', 'Text'],
  ['<span>Outside</span>', 'Text'],
  ['<form onSubmit={send} />', 'View'],
  ['<a href={url} />', 'Pressable'],
  ...['ul', 'ol', 'li'].map((tag) => ['<' + tag + ' />', 'List']),
  ...['table', 'tr', 'td', 'th', 'thead', 'tbody'].map((tag) => ['<' + tag + ' />', 'View']),
  ['<select />', 'picker'],
  ['<option />', 'picker'],
  ['<iframe />', 'WebView'],
  ['<dialog />', 'Modal'],
  ['<input type="checkbox" />', 'Switch'],
  ['<button type="submit" />', 'Pressable'],
  ['<img src={a} source={b} />', 'Image'],
  ['<button onPress={go} onClick={go} />', 'Pressable'],
  ['document.querySelector(".x")', 'View'],
  ['document.getElementById(id)', 'View'],
  ['window.addEventListener("click", fn)', 'View'],
  ['node.offsetLeft', 'View'],
  ['ref?.offsetTop', 'View'],
  ['document["querySelectorAll"]("a")', 'View'],
])('flags %s at the source location with an alternative', (expression, suggestion) => {
  const before = '// comment\nconst a = ' + expression;
  const result = migratePrimitives('src/App.tsx', before);
  expect(result.flags[0]).toMatchObject({ file: 'src/App.tsx', line: 2, message: expect.stringContaining(suggestion) });
  expect(result.code).toContain(expression.split('>')[0]);
});

test('preserves SVG, strings and comments and ignores unrelated method names', () => {
  const code =
    '// window.addEventListener\nconst text = "<div />"; const icon = <svg><a href="#a"><path /></a></svg>; db.querySelector()';
  expect(migratePrimitives('app.jsx', code)).toEqual({ code, converted: 0, flags: [] });
});

test('rewrites real Octane block syntax and preserves source comments and strings', () => {
  const before = 'export function Card() @{\n  <p><span>Text</span></p>\n}';
  expect(migratePrimitives('Card.tsrx', before)).toEqual({
    converted: 2,
    flags: [],
    code: 'export function Card() @{\n  <text><text>Text</text></text>\n}',
  });
});

test('avoids shadowed aliases in nested functions', () => {
  const before = react('View as Box') + 'function App(Box) { return <div><Box/></div> }';
  expect(migratePrimitives('Card.tsx', before).code).toBe(
    react('View as Box') + 'function App(Box) { return <view><Box/></view> }',
  );
});

test('leaves potentially conflicting spread props available for manual review', () => {
  const code = '<button {...attrs} onClick={go} />';
  expect(migratePrimitives('Card.tsx', code)).toMatchObject({ code, converted: 0, flags: [{ line: 1 }] });
});

test('keeps malformed source unchanged with a parse diagnostic', () => {
  const code = 'const broken = <div>';
  expect(migratePrimitives('bad.tsx', code)).toMatchObject({
    code,
    converted: 0,
    flags: [{ file: 'bad.tsx', message: expect.stringMatching(/parse/i) }],
  });
});

test('migrates text input props once and keeps unsupported controls available for review', () => {
  const before = react('TextInput as Field') + '<><Field type="text" data-testid="name"/><Field type="checkbox"/></>';
  const result = migratePrimitives('Card.tsx', before);
  expect(result.code).toBe(react('TextInput as Field') + '<><input testID="name"/><Field type="checkbox"/></>');
  expect(result.flags).toMatchObject([{ message: expect.stringContaining('Switch') }]);
  expect(migratePrimitives('Card.tsx', result.code)).toEqual({ ...result, converted: 0 });
});

test('keeps unsafe mixed layout intact across passes even when the paragraph could become text', () => {
  const code = '<div>Hello <p>world</p></div>';
  expect(migratePrimitives('App.tsx', code)).toMatchObject({
    code,
    converted: 0,
    flags: [{ message: expect.stringContaining('mixes text') }],
  });
});

test('maps the remaining renderer primitives without touching member or platform imports', () => {
  const before =
    react('ScrollView, Image, Switch, Slider, ActivityIndicator, Modal, WebView, CustomView, Platform') +
    '<ScrollView><Image/><Switch/><Slider/><ActivityIndicator/><Modal/><WebView/><CustomView/><Image.Icon/></ScrollView>';
  expect(migratePrimitives('App.tsx', before)).toEqual({
    code:
      react('Image, Platform') +
      '<scroll-view><image/><switch/><slider/><spinner/><modal/><webview/><custom/><Image.Icon/></scroll-view>',
    converted: 8,
    flags: [],
  });
});
