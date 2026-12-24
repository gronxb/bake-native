import { expect, test } from 'vitest';
import { migratePrimitives } from './migrate-primitives.ts';

test.each([
  ['<div class="trap"><div /></div>', '.trap { height: 30px; }', 'display: block;'],
  ['<div class="title">Long title</div>', '.title { text-overflow: ellipsis; }', 'display: block;'],
  ['<div class="tile"><span class="badge">x</span></div>', '.tile { overflow: hidden; }', 'display: block;'],
  ['<div class="row" />', '.row { display: flex; gap: 4px; }', 'flex-direction: row;'],
  ['<div class="pill" />', '.pill { width: 112px; border: 1px solid; }', 'box-sizing: content-box;'],
  ['<button class="action">Save</button>', '.action { width: 150px; }', 'line-height: normal; text-align: center;'],
  ['<h3 class="title">Form</h3>', '.title { margin: 0; }', 'font-weight: bold;'],
  ['<p class="sample">Sample</p>', '.sample { font-weight: 500; }', 'margin: 1em 0;'],
])('preserves the formatting context of %s in scoped CSS', (markup, css, expected) => {
  const source = 'function Screen() @{ <main>' + markup + '<style>' + css + '</style></main> }';
  const result = migratePrimitives('Screen.tsrx', source);
  expect(result.code).toContain(expected);
  expect(migratePrimitives('Screen.tsrx', result.code).code).toBe(result.code);
});

test.each([
  [
    '<img src={photo} width="90" height="30" />',
    "<image source={photo} style={{ width: 90, height: 30, objectFit: 'fill' }} />",
  ],
  [
    '<p>Thanks,<br />Maya</p>',
    "<text style={{ marginTop: '1em', marginBottom: '1em' }}>Thanks,<text style={{ whiteSpace: 'pre' }}>{'\\n'}</text>Maya</text>",
  ],
  ['<input type="range" min="0" max="10" value="3" />', '<slider appearance="native" min={0} max={10} value={3} />'],
  ['<input type="checkbox" checked={on} />', '<switch accessibilityRole="checkbox" value={on} />'],
])('retains appearance when converting %s', (source, code) => {
  expect(migratePrimitives('Screen.tsrx', source)).toMatchObject({ code, flags: [] });
});

test('does not silently discard the top layer of a manual popover', () => {
  const source = '<div popover="manual" ref={menu}>Menu</div>';
  expect(migratePrimitives('Screen.tsrx', source)).toMatchObject({
    code: source,
    flags: [{ message: expect.stringContaining('Overlay') }],
  });
});

test.each([
  [
    '<input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />',
    '<switch accessibilityRole="checkbox" value={notify} onValueChange={setNotify} />',
  ],
  ['<input type="search" placeholder="Find" />', '<input accessibilityRole="searchbox" placeholder="Find" />'],
])('preserves the accessible control and controlled change handler for %s', (source, code) => {
  expect(migratePrimitives('Screen.tsrx', source)).toMatchObject({ code, flags: [] });
});

test('converts a controlled picker without an extra layout box on web', () => {
  const source =
    '<select value={size} aria-label="Size" onChange={(e) => setSize(e.target.value)}><option value="s">Small</option><option value="m">Medium</option></select>';
  const code = `import { Picker } from '@bake-native/octane/ui';\n<Picker appearance="native" selectedValue={size} accessibilityLabel="Size" onValueChange={setSize}><Picker.Item value="s" label="Small" /><Picker.Item value="m" label="Medium" /></Picker>`;
  expect(migratePrimitives('Screen.tsrx', source)).toMatchObject({ code, flags: [] });
  expect(migratePrimitives('Screen.tsrx', code)).toEqual({ code, flags: [], converted: 0 });
});

test.each([
  '<img width="40" src={a} source={b} />',
  '<input type="range" aria-label="Volume" accessibilityLabel="Sound" value="5" />',
  '<input type="checkbox" checked={v} onChange={eventHandler} />',
  '<select multiple value={size}><option value="s">Small</option></select>',
])('leaves ambiguous props in %s intact for manual migration', (source) => {
  const result = migratePrimitives('Screen.tsrx', source);
  expect(result.flags.length).toBeGreaterThan(0);
  expect(result.code).toBe(source);
});

test('keeps class defaults in the scope that declared them', () => {
  const source =
    'function Title() @{ <div class="x">A</div> }\nfunction Card() @{ <view class="x"><style>.x { height: 20px; }</style></view> }';
  expect(migratePrimitives('Screen.tsrx', source).code).toContain('.x { height: 20px; }');
});

test.each([
  ['<input type="search" class="field" />', '.field { width: 240px; }', 'padding: 4px 8px;'],
  ['<button class="btn">Tap</button>', '.btn { align-self: flex-start; }', 'padding: 4px 12px;'],
  [
    '<section class="shape pill" />',
    '.shape { width: 56px; } .pill { width: 112px; border: 1px solid; }',
    '.pill { box-sizing: content-box;',
  ],
  [
    '<div class="tile"><span class="badge">x</span></div>',
    '.tile { width: 80px; } .badge { border: 4px solid transparent; }',
    '<text class="badge">x</text>',
  ],
  [
    '<div class="wrap"><div class="inner" /></div>',
    '.wrap { width: 400px; } .inner { margin: 30px; }',
    '.wrap { display: block;',
  ],
  [
    '<div class="row"><p class="word">x</p></div>',
    '.row p { margin: 0; } .word { width: 120px; }',
    '.row > * { margin: 0; } .word { width: 120px; }',
  ],
  [
    '<div class="group"><div class="header" /></div>',
    '.header { background: red; } .group div { background: blue; }',
    '.header { background: red; } .group * { background: blue; }',
  ],
  [
    '<ul class="items"><li class="item">One</li></ul>',
    '.items { list-style: none; } .item { line-height: 20px; } .item::before { content: "1"; }',
    '.item { display: block; line-height: 20px; } .item::before',
  ],
])('preserves scoped control, list and descendant defaults for %s', (markup, css, expected) => {
  const source = 'function App() @{ <main>' + markup + '<style>' + css + '</style></main> }';
  const result = migratePrimitives('App.tsrx', source);
  expect(result.flags).toEqual([]);
  expect(result.code).toContain(expected);
  expect(migratePrimitives('App.tsrx', result.code).code).toBe(result.code);
});

test('retains the form name and submission value of a checkbox separately from its checked state', () => {
  const source = '<input type="checkbox" name="topics" value="news" checked={news} onChange={() => toggle("news")} />';
  const code =
    '<switch accessibilityRole="checkbox" name="topics" formValue="news" value={news} onValueChange={() => toggle("news")} />';
  expect(migratePrimitives('Settings.tsrx', source)).toMatchObject({ code, flags: [] });
});

test.each([
  ['Settings.tsrx', '<input type="radio" checked={active} onChange={() => setActive(true)} />'],
  [
    'Settings.tsrx',
    '<input type="radio" name="density" value="compact" checked={compact} onChange={() => setDensity("compact")} />',
  ],
  ['Settings.tsrx', '<input type="radio" name="density" value="compact" />'],
])('reports a radio button as manual work: %s %s', (file, source) => {
  const result = migratePrimitives(file, source);
  expect(result.code).toBe(source);
  expect(result.flags).toHaveLength(1);
  expect(result.flags[0]!.message).toContain('Use a Pressable with accessibilityRole="radio"');
  expect(result.flags[0]!.message).not.toContain('Switch');
});

test('removes the unsupported marker declaration after converting a markerless list', () => {
  const source =
    'function App() @{ <main><ul class="items"><li>One</li></ul><style>.items { margin: 0; list-style: none; padding: 0; }</style></main> }';
  const { code } = migratePrimitives('App.tsrx', source);
  expect(code).toContain('<view role="list" class="items"><view role="listitem">One</view></view>');
  expect(code).toContain('.items { display: block; margin: 0; padding: 0; }');
});

test('respects global resets and does not reintroduce defaults in a later rule', () => {
  const source = 'function App() @{ <main><p class="copy">Hi</p><div class="item">Card</div></main> }';
  const css =
    '* { box-sizing: border-box; } p, h2 { margin: 0; } .copy { color: red; } .item { display: flex; } .item { width: 30px; padding: 2px; }';
  expect(migratePrimitives('App.tsrx', source, css).css).toBe(
    css.replace('display: flex;', 'flex-direction: row; display: flex;'),
  );
});

test('does not override an auto image dimension supplied by the stylesheet', () => {
  const source =
    'function App() @{ <main><img class="fluid" src={photo} width="120" height="80" /><style>.fluid { max-width: 100%; height: auto; }</style></main> }';
  expect(migratePrimitives('App.tsrx', source).code).toContain(
    '<image class="fluid" source={photo} style={{ width: 120 }} />',
  );
});

test('imports a relative asset once for all occurrences of a local image', () => {
  const source =
    'function Photos() @{ <div><img src="./img/photo.png" /><img src="./img/photo.png" width="60" /></div> }';
  const code =
    "import imageSource1 from './img/photo.png';\nfunction Photos() @{ <view><image source={imageSource1} /><image source={imageSource1} style={{ width: 60 }} /></view> }";
  expect(migratePrimitives('Photos.tsrx', source)).toMatchObject({ code, flags: [] });
});

test('keeps the global box model when adding a flex direction to scoped styles', () => {
  const source =
    'function App() @{ <main><div class="row"><div /></div><style>.row { display: flex; width: 340px; padding: 14px; }</style></main> }';
  const result = migratePrimitives('App.tsrx', source, '* { box-sizing: border-box; }');
  expect(result.code).toContain('.row { flex-direction: row; display: flex; width: 340px; padding: 14px; }');
});

test('a selector that matched no section cannot start painting converted views', () => {
  const source = 'function App() @{ <main class="case"><section class="pill" /><section class="circle" /></main> }';
  const css = '.pill { background: blue; } .case div { background: red; }';
  expect(migratePrimitives('App.tsrx', source, css).css?.trim()).toBe('.pill { background: blue; }');
});

test('retains the text of a checkbox label and gives its control an accessible name', () => {
  const source =
    'function App() @{ <label class="row"><input type="checkbox" checked={on} /><span>Notify me</span></label> }';
  const result = migratePrimitives('App.tsrx', source);
  expect(result.code).toContain(
    '<view class="row"><switch accessibilityLabel="Notify me" accessibilityRole="checkbox" value={on} /><text>Notify me</text></view>',
  );
  expect(result.flags).toEqual([]);
});

test('keeps input handlers working through the TextInput value callback', () => {
  const source = '<input type="text" value={name} onInput={(e) => setName(e.target.value)} />';
  expect(migratePrimitives('App.tsrx', source).code).toBe(
    "<input value={name} onChangeText={setName} style={{ boxSizing: 'content-box' }} />",
  );
});

test('keeps emphasis on inline runs inside paragraphs', () => {
  const source = '<p>Try <strong>now</strong> or <em>later</em>.</p>';
  expect(migratePrimitives('App.tsrx', source).code).toBe(
    "<text style={{ marginTop: '1em', marginBottom: '1em' }}>Try <text style={{ fontWeight: 'bold' }}>now</text> or <text style={{ fontStyle: 'italic' }}>later</text>.</text>",
  );
});

test('converts a flex item label and keeps a markerless row horizontal', () => {
  const source = 'function Item() @{ <li class="row"><span>A</span><span>B</span></li> }';
  const css = 'ul, ol { padding: 0; list-style: none; } .row { display: flex; gap: 10px; }';
  const result = migratePrimitives('Item.tsrx', source, css);
  expect(result.code).toContain('<view role="listitem" class="row"><text>A</text><text>B</text></view>');
  expect(result.css).toContain('.row { flex-direction: row; display: flex; gap: 10px; }');
});

test('keeps conditional text children in a flex row', () => {
  const source =
    'function Row() @{ <div class="row">@if (show) { <span>Hi</span> }<style>.row { display: flex; }</style></div> }';
  expect(migratePrimitives('Row.tsrx', source).code).toContain('@if (show) { <text>Hi</text> }');
});

test('gives static unchecked and first-option controls independent Octane state', () => {
  const source = `import { useState } from 'octane';
function App() @{
  <main>
    <label><input type="checkbox" data-testid="notify" />{' Notify'}</label>
    <select aria-label="Size"><option value="s">Small</option></select>
  </main>
}`;
  const result = migratePrimitives('App.tsrx', source);
  expect(result.flags).toEqual([]);
  expect(result.code).toContain('const [control1, setControl1] = useState(false);');
  expect(result.code).toContain('const [control2, setControl2] = useState("s");');
  expect(result.code).toContain(
    '<switch value={control1} onValueChange={setControl1} accessibilityLabel="Notify" accessibilityRole="checkbox" testID="notify" />',
  );
  expect(result.code).toContain(
    '<Picker appearance="native" selectedValue={control2} onValueChange={setControl2} accessibilityLabel="Size">',
  );
  expect(migratePrimitives('App.tsrx', result.code).code).toBe(result.code);
});

test('promotes a manual panel opened unconditionally on mount without adding a web layout box', () => {
  const source = `import { useEffect, useRef } from 'octane';
function Screen() @{
  const menu = useRef(null);
  useEffect(() => { menu.current?.showPopover(); }, []);
  <main>
    <div popover="manual" ref={menu} class="panel">Menu</div>
    <style>.panel { font-size: 14px; } .panel::backdrop { background-color: rgba(0, 0, 0, 0.2); }</style>
  </main>
}`;
  const result = migratePrimitives('Screen.tsrx', source);
  expect(result.flags).toEqual([]);
  expect(result.code).toContain(
    '<OverlayPanel backdropColor="rgba(0, 0, 0, 0.2)"><view class="panel">Menu</view></OverlayPanel>',
  );
  expect(result.code).toContain('position: fixed;');
  expect(result.code).toContain('padding: 0.25em;');
  expect(result.code).not.toContain('showPopover');
  expect(migratePrimitives('Screen.tsrx', result.code).code).toBe(result.code);
  const dynamic = source.replace('menu.current', 'if (open) menu.current');
  expect(migratePrimitives('Screen.tsrx', dynamic).flags).toHaveLength(1);
});

test('does not drop a popover ref still used by a dismiss action', () => {
  const source = `import { useEffect, useRef } from 'octane';
function Screen() @{
  const menu = useRef(null);
  useEffect(() => { menu.current?.showPopover(); }, []);
  <main>
    <div popover="manual" ref={menu} class="panel">Menu</div>
    <button onClick={() => menu.current?.hidePopover()}>Dismiss</button>
    <style>.panel { font-size: 14px; }</style>
  </main>
}`;
  const result = migratePrimitives('Screen.tsrx', source);
  expect(result.code).toContain('const menu = useRef(null);');
  expect(result.flags).toHaveLength(1);
});
