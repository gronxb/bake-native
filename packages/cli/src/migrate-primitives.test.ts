import { expect, test } from 'vitest';
import { migratePrimitives } from './migrate-primitives.ts';

const react = (names: string) => 'import { ' + names + " } from '@bake-native/react';\n";
const preflight = { contextCss: '@import "tailwindcss";' };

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
  const props = ' className="a" style={{ padding: 8 }} testID="b" aria-label="menu"';
  const extra = role ? ' accessibilityRole="' + role + '"' : '';
  expect(migratePrimitives('A.tsx', '<' + tag + props + '></' + tag + '>')).toEqual({
    code: '<view' + extra + props + '></view>',
    converted: 1,
    flags: [],
  });
});

test.each([
  [1, '2em', '0.67em'],
  [2, '1.5em', '0.83em'],
  [3, '1.17em', '1em'],
  [4, '1em', '1.33em'],
  [5, '0.83em', '1.67em'],
  [6, '0.67em', '2.33em'],
])('preserves heading level %i defaults without reset and drops them under Preflight', (n, size, margin) => {
  const before = '<h' + n + '><span>Hi</span></h' + n + '>';
  expect(migratePrimitives('A.jsx', before)).toEqual({
    code:
      '<text accessibilityRole="heading" aria-level={' +
      n +
      "} style={{ fontSize: '" +
      size +
      "', fontWeight: 'bold', marginTop: '" +
      margin +
      "', marginBottom: '" +
      margin +
      "' }}><text>Hi</text></text>",
    converted: 2,
    flags: [],
  });
  expect(migratePrimitives('A.jsx', before, undefined, preflight)).toEqual({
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
  [
    '<button type="button" onClick={go}>Go</button>',
    "<pressable onPress={go} style={{ fontSize: '0.875em', paddingTop: 4, paddingBottom: 4, paddingLeft: 12, paddingRight: 12, borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(127, 127, 127, 0.32)', borderRadius: 6, backgroundColor: 'rgba(127, 127, 127, 0.16)', textAlign: 'center', alignItems: 'center', justifyContent: 'center', width: 'fit-content' }}>Go</pressable>",
  ],
  ['<input type="text" value={name} />', "<input value={name} style={{ boxSizing: 'content-box' }} />"],
  ['<textarea class="field" />', '<input multiline class="field" style={{ boxSizing: \'content-box\' }} />'],
  ['<textarea multiline />', "<input multiline style={{ boxSizing: 'content-box' }} />"],
  ['<nav role="group" aria-label="x"/>', '<view role="group" aria-label="x"/>'],
  [
    '<h3 role="heading" aria-level={2} />',
    "<text role=\"heading\" aria-level={2} style={{ fontSize: '1.17em', fontWeight: 'bold', marginTop: '1em', marginBottom: '1em' }} />",
  ],
  ['<Text><span>Hi</span></Text>', '<Text><text>Hi</text></Text>'],
  [
    '<p><span>{message}</span></p>',
    "<text style={{ marginTop: '1em', marginBottom: '1em' }}><text>{message}</text></text>",
  ],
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
  <svg><g><svg-text x="1">Hi</svg-text></g><svg-text>Label</svg-text></svg><input multiline style={{ boxSizing: 'content-box' }}/><input/></view>`;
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
    code: "export function Card() @{\n  <text style={{ marginTop: '1em', marginBottom: '1em' }}><text>Text</text></text>\n}",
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

test('row 1: adds flex-row or flexDirection: row only when flex has no authored direction', () => {
  expect(
    migratePrimitives('Row.tsx', '<div className="flex items-center gap-2"><span className="flex-1">Hi</span></div>'),
  ).toEqual({
    code: '<view className="flex flex-row items-center gap-2"><text className="flex-1">Hi</text></view>',
    converted: 2,
    flags: [],
  });
  expect(migratePrimitives('Col.tsx', '<div className="flex flex-col gap-2" />')).toEqual({
    code: '<view className="flex flex-col gap-2" />',
    converted: 1,
    flags: [],
  });
  expect(migratePrimitives('Inline.tsx', "<section style={{ display: 'flex', gap: 8 }} />")).toEqual({
    code: "<view style={{ flexDirection: 'row', display: 'flex', gap: 8 }} />",
    converted: 1,
    flags: [],
  });
  expect(migratePrimitives('InlineCol.tsx', "<div style={{ display: 'flex', flexDirection: 'column' }} />")).toEqual({
    code: "<view style={{ display: 'flex', flexDirection: 'column' }} />",
    converted: 1,
    flags: [],
  });
});

test('row 2: preserves inline-flex row direction and content-fit width across parent layouts', () => {
  // Root / unknown parent -> width: fit-content (w-fit).
  expect(migratePrimitives('Tag.tsx', '<span className="inline-flex items-center gap-1">New</span>')).toEqual({
    code: '<view className="inline-flex flex-row w-fit items-center gap-1">New</view>',
    converted: 1,
    flags: [],
  });
  // Inside a stretching column -> self-start (alignSelf: flex-start).
  expect(migratePrimitives('Stack.tsx', '<div><div className="inline-flex items-center">Pill</div></div>')).toEqual({
    code: '<view><view className="inline-flex flex-row self-start items-center">Pill</view></view>',
    converted: 2,
    flags: [],
  });
  // Inside a flex row -> already fits content width, only flex-row is needed.
  expect(
    migratePrimitives(
      'Bar.tsx',
      '<div className="flex items-center"><div className="inline-flex items-center">Item</div></div>',
    ),
  ).toEqual({
    code: '<view className="flex flex-row items-center"><view className="inline-flex flex-row items-center">Item</view></view>',
    converted: 2,
    flags: [],
  });
});

test('row 3 & 4: respects Tailwind Preflight for buttons, headings and paragraphs', () => {
  const tw = { contextCss: '@import "tailwindcss";' };
  expect(
    migratePrimitives(
      'Btn.tsx',
      '<div className="flex"><button type="button" onClick={go}>Go</button></div>',
      undefined,
      tw,
    ),
  ).toEqual({
    code: "<view className=\"flex flex-row\"><pressable onPress={go} style={{ textAlign: 'center', alignItems: 'center', justifyContent: 'center' }}>Go</pressable></view>",
    converted: 2,
    flags: [],
  });
  expect(
    migratePrimitives(
      'Btn2.tsx',
      '<div className="flex"><button type="button" className="px-3 py-1" onClick={go}>Go</button></div>',
      undefined,
      tw,
    ),
  ).toEqual({
    code: '<view className="flex flex-row"><pressable className="text-center items-center justify-center px-3 py-1" onPress={go}>Go</pressable></view>',
    converted: 2,
    flags: [],
  });
  expect(migratePrimitives('Copy.tsx', '<><h2>Title</h2><p>Body</p></>', undefined, tw)).toEqual({
    code: '<><text accessibilityRole="heading" aria-level={2}>Title</text><text>Body</text></>',
    converted: 2,
    flags: [],
  });
});

test('row 5: adds RN_VIEW_COMPAT_DEFAULTS for react-native View and nothing for BakeNative View', () => {
  const rnBefore = "import { View } from 'react-native';\nconst ui = <View style={{ padding: 8 }} />;";
  const rnAfter =
    "const ui = <view style={{ flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', alignContent: 'flex-start', padding: 8 }} />;";
  expect(migratePrimitives('Screen.tsx', rnBefore)).toEqual({ code: rnAfter, converted: 1, flags: [] });
  expect(migratePrimitives('Screen.tsx', rnAfter)).toEqual({ code: rnAfter, converted: 0, flags: [] });

  const rnPartial =
    "import { View, Text } from 'react-native';\nconst ui = <View style={{ flex: 1, position: 'absolute', minWidth: 10 }}><Text>Hi</Text></View>;";
  expect(migratePrimitives('Screen.tsx', rnPartial)).toEqual({
    code: "import { Text } from 'react-native';\nconst ui = <view style={{ minHeight: 0, alignContent: 'flex-start', flex: 1, position: 'absolute', minWidth: 10 }}><Text>Hi</Text></view>;",
    converted: 1,
    flags: [],
  });

  // BakeNative's own View already matches <view>, so zero styles are added even with dynamic props.
  const bnBefore = "import { View } from '@bake-native/react';\nconst ui = <View className={cls} style={s} />;";
  expect(migratePrimitives('Screen.tsx', bnBefore)).toEqual({
    code: 'const ui = <view className={cls} style={s} />;',
    converted: 1,
    flags: [],
  });
});

test('never converts on a guess: leaves dynamic classes, style spreads and dynamic styles intact with a report', () => {
  for (const snippet of [
    '<div className={cls}>Hi</div>',
    '<div className={`flex ${extra}`}>Hi</div>',
    '<div className={cn("flex", props.class)}>Hi</div>',
    '<div style={style}>Hi</div>',
    '<div style={{ ...base, gap: 4 }}>Hi</div>',
    '<div style={{ display: mode }}>Hi</div>',
    "import { View } from 'react-native';\nconst ui = <View style={styles.card} />;",
  ]) {
    const result = migratePrimitives('Dynamic.tsx', snippet);
    expect(result.code).toBe(snippet);
    expect(result.converted).toBe(0);
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0].message).toMatch(/cannot be determined statically/);
  }
});

test('pre-#235 shadcn search box and breadcrumb keep horizontal rows and skip dynamic nav class', () => {
  const shadcnResetCss = `
    *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border-width: 0; border-style: solid; }
    button, input { font: inherit; color: inherit; background-color: transparent; appearance: none; }
    button { padding: 0; }
    .flex { display: flex; }
  `;
  const search =
    '<div role="button" class="flex h-9 items-center gap-2 px-3"><span class="flex-1">Search settings…</span></div>';
  expect(migratePrimitives('App.tsrx', search, undefined, { contextCss: shadcnResetCss })).toEqual({
    code: '<view role="button" class="flex flex-row h-9 items-center gap-2 px-3"><text class="flex-1">Search settings…</text></view>',
    converted: 2,
    flags: [],
  });

  const breadcrumb = `<nav aria-label="breadcrumb" class={props.class}>
  <div role="list" class="flex flex-wrap items-center gap-1.5">
    <div role="listitem" class="inline-flex items-center gap-1.5">
      <button type="button" class={item.last ? 'border border-transparent font-normal' : 'border border-transparent'} onClick={go}>{item.label}</button>
    </div>
  </div>
</nav>`;
  const res = migratePrimitives('breadcrumb.tsrx', breadcrumb, undefined, { contextCss: shadcnResetCss });
  expect(res.converted).toBe(3);
  expect(res.flags).toHaveLength(1);
  expect(res.flags[0].message).toContain('dynamic class');
  expect(res.code).toContain('<nav aria-label="breadcrumb" class={props.class}>');
  expect(res.code).toContain('<view role="list" class="flex flex-row flex-wrap items-center gap-1.5">');
  expect(res.code).toContain('<view role="listitem" class="inline-flex flex-row items-center gap-1.5">');
  expect(res.code).toContain(
    "class={item.last ? 'text-center items-center justify-center border border-transparent font-normal' : 'text-center items-center justify-center border border-transparent'}",
  );
});

test.each([
  [
    '@media flex display',
    '<div className="row"><p>A</p><p>B</p></div>',
    '@media (min-width: 600px) { .row { display: flex; } }',
    '<div className="row">',
  ],
  [
    '@media flex-direction override on .row',
    '<div className="row"><p>A</p><p>B</p></div>',
    '.row { display: flex; } @media (max-width: 600px) { .row { flex-direction: column; } }',
    '<div className="row">',
  ],
  [
    '@supports flex display',
    '<div className="row"><p>A</p><p>B</p></div>',
    '@supports (display: flex) { .row { display: flex; } }',
    '<div className="row">',
  ],
  [
    ':is(.row) complex pseudo selector',
    '<div className="row"><p>A</p><p>B</p></div>',
    ':is(.row) { display: flex; }',
    '<div className="row">',
  ],
  [
    '[data-row] attribute selector',
    '<div data-row><p>A</p><p>B</p></div>',
    '[data-row] { display: flex; }',
    '<div data-row>',
  ],
  [
    '.wrap > div combinator selector',
    '<div className="wrap"><div><p>A</p><p>B</p></div></div>',
    '.wrap > div { display: flex; }',
    '<div><text',
  ],
  [
    'nested CSS rule .x { .y { display: flex } }',
    '<div className="x"><div className="y"><p>A</p><p>B</p></div></div>',
    '.x { .y { display: flex; } }',
    '<div className="y">',
  ],
  [
    '!important display override',
    '<div className="row"><p>A</p><p>B</p></div>',
    '.row { display: flex !important; } .row { display: block; }',
    '<div className="row">',
  ],
  [
    '@apply flex directive in class rule',
    '<div className="row"><p>A</p><p>B</p></div>',
    '.row { @apply flex; }',
    '<div className="row">',
  ],
  [
    'Tailwind arbitrary property [display:flex]',
    '<div className="[display:flex]"><p>A</p><p>B</p></div>',
    '@import "tailwindcss";',
    '<div className="[display:flex]">',
  ],
  [
    'Tailwind variant group-hover:flex',
    '<div className="group-hover:flex"><p>A</p><p>B</p></div>',
    '@import "tailwindcss";',
    '<div className="group-hover:flex">',
  ],
  [
    'Tailwind prefix(tw) tw:flex',
    '<div className="tw:flex"><p>A</p><p>B</p></div>',
    '@import "tailwindcss" prefix(tw);',
    '<div className="tw:flex">',
  ],
  [
    'read-only CSS class .row { display: flex } never emits inline flexDirection',
    '<div className="row"><p>A</p><p>B</p></div>',
    '.row { display: flex; }',
    '<div className="row">',
  ],
  [
    'CSS all: unset shorthand on button',
    '<button type="button" className="b" onClick={go}>Go</button>',
    '.b { all: unset; }',
    '<button type="button" className="b"',
  ],
  [
    'CSS var() in display property',
    '<div className="row"><p>A</p><p>B</p></div>',
    '.row { display: var(--d); }',
    '<div className="row">',
  ],
  [
    'CSS var() in inline display style',
    "<div style={{ display: 'var(--d)' }}><p>A</p><p>B</p></div>",
    '',
    "<div style={{ display: 'var(--d)' }}>",
  ],
  [
    'CSS var() in non-Tailwind button padding',
    '<button type="button" className="btn" onClick={go}>Go</button>',
    '.btn { padding: var(--pad); }',
    '<button type="button" className="btn"',
  ],
])('reports and leaves unchanged for %s', (_label, source, contextCss, mustKeep) => {
  const result = migratePrimitives('Case.tsx', source, undefined, { contextCss });
  expect(result.flags.length, 'must report uncertain element').toBeGreaterThan(0);
  expect(result.code).toContain(mustKeep);
  expect(result.code).not.toContain("flexDirection: 'row'");
});

test('preserves button borderStyle: solid and keeps grid children stretching without self-start or w-fit', () => {
  const plainBtn = migratePrimitives('PlainBtn.tsx', '<button type="button" onClick={go}>Go</button>');
  expect(plainBtn.flags).toEqual([]);
  expect(plainBtn.code).toContain("borderStyle: 'solid'");

  const tw = { contextCss: '@import "tailwindcss";' };
  const gridBtn = migratePrimitives(
    'Grid.tsx',
    '<div className="grid"><button type="button" className="px-3 py-1" onClick={go}>Save</button></div>',
    undefined,
    tw,
  );
  expect(gridBtn.flags).toEqual([]);
  expect(gridBtn.code).not.toContain('self-start');
  expect(gridBtn.code).not.toContain('w-fit');
  expect(gridBtn.code).toContain('<pressable className="text-center items-center justify-center px-3 py-1"');

  const inlineGridBtn = migratePrimitives(
    'GridInline.tsx',
    "<div style={{ display: 'grid' }}><div style={{ display: 'inline-flex' }}>Tag</div></div>",
  );
  expect(inlineGridBtn.flags).toEqual([]);
  expect(inlineGridBtn.code).not.toContain('alignSelf');
  expect(inlineGridBtn.code).not.toContain('fit-content');
});

test('preserves full-width children in already-flex columns and reports block-flow inline/margin hazards', () => {
  const tw = { contextCss: '@import "tailwindcss";' };
  // Inside an already-flex column, <button> already stretched; do not add self-start.
  const flexColBtn =
    '<div className="flex flex-col gap-2"><button type="button" className="px-3 py-1" onClick={go}>Save</button></div>';
  const flexColRes = migratePrimitives('Col.tsx', flexColBtn, undefined, tw);
  expect(flexColRes.flags).toEqual([]);
  expect(flexColRes.code).not.toContain('self-start');
  expect(flexColRes.code).not.toContain('w-fit');

  // Multiple inline siblings in a non-flex block container would stack vertically in <view>: report & keep intact.
  const inlinePair =
    '<div><button type="button" onClick={go}>A</button><button type="button" onClick={go}>B</button></div>';
  const inlineRes = migratePrimitives('Inline.tsx', inlinePair, undefined, tw);
  expect(inlineRes.converted).toBe(0);
  expect(inlineRes.flags.length).toBeGreaterThan(0);
  expect(inlineRes.code).toBe(inlinePair);

  // Heading/paragraph siblings in a non-flex block container without margin reset would stop collapsing margins: report parent.
  const headings = '<div><h2>A</h2><h2>B</h2></div>';
  const headingsRes = migratePrimitives('Headings.tsx', headings);
  expect(headingsRes.flags.length).toBeGreaterThan(0);
  expect(headingsRes.code).toContain('<div>');
});
