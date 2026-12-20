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
    code: react('View') + '<View' + extra + props + '></View>',
    converted: 1,
    flags: [],
  });
});

test.each([1, 2, 3, 4, 5, 6])('preserves heading level %i and nested text', (n) => {
  const before = '<h' + n + '><span>Hi</span></h' + n + '>';
  expect(migratePrimitives('A.jsx', before)).toEqual({
    code: react('Text') + '<Text accessibilityRole="heading" aria-level={' + n + '}><Text>Hi</Text></Text>',
    converted: 2,
    flags: [],
  });
});

test.each([
  [
    '<img src={url} alt="A" className="x" style={s} data-testid="pic" />',
    'Image',
    '<Image source={url} alt="A" className="x" style={s} testID="pic" />',
  ],
  ['<button type="button" onClick={go}>Go</button>', 'Pressable', '<Pressable onPress={go}>Go</Pressable>'],
  ['<input type="text" value={name} />', 'TextInput', '<TextInput value={name} />'],
  ['<textarea class="field" />', 'TextInput', '<TextInput multiline class="field" />'],
  ['<textarea multiline />', 'TextInput', '<TextInput multiline />'],
  ['<nav role="group" aria-label="x"/>', 'View', '<View role="group" aria-label="x"/>'],
  ['<h3 role="heading" aria-level={2} />', 'Text', '<Text role="heading" aria-level={2} />'],
  ['<Text><span>Hi</span></Text>', 'Text', '<Text><Text>Hi</Text></Text>'],
  ['<p><span>{message}</span></p>', 'Text', '<Text><Text>{message}</Text></Text>'],
  ['<main accessibilityRole="region" />', 'View', '<View accessibilityRole="region" />'],
])('rewrites %s and is idempotent', (before, primitive, after) => {
  const result = migratePrimitives('Card.tsx', before);
  expect(result.code).toBe(react(primitive) + after);
  expect(result.flags).toEqual([]);
  expect(migratePrimitives('Card.tsx', result.code)).toEqual({ ...result, converted: 0 });
});

test('merges imports, preserves existing aliases and handles Octane class and event expressions', () => {
  const prefix = "import { Text as Copy } from '@bake-native/octane';\n";
  const before =
    prefix + 'const ui = <div class="x"><Copy><span>Hi</span></Copy><button onClick={() => save()}/></div>';
  expect(migratePrimitives('A.tsrx', before)).toEqual({
    code:
      prefix.replace('Text as Copy', 'View, Pressable, Text as Copy') +
      'const ui = <View class="x"><Copy><Copy>Hi</Copy></Copy><Pressable onPress={() => save()}/></View>',
    converted: 3,
    flags: [],
  });
});

test('keeps directives and CRLF, avoids binding collisions and type-only imports', () => {
  const before =
    "'use client';\r\nimport type { View } from '@bake-native/react';\r\nconst f = (Text) => <div><p /></div>";
  const result = migratePrimitives('Card.tsx', before);
  expect(result.code).toBe(
    before
      .replace('import type', react('View as BakeView, Text as BakeText').trim() + '\r\nimport type')
      .replace('<div><p /></div>', '<BakeView><BakeText /></BakeView>'),
  );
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
    code: "import { Text } from '@bake-native/octane';\nexport function Card() @{\n  <Text><Text>Text</Text></Text>\n}",
  });
});

test('avoids shadowed aliases in nested functions', () => {
  const before = react('View as Box') + 'function App(Box) { return <div/> }';
  expect(migratePrimitives('Card.tsx', before).code).toBe(
    react('View as BakeView, View as Box') + 'function App(Box) { return <BakeView/> }',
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
