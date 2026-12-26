// The baked first screen of React and Octane apps: it needs visible content and no runtime input.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { app, firstFrame } from './renderer-app.ts';

test('React bake gives a source-level rewrite for runtime input and rejects a throwing first render', (t) => {
  const { build, source } = app(t, 'react');
  source(`import { useEffect, useState } from 'react';
import { Text } from '@bake-native/react';
export default function App() {
  const [clock, setClock] = useState('Loading itinerary');
  useEffect(() => { setClock(String(Date.now())); }, []);
  return <Text>{clock}</Text>;
}`);
  const good = build('ios');
  const frame = firstFrame(good);
  const manifestFile = good.artifacts['manifest.json'];
  const manifest = readFileSync(manifestFile, 'utf8');
  assert.ok(frame.bytes.includes(Buffer.from('Loading itinerary')));
  // An unchanged rebuild must hit the same native frame cache even in a fresh staging directory.
  const firstHbc = readFileSync(good.artifacts['app.hbc']);
  const repeated = build('ios');
  assert.deepEqual(firstFrame(repeated).bytes, frame.bytes);
  assert.deepEqual(readFileSync(repeated.artifacts['app.hbc']), firstHbc);
  source(`import { Text } from '@bake-native/react';
export default function App() {
  return <Text>{Date.now()}</Text>;
}`);
  const clock = build('ios');
  assert.equal(clock.ok, false);
  const read = clock.errors?.find((e) => e.id === 'first-screen-read');
  assert.ok(read, JSON.stringify(clock));
  assert.deepEqual([read.file, read.line], ['src/App.tsx', 3]);
  assert.match(read.message, /Date\.now\(\)/);
  assert.match(read.message, /after the first commit|useEffect|effect/);
  source(`export default function App() {
  throw new Error('Itinerary failed to load');
}`);
  const broken = build('ios');
  assert.equal(broken.ok, false);
  const diagnostics = broken.diagnostics.join('\n');
  assert.match(diagnostics, /ios/i);
  assert.match(diagnostics, /src\/App\.tsx:2:/);
  assert.match(diagnostics, /Itinerary failed to load/);
  assert.match(diagnostics, /deterministic|initial|fallback/i);
  source('export default function App() { return null; }');
  const empty = build('ios');
  assert.equal(empty.ok, false);
  assert.match(empty.diagnostics.join('\n'), /no first (frame|commit)|first screen.*empty/i);
  assert.equal(readFileSync(manifestFile, 'utf8'), manifest);
  const bytecode = readFileSync(good.artifacts['app.hbc']);
  assert.equal(createHash('sha256').update(bytecode).digest('hex'), JSON.parse(manifest).files['app.hbc']);
  assert.deepEqual(readFileSync(frame.file), frame.bytes);
  assert.deepEqual(readdirSync(dirname(good.dir)).sort(), ['ios', 'symbols']);
});

test('a React fixed-height List bakes exactly the requested initial rows', (t) => {
  const { build, source } = app(t, 'react');
  source(`import { List, Text } from '@bake-native/react';
const HEIGHT = 8 * 6;
const data = ['First coffee', 'Second coffee', 'Offscreen coffee'];
export function App() {
  return <List data={data} initialCount={2} itemHeight={HEIGHT}
    renderItem={({ item }) => <Text>{item}</Text>} />;
}`);
  const frame = firstFrame(build('ios'));
  for (const text of ['First coffee', 'Second coffee']) assert.ok(frame.bytes.includes(Buffer.from(text)), text);
  assert.ok(!frame.bytes.includes(Buffer.from('Offscreen coffee')));
});

test('a React first screen requires a default before it can depend on the host props', (t) => {
  const { build, source, configure } = app(t, 'react', ['en', 'ko']);
  source(`export default function App(props) {
  const count = Object.keys(props).length;
  const signedIn = 'account' in props;
  const hasDraft = Object.hasOwn(props, 'draft');
  return <bake-text>{count + Number(signedIn) + Number(hasDraft)}</bake-text>;
}`);
  const rejected = build('ios');
  assert.equal(rejected.ok, false);
  for (const [line, read] of [
    [2, 'host.props'],
    [3, 'props.account'],
    [4, 'props.draft'],
  ]) {
    assert.ok(
      rejected.errors?.some(
        (e) =>
          e.id === 'first-screen-read' &&
          e.file === 'src/App.tsx' &&
          e.line === line &&
          e.message.includes(read) &&
          e.message.includes('deterministic parameter default'),
      ),
      JSON.stringify(rejected),
    );
  }
  source(`import { Component } from 'react';
export class App extends Component {
  static defaultProps = { count: 0 };
  render() { return <bake-text>{this.props.label || this.props.count}</bake-text>; }
}`);
  const cloned = build('ios');
  assert.equal(cloned.ok, false);
  assert.ok(
    cloned.errors?.some(
      (e) =>
        e.id === 'first-screen-read' &&
        e.file === 'src/App.tsx' &&
        e.line === 2 &&
        e.message.includes('parameter default in a function root'),
    ),
    JSON.stringify(cloned),
  );
  source("export default function App({ greeting = 'Welcome' }) { return <bake-text>{greeting}</bake-text>; }");
  for (const locales of [
    ['en', 'ko'],
    ['ko', 'en'],
  ]) {
    configure(locales);
    const frame = firstFrame(build('ios'));
    assert.ok(frame.bytes.includes(Buffer.from('Welcome')));
  }
});

test('a Suspense fallback needs visible first content even inside an empty layout wrapper', (t) => {
  const { root, build, source } = app(t, 'react');
  const screen = (content) => `import { Suspense, use } from 'react';
const profile = new Promise(() => {});
function Profile() { return use(profile); }
export function App() {
  return <bake-container><Suspense fallback={${content}}><Profile /></Suspense></bake-container>;
}`;
  source(screen('null'));
  const empty = build('ios');
  assert.equal(empty.ok, false, 'an empty Suspense fallback builds without first-screen-empty');
  assert.match(empty.diagnostics.join('\n'), /src\/App\.tsx.*no visible first frame.*Suspense fallback/);
  assert.ok(
    empty.errors.some((error) => error.id === 'first-screen-empty' && error.file === 'src/App.tsx' && error.line === 4),
  );

  writeFileSync(join(root, 'src/styles.css'), 'body { margin: 0; background-color: #563416; }');
  source(
    screen("<bake-container style={{position: 'absolute', width: '24px', height: '24px', backgroundColor: 'red'}} />"),
  );
  firstFrame(build('ios'));

  source(screen('<bake-textinput placeholder="Loading profile" />'));
  firstFrame(build('ios'));

  source(screen('<svg width="24" height="24"><circle cx="12" cy="12" r="10" fill="red" /></svg>'));
  firstFrame(build('ios'));

  for (const fallback of [
    'null',
    "<bake-container style={{width: '24px', height: '24px'}} />",
    "<bake-container style={{width: '24px', height: '24px', backgroundColor: 'transparent'}} />",
    '<bake-container style={{opacity: 0}}><bake-text>Loading profile</bake-text></bake-container>',
    "<bake-container style={{width: '100vw', height: '100vh', backgroundColor: 'red'}} />",
    "<bake-container style={{width: '24px', height: '24px', backgroundColor: '#563416'}} />",
    "<bake-container style={{transform: 'translateX(10000px)', width: '24px', height: '24px', backgroundColor: 'red'}} />",
    '<svg width="24" height="24"><circle cx="12" cy="12" r="10" fill="transparent" /></svg>',
    '<bake-text />',
  ]) {
    source(screen(fallback));
    const blank = build('ios');
    assert.ok(
      blank.errors?.some((e) => e.id === 'first-screen-empty'),
      JSON.stringify({ fallback, diagnostics: blank.diagnostics }),
    );
  }
});

test('React requires visible baked content in both device color schemes', (t) => {
  const { root, build, source } = app(t, 'react');
  source('export function App() { return <bake-text className="pending">Loading profile</bake-text>; }');
  const css = join(root, 'src/styles.css');
  for (const scheme of ['dark', 'light']) {
    writeFileSync(css, `@media (prefers-color-scheme: ${scheme}) { .pending { display: none; } }`);
    const result = build('ios');
    assert.equal(result.ok, false, `${scheme} has a blank baked screen`);
    assert.ok(
      result.errors.some(
        (e) =>
          e.id === 'first-screen-empty' &&
          e.file === 'src/App.tsx' &&
          e.message.includes(scheme) &&
          e.message.includes('visible text'),
      ),
      JSON.stringify(result.errors),
    );
  }
  source(
    'export function App() { return <><bake-text className="day">Day profile</bake-text><bake-text className="night">Night profile</bake-text></>; }',
  );
  writeFileSync(
    css,
    `@media (prefers-color-scheme: light) { .night { display: none; } }
@media (prefers-color-scheme: dark) { .day { display: none; } }`,
  );
  firstFrame(build('ios'));
});

test('React requires content above a viewport cover and before an image loads', (t) => {
  const { root, build, source } = app(t, 'react');
  writeFileSync(
    join(root, 'src/styles.css'),
    `.cover { position: absolute; inset: 0; background: white; }
bake-image { width: 24px; height: 24px; }`,
  );
  // Single red pixels, transparent and opaque respectively.
  for (const [file, png] of [
    ['clear', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DAAAAEAQEAtXZJLAAAAABJRU5ErkJggg=='],
    ['ink', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg=='],
  ])
    writeFileSync(join(root, 'src', file + '.png'), Buffer.from(png, 'base64'));
  writeFileSync(
    join(root, 'src/icon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="red"/></svg>',
  );
  const screen = (body) => source(`export function App() { return ${body}; }`);
  for (const content of [
    '<><bake-text>Loading profile</bake-text><bake-container className="cover"/></>',
    '<bake-image src="./ink.png"/>',
    '<bake-image src="./clear.png"/>',
    '<bake-image src="./icon.svg"/>',
    '<bake-container><bake-image src="./ink.png"/></bake-container>',
    '<bake-image src="https://example.com/profile.png"/>',
  ]) {
    screen(content);
    const blank = build('ios');
    assert.ok(
      blank.errors?.some(
        (e) =>
          e.id === 'first-screen-empty' &&
          e.file === 'src/App.tsx' &&
          e.line === 1 &&
          e.message.includes('visible text') &&
          e.message.includes('images decode asynchronously'),
      ),
      `no first-screen-empty for ${content}: ${JSON.stringify(blank.diagnostics)}`,
    );
  }
  screen('<><bake-image src="./ink.png"/><bake-text>Loading profile</bake-text></>');
  const withText = build('ios');
  assert.ok(firstFrame(withText).bytes.includes(Buffer.from('Loading profile')));
  const manifest = JSON.parse(readFileSync(withText.artifacts['manifest.json'], 'utf8'));
  const [[file, asset]] = Object.entries<any>(manifest.assets);
  const bundled = readFileSync(join(withText.dir, 'assets', file));
  assert.deepEqual(bundled, readFileSync(join(root, 'src/ink.png')));
  assert.equal(createHash('sha256').update(bundled).digest('hex'), asset.sha256);
  screen(
    '<><bake-text style={{position:"absolute", zIndex:2}}>Loading profile</bake-text><bake-container className="cover"/></>',
  );
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Loading profile')));
});

// SVG text is refused (element-text), so this draws shapes. It keeps the name that the list of known
// failures has (tools/ci-test-exceptions.json, #560): that list takes no new names.
test('React requires visible first-frame ink alongside device-shaped SVG text', (t) => {
  const { root, build, source } = app(t, 'react');
  writeFileSync(join(root, 'src/styles.css'), 'body { margin: 0; background-color: white; }');
  const dot = '<circle cx="8" cy="12" r="6"/>';
  const svg = (children) => `<svg width="32" height="24">${children}</svg>`;
  const screen = (body) => source(`export function App() { return ${body}; }`);
  for (const children of [
    `<g visibility="hidden">${dot}</g>`,
    '<circle cx="8" cy="12" r="6" fill="none"/>',
    '<circle cx="1000" cy="12" r="6"/>',
    `<defs>${dot}</defs>`,
    `${dot}<rect width="32" height="24" fill="white"/>`,
  ]) {
    screen(svg(children));
    const result = build('ios');
    assert.ok(
      result.errors?.some(
        (e) =>
          e.id === 'first-screen-empty' &&
          e.file === 'src/App.tsx' &&
          e.message.includes('visible text outside SVG') &&
          e.message.includes('filled or stroked SVG shape'),
      ),
      `no first-screen-empty for ${children}: ${JSON.stringify(result.diagnostics)}`,
    );
  }
  screen(svg(`<circle cx="24" cy="12" r="6" fill="red"/>`));
  firstFrame(build('ios'));
  screen(`<><bake-text>Loading chart</bake-text>${svg(dot)}</>`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Loading chart')));
});

test('React box measurements keep a visible baked default and declare the parent-relative host event', (t) => {
  const { build, source } = app(t, 'react');
  const screen = (child) => `import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
export default function App() {
  const [width, setWidth] = useState(0);
  return <View style={{padding: 14}}><Pressable onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    ${child}
  </Pressable></View>;
}`;
  source(screen("<Text>{width ? 'Measured' : 'Measuring row'}</Text>"));
  const result = build('ios');
  assert.ok(firstFrame(result).bytes.includes(Buffer.from('Measuring row')));
  assert.ok(result.requires.events.includes('parentlayout'));
  source(screen('{width ? <Text>Measured</Text> : null}'));
  assert.ok(
    build('ios').errors?.some((e) => e.id === 'first-screen-empty'),
    'a screen that shows text only after it is measured builds without first-screen-empty',
  );
  source(screen('<Text onLayout={() => {}}>Measure label</Text>'));
  const error = build('ios').errors.find((e) => e.id === 'react-prop');
  assert.equal(error.file, 'src/App.tsx');
  assert.match(error.message, /Wrap the text in a View/);
});

test('a style name that only the first render shows is refused when native does not draw it', (t) => {
  // The build cannot read these names in the source. A release app would drop them with a warning.
  const box = (name) => `const box = JSON.parse('{"style":{"padding":4,"${name}":1}}');`;
  for (const [renderer, open, view, close] of [
    ['react', 'export default function App() { return', '<View {...box}>', '; }'],
    ['octane', 'export function App() @{', '<View style={box.style}>', '}'],
  ]) {
    const { build, source } = app(t, renderer);
    const screen = (name) =>
      source(`import { Text, View } from '@bake-native/${renderer}';
${box(name)}
${open} ${view}<Text>Ready</Text></View>${close}`);
    screen('zIndex');
    firstFrame(build('ios'));
    for (const name of ['flags', 'maskImage']) {
      screen(name);
      const result = build('ios');
      assert.equal(result.ok, false, `${renderer} ${name}`);
      const shown = name === 'flags' ? /flags/ : /maskImage|mask-image/;
      assert.ok(
        result.errors.some((error) => shown.test(error.message)),
        JSON.stringify(result.errors),
      );
    }
  }
});
