import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const repo = fileURLToPath(new URL('../../', import.meta.url));

function app(t: any, renderer: string, locales?: string[], dependencies: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), `bake-native-${renderer}-`));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const name = `@bake-native/${renderer}`;
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const dependency of [name, '@bake-native/core', renderer, 'vite']) {
    symlinkSync(join(repo, 'node_modules', dependency), join(root, 'node_modules', dependency), 'junction');
  }
  for (const dependency of dependencies)
    symlinkSync(
      join(import.meta.dirname, 'node_modules', dependency),
      join(root, 'node_modules', dependency),
      'junction',
    );
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'test-screen',
      private: true,
      type: 'module',
      dependencies: {
        [name]: '*',
        [renderer]: '*',
        vite: '*',
        ...Object.fromEntries(dependencies.map((name) => [name, '*'])),
      },
    }),
  );
  const config = renderer === 'octane' ? { compiler: { strong: true } } : {};
  const configure = (locales?: string[]) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ ...config, targets: ['ios', 'android'], locales })};`,
    );
  configure(locales);
  const bin = join(repo, 'packages/cli/dist/bake.js');
  const run = (...args) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 16 << 20 });
  const source = (text) => writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), text);
  const build = (target) => {
    const result = run('build', '--target', target, '--json');
    assert.ok(result.stdout, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, report.ok ? 0 : 1, result.stderr);
    return report.targets[target];
  };
  return { root, run, source, build, configure };
}

function firstFrame(result: any) {
  assert.ok(result.ok, JSON.stringify(result));
  const manifest = JSON.parse(readFileSync(result.artifacts['manifest.json'], 'utf8'));
  const frame = manifest.frame;
  const expectedName = 'frame.baked';
  assert.equal(frame.file, expectedName);
  const file = result.artifacts[expectedName];
  const bytes = readFileSync(file);
  assert.equal(manifest.files[expectedName], createHash('sha256').update(bytes).digest('hex'));
  assert.equal(frame.hbcFnv, result.hbcFnv);
  return { file, bytes };
}

function mainSource(result) {
  const main = result.chunks?.find(({ id }) => id.startsWith('chunks/app-main-'));
  return readFileSync(join(result.dir, main ? main.id.replace(/\.hbc$/, '.js') : 'app.js'), 'utf8');
}

// A native bundle run as a device runs it: no bake flag is set, and the host fires the timers the
// bundle asks for. Gives the batches it sent and what its timers threw.
async function deviceRun(result) {
  const batches = [],
    thrown = [];
  let pending = 0;
  const context = createContext({
    __host: {
      post(channel, json) {
        if (channel === 'batch') batches.push(JSON.parse(json));
        if (channel !== 'timer') return;
        const { id, ms } = JSON.parse(json);
        pending++;
        setTimeout(() => {
          pending--;
          try {
            context.__bakeTimer(id, 0);
          } catch (error) {
            thrown.push(error);
          }
        }, ms);
      },
    },
    console,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Math,
    Date,
    JSON,
    Intl,
    performance: { now: () => 0 },
  });
  context.globalThis = context;
  // Register the split entry before its bootstrap mounts the app. Leave the
  // recording host in place for the renderer's JSON commit fallback.
  if (result.chunks?.some(({ id }) => id.startsWith('chunks/app-main-'))) {
    context.__bn = {
      evalChunk() {
        delete context.__bn;
        for (const { id } of result.chunks) {
          const file = join(result.dir, id.replace(/\.hbc$/, '.js'));
          runInContext(readFileSync(file, 'utf8'), context, { filename: id });
        }
      },
    };
  }
  runInContext(readFileSync(join(dirname(result.artifacts['app.css']), 'app.js'), 'utf8'), context, {
    filename: 'app.js',
  });
  for (let turn = 0; turn < 200 && (pending || turn < 2); turn++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  return { batches, thrown };
}
const created = (batch) =>
  (batch?.commands ?? []).filter((c) => c.op === 'create' && c.type !== '#text').map((c) => [c.type, c.props]);

for (const renderer of ['octane', 'react']) {
  test(`${renderer} native diagnostics recommend the public API for observers and navigation`, (t) => {
    const { source, build } = app(t, renderer);
    const inspect = `function inspect() {
  new MutationObserver(() => {});
  new IntersectionObserver(() => {});
  console.log(location.href, history.length);
}`;
    source(
      inspect +
        (renderer === 'react'
          ? '\nexport function App() { return <bake-container onClick={inspect}>Inspect</bake-container>; }'
          : '\nexport function App() @{ <bake-container onClick={inspect}>Inspect</bake-container> }'),
    );
    const result = build('ios');
    const file = renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx';
    for (const [name, line, guide] of [
      ['MutationObserver', 2, 'component state'],
      ['IntersectionObserver', 3, `List from @bake-native/${renderer}`],
      ['location', 4, 'host.props'],
      ['history', 4, 'host.on'],
    ]) {
      const error = result.errors?.find((e) => e.id === `global-${name}`);
      assert.ok(error, JSON.stringify(result));
      assert.deepEqual([error.file, error.line], [file, line]);
      assert.ok(error.message.includes(guide), error.message);
      assert.doesNotMatch(error.message, renderer === 'react' ? /@bake-native\/octane/ : /@bake-native\/react/);
    }
  });

  test(`the bake CLI for ${renderer} ships the initial content and the registry module used by its button`, (t) => {
    const { run, source, build, configure } = app(t, renderer, ['en', 'fr']);
    const add = run('add', 'share', '--registry', join(repo, 'registry/r'));
    assert.equal(add.status, 0, add.stderr || add.stdout);
    source(
      renderer === 'react'
        ? `import { locale, View, Text, Pressable } from '@bake-native/react';
import { Host, Column, Text as Heading } from '@bake-native/react/ui';
import { Share } from '../native/share/Share.native';
export default function App() {
  return <View style={[{ paddingHorizontal: 8 }, { flexDirection: 'column' }]}>
    <Host><Column spacing={8}><Heading>Itinerary</Heading></Column></Host>
    <Pressable onPress={() => Share.share({ text: 'Route' })}><Text>{locale() === 'fr' ? 'Partager' : 'Share itinerary'}</Text></Pressable>
  </View>;
}`
        : `import { locale } from '@bake-native/octane';
import { Button } from '@bake-native/octane/ui';
import { Share } from '../native/share/Share.native';
export function App() @{
  <bake-container><Button label={locale() === 'fr' ? 'Partager' : 'Share itinerary'} onPress={() => Share.share({ text: 'Route' })} /></bake-container>
}`,
    );
    const result = build('ios');
    const frame = firstFrame(result);
    // Each build bakes the first configured locale.
    configure(['fr', 'en']);
    const french = firstFrame(build('ios'));
    assert.deepEqual(result.requires.modules, []);
    assert.deepEqual(result.requires.nativeModules, ['Share']);
    assert.deepEqual(result.registration.appModules, ['Share']);
    assert.ok(
      frame.bytes.includes(Buffer.from('Share itinerary')),
      'The default first frame must include the button label',
    );
    assert.ok(
      french.bytes.includes(Buffer.from('Partager')),
      'The French first frame must include the translated button label',
    );
    assert.equal(french.bytes.includes(Buffer.from('Share itinerary')), false);
  });
}

test('React native view bindings follow the generated spec and report unsupported uses at the authored element', (t) => {
  const { root, build, source, run } = app(t, 'react');
  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios', 'android', 'windows'] };");
  const views = join(root, 'native/views');
  mkdirSync(views, { recursive: true });
  for (const file of ['Swatch.native.ts', 'apple'])
    cpSync(join(repo, 'examples/native-view/native/views', file), join(views, file), { recursive: true });
  const manifest = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  pkg.bakenative = { views: { Swatch: { apple: 'native/views/apple', windows: 'native/views/windows' } } };
  writeFileSync(manifest, JSON.stringify(pkg));
  // A re-exported, renamed native-only component in a custom output directory.
  writeFileSync(join(root, 'src/views.ts'), "export { Swatch as Paint } from './components/Swatch.js';");
  const screen = (body) => source(`import { Paint } from './views';\nexport function App() { return ${body}; }`);
  screen('<><bake-text>Palette</bake-text><Paint color="#fff" side={48} onPaint={() => {}} /></>');
  const generated = run('native', 'view', 'gen', 'native/views/Swatch.native.ts', '--out', 'src/components');
  assert.equal(generated.status, 0, generated.stderr);
  const supported = build('ios');
  assert.ok(firstFrame(supported).bytes.includes(Buffer.from('Palette')));
  assert.deepEqual(supported.registration.views, ['Swatch']);
  assert.ok(supported.requires.views.Swatch);
  const original = JSON.parse(readFileSync(supported.artifacts['manifest.json'], 'utf8'));

  const missing = build('android');
  assert.ok(
    missing.errors?.some(
      (e) =>
        e.file === 'src/App.tsx' &&
        e.line === 2 &&
        e.id === 'view-swatch' &&
        e.message.includes('implement the Swatch spec'),
    ),
    JSON.stringify(missing),
  );
  const windows = build('windows');
  assert.ok(
    windows.errors?.some(
      (e) =>
        e.file === 'src/App.tsx' &&
        e.line === 2 &&
        e.id === 'view-swatch' &&
        e.message.includes('Windows host cannot register app-declared views') &&
        e.message.includes('BAKE_TARGET'),
    ),
    JSON.stringify(windows),
  );
  // A Windows bundle produced by an older compiler can already require the view.
  const old = join(root, 'dist/old-bundle');
  mkdirSync(old, { recursive: true });
  const oldManifest = (target, views) =>
    writeFileSync(
      join(old, 'manifest.json'),
      JSON.stringify({
        ...original,
        target,
        requires: { ...original.requires, views },
      }),
    );
  oldManifest('windows', supported.requires.views);
  const relink = run('native', 'link', '--bundle', old, '--target', 'windows');
  assert.equal(relink.status, 2, relink.stdout);
  assert.match(relink.stderr, /Windows host cannot register app-declared views.*BAKE_TARGET/);
  const relinkIos = (views) => {
    oldManifest('ios', views);
    return run('native', 'link', '--bundle', old, '--target', 'ios');
  };
  assert.equal(relinkIos(supported.requires.views).status, 0);
  const stale = relinkIos({ Swatch: '0000000000000000' });
  assert.equal(stale.status, 2, stale.stdout);
  assert.match(stale.stderr, /requires Swatch signature .*Rebuild the bundle/);
  const absent = relinkIos({ Missing: supported.requires.views.Swatch });
  assert.equal(absent.status, 2, absent.stdout);
  assert.match(absent.stderr, /requires Missing.*Restore its view spec/);
  screen("import.meta.env.BAKE_TARGET === 'ios' ? <Paint color='#fff' /> : <bake-text>Palette</bake-text>");
  for (const target of ['android', 'windows']) {
    const guarded = build(target);
    firstFrame(guarded);
    assert.deepEqual(guarded.registration.views, []);
  }

  screen(
    '<><bake-text>Palette</bake-text><Paint tint="red" side="large" onTint={() => {}} /><bake-ghost data-bake-view={{ name: "Ghost" }} /></>',
  );
  const invalid = build('ios');
  for (const [id, guide] of [
    ['view-prop', 'tint'],
    ['view-value', 'number'],
    ['view-prop', 'onTint'],
    ['view-marker', 'bake native view gen'],
  ]) {
    assert.ok(
      invalid.errors?.some((e) => e.id === id && e.file === 'src/App.tsx' && e.line === 2 && e.message.includes(guide)),
      JSON.stringify(invalid),
    );
  }
  screen('<Paint />');
  const blank = build('ios');
  assert.ok(
    blank.errors?.some(
      (e) =>
        e.id === 'first-screen-empty' &&
        e.message.includes('visible text') &&
        e.message.includes('attach after adoption') &&
        e.message.includes('deterministic text or inline <svg>'),
    ),
    JSON.stringify(blank),
  );

  // Vite resolves the wrapper through the real directory, even when the CLI receives an app symlink.
  const alias = root + '-link';
  symlinkSync(root, alias, 'junction');
  t.onTestFinished(() => rmSync(alias, { force: true }));
  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios', 'web'] };");
  cpSync(join(repo, 'examples/native-view/native/views/Swatch.web.js'), join(views, 'Swatch.web.js'));
  const universal = run('native', 'view', 'gen', 'native/views/Swatch.native.ts');
  assert.equal(universal.status, 0, universal.stderr);
  source(`import { Swatch } from '../native/views/generated/Swatch.js';
export function App() { return <><bake-text>Palette</bake-text><Swatch /></>; }`);
  const buildViaAlias = () => JSON.parse(run('build', '--root', alias, '--target', 'ios', '--json').stdout).targets.ios;
  const linked = buildViaAlias();
  assert.ok(firstFrame(linked).bytes.includes(Buffer.from('Palette')));
  assert.deepEqual(linked.registration.views, ['Swatch']);

  const wrapper = join(views, 'generated/Swatch.js');
  writeFileSync(wrapper, readFileSync(wrapper, 'utf8').replace('"name":"Swatch"', '"name":"Other"'));
  const forged = buildViaAlias();
  assert.ok(
    forged.errors?.some((e) => e.id === 'view-marker' && e.file === 'native/views/generated/Swatch.js'),
    JSON.stringify(forged),
  );
});

test('React SwiftUI bakes on iOS and reports the universal alternative at its Android use site', (t) => {
  const { build, source } = app(t, 'react');
  source(`import { Host, VStack, Text, padding } from '@bake-native/react/ui/swift-ui';
export function App() {
  return <Host><VStack modifiers={[padding({ all: 12 })]}><Text>Platform settings</Text></VStack></Host>;
}`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Platform settings')));
  const android = build('android');
  assert.equal(android.ok, false);
  const rejected = android.errors?.find(
    (e) => e.file === 'src/App.tsx' && e.line === 3 && e.id === 'ui-swift-ui-target',
  );
  assert.ok(rejected, JSON.stringify(android));
  assert.match(rejected.message, /@bake-native\/react\/ui(?!\/swift-ui)/);
  source(`import { Host, Text } from '@bake-native/react/ui/swift-ui';
import { Text as UniversalText } from '@bake-native/react/ui';
export function App() {
  if (import.meta.env.BAKE_TARGET === 'ios') return <Host><Text>Apple settings</Text></Host>;
  return <UniversalText>Android settings</UniversalText>;
}`);
  const guarded = firstFrame(build('android'));
  assert.ok(guarded.bytes.includes(Buffer.from('Android settings')));
  assert.equal(guarded.bytes.includes(Buffer.from('Apple settings')), false);
  source(`import { Text } from '@bake-native/react/ui/swift-ui';
export function App() { return <Text>Missing host</Text>; }`);
  const missingHost = build('ios');
  assert.equal(missingHost.ok, false);
  assert.match(missingHost.diagnostics.join('\n'), /<Host>/);
});

test('React refuses an unsupported native prop even in a component reached after first paint', (t) => {
  const { root, build, source } = app(t, 'react');
  source(`import { useState } from 'react';
import { Pressable, Text } from '@bake-native/react';
function Details() {
  return <Pressable onHoverIn={() => {}}><Text>Edit</Text></Pressable>;
}
export function App() {
  const [open, setOpen] = useState(false);
  return open ? <Details/> : <Pressable onPress={() => setOpen(true)}><Text>Open</Text></Pressable>;
}`);
  const report = build('ios');
  assert.equal(report.ok, false);
  assert.ok(
    report.errors?.some(
      (e) => e.file === 'src/App.tsx' && e.line === 4 && /onHoverIn/.test(e.message) && /onPress/.test(e.message),
    ),
    JSON.stringify(report),
  );
  assert.equal(existsSync(join(root, 'dist/ios/frame.baked')), false);
  assert.equal(existsSync(join(root, 'dist/ios/app.hbc')), false);
});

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

test('List rejects dynamic heights and points migrated apps to supported props', (t) => {
  const { build, source } = app(t, 'react');
  source(`import { useState } from 'react';
import { List, Text } from '@bake-native/react';
const data = [40, 80], recycled = 'true';
export function App() {
  const [open, setOpen] = useState(false);
  return open ? <List data={data} horizontal itemHeight={data[0]} getItemLayout={() => ({})}
    initialNumToRender={4} extraData={open} recycleItems={recycled} recycleViews={recycled} renderItem={({ item, separators }) => <Text>{item}</Text>} /> :
    <List data={data} itemHeight={40} initialCount={0} renderItem={({item}) => <bake-container onClick={() => setOpen(true)}>{item}</bake-container>} />;
}`);
  const rejected = build('ios');
  assert.equal(rejected.ok, false);
  for (const [line, message] of [
    [6, /horizontal.*one fixed-height column/],
    [6, /numeric literal or local constant for List.itemHeight/],
    [6, /getItemLayout.*fixed itemHeight/],
    [7, /initialNumToRender.*initialCount/],
    [7, /extraData.*renderItem callback/],
    [7, /recycleItems must be true or false/],
    [7, /recycleViews must be true or false/],
    [7, /renderItem supplies item and index/],
    [8, /initialCount must be a positive integer/],
  ] as Array<[number, RegExp]>) {
    assert.ok(
      rejected.errors?.some((e) => e.file === 'src/App.tsx' && e.line === line && message.test(e.message)),
      JSON.stringify(rejected),
    );
  }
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
  assert.equal(empty.ok, false);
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
      JSON.stringify(blank.diagnostics),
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

test('React requires visible first-frame ink alongside device-shaped SVG text', (t) => {
  const { root, build, source } = app(t, 'react');
  writeFileSync(join(root, 'src/styles.css'), 'body { margin: 0; background-color: white; }');
  const label = '<text x="2" y="18">Hi</text>';
  const svg = (children) => `<svg width="32" height="24">${children}</svg>`;
  const screen = (body) => source(`export function App() { return ${body}; }`);
  for (const children of [
    `<g visibility="hidden">${label}</g>`,
    '<text y="18" fill="none">Hi</text>',
    '<text x="1000" y="18">Hi</text>',
    `<defs>${label}</defs>`,
    `${label}<rect width="32" height="24" fill="white"/>`,
    label,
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
      JSON.stringify({ children, diagnostics: result.diagnostics }),
    );
  }
  screen(svg(`<circle cx="24" cy="12" r="6" fill="red"/>${label}`));
  firstFrame(build('ios'));
  screen(`<><bake-text>Loading chart</bake-text>${svg(label)}</>`);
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
  assert.ok(build('ios').errors.some((e) => e.id === 'first-screen-empty'));
  source(screen('<Text onLayout={() => {}}>Measure label</Text>'));
  const error = build('ios').errors.find((e) => e.id === 'react-prop');
  assert.equal(error.file, 'src/App.tsx');
  assert.match(error.message, /Wrap the text in a View/);
});

// Host elements the build cannot read (component libraries: shadcn/ui, Radix) are checked when
// they are created, with the build's own support table. The first render is the bake, so a
// failing site on the first screen is a build error at that site.
test('React checks props spread onto a host when the element is created', (t) => {
  const { build, source } = app(t, 'react');
  const screen = (use) =>
    source(`function Row(props: any) { return <bake-container data-slot="row" {...props} />; }
export function App() { return ${use}; }`);
  screen('<Row role="status" aria-label="State"><bake-text>Ready</bake-text></Row>');
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  screen(`<Row style={{ pointerEvents: 'none', marginTop: 8 }} onClick={() => {}}><bake-text>Ready</bake-text></Row>`);
  assert.equal(build('android').ok, true);
  for (const [use, rule, alternative] of [
    ['<Row title="tip"><bake-text>Ready</bake-text></Row>', 'attribute-title', /Instead: visible text or aria-label/],
    [
      '<Row style={{ marginTop: "wide" }}><bake-text>Ready</bake-text></Row>',
      'react-host-props',
      /Instead: a class, or write a supported style on the element itself/,
    ],
    ['<Row onClick="open"><bake-text>Ready</bake-text></Row>', 'react-host-props', /Pass a function for onClick/],
    [
      '<Row src="/a.png"><bake-text>Ready</bake-text></Row>',
      'react-host-props',
      /Instead: write src on the element itself/,
    ],
  ] as Array<[string, string, RegExp]>) {
    screen(use);
    for (const target of ['ios', 'android']) {
      const report = build(target);
      assert.equal(report.ok, false, use);
      const error = report.errors?.find((e) => e.id === rule);
      assert.ok(error, JSON.stringify(report));
      assert.deepEqual([error.file, error.line, error.column], ['src/App.tsx', 1, 71]);
      assert.match(error.message, alternative);
    }
  }
});

test('React checks an element type chosen at run time and cloneElement against the real host', (t) => {
  const { build, source } = app(t, 'react');
  const screen = (use) =>
    source(`import { cloneElement, createElement } from 'react';
function Tag({ as, ...rest }: any) { return createElement(as, rest); }
function Slot({ children, ...rest }: any) { return cloneElement(children, rest); }
export function App() { return ${use}; }`);
  screen(
    '<Tag as="bake-container" role="region" aria-label="Plan"><Slot data-state="open"><bake-text>Ready</bake-text></Slot></Tag>',
  );
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  for (const [use, rule, line, alternative] of [
    ['<Tag as="marquee">Ready</Tag>', 'element-unknown', 2, /Instead: a native primitive/],
    [
      '<Tag as="bake-container" title="tip"><bake-text>Ready</bake-text></Tag>',
      'attribute-title',
      2,
      /Instead: visible text or aria-label/,
    ],
    ['<Slot href="/plan"><bake-text>Ready</bake-text></Slot>', 'attribute-href', 3, /Instead: onClick/],
  ] as Array<[string, string, number, RegExp]>) {
    screen(use);
    const report = build('ios');
    assert.equal(report.ok, false, use);
    const error = report.errors?.find((e) => e.id === rule);
    assert.ok(error, JSON.stringify(report));
    assert.deepEqual([error.file, error.line], ['src/App.tsx', line]);
    assert.match(error.message, alternative);
  }
  // JSX has no site to check when its tag is a value the build cannot read: still a build error.
  source(`function Tag({ as: Comp, ...rest }: any) { return <Comp {...rest} />; }
export function App() { return <Tag as="bake-container"><bake-text>Ready</bake-text></Tag>; }`);
  const dynamic = build('ios');
  assert.equal(dynamic.ok, false);
  const error = dynamic.errors?.find((e) => e.id === 'react-element');
  assert.ok(error, JSON.stringify(dynamic));
  assert.deepEqual([error.file, error.line], ['src/App.tsx', 1]);
  assert.match(error.message, /Import a component or write explicit branches with supported host tags/);
});

test('React resolves native namespace exports and rejects uncheckable third-party members', (t) => {
  const { build, source } = app(t, 'react', undefined, ['radix-ui']);
  source(`import * as UI from '@bake-native/react';
export function App() { return <UI.View><UI.Text>Ready</UI.Text></UI.View>; }`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  for (const [imports, jsx] of [
    ['Slot', '<Slot.Root><bake-container>Ready</bake-container></Slot.Root>'],
    [
      'AlertDialog as AlertDialogPrimitive',
      '<AlertDialogPrimitive.Root><AlertDialogPrimitive.Trigger>Ready</AlertDialogPrimitive.Trigger></AlertDialogPrimitive.Root>',
    ],
    ['Dialog', '<Dialog.Root><Dialog.Trigger>Ready</Dialog.Trigger></Dialog.Root>'],
  ]) {
    source(`import { ${imports} } from 'radix-ui';\nexport function App() { return ${jsx}; }`);
    const result = build('ios');
    assert.equal(result.ok, false, imports);
    assert.ok(
      result.errors.some((e) => e.id === 'react-element' && e.file === 'src/App.tsx' && e.line === 2),
      imports,
    );
  }
  source(`import { Dialog } from 'radix-ui';
function Dynamic({ part }: { part: 'Trigger' }) { const Element = Dialog[part]; return <Element>Ready</Element>; }
export function App() { return <Dynamic part="Trigger" />; }`);
  const rejected = build('ios');
  assert.equal(rejected.ok, false);
  const appErrors = rejected.errors.filter((e) => e.file === 'src/App.tsx');
  assert.deepEqual(
    appErrors.map(({ id, file, line }) => [id, file, line]),
    [['react-element', 'src/App.tsx', 2]],
  );
  const dependencyErrors = rejected.errors.filter((e) => e.file !== 'src/App.tsx');
  assert.ok(dependencyErrors.every((e) => e.file.includes('node_modules/')));
  assert.deepEqual([...new Set(dependencyErrors.map((e) => e.id))].sort(), [
    'document-event',
    'global-MutationObserver',
    'global-document',
    'global-document-member',
    'global-unknown',
    'global-window',
  ]);
});

test('a stylesheet with cascade layers and CSS Color 4 reaches native and is checked at its source', (t) => {
  const { root, build, source } = app(t, 'react');
  const config = (css) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ targets: ['ios', 'android'], css })};`,
    );
  const sheet = (extra = '') =>
    writeFileSync(
      join(root, 'src/index.css'),
      `@layer theme, base, utilities;
@layer utilities {
  .card { background-color: var(--card); border: 1px solid color-mix(in oklab, var(--ring) 50%, transparent); }${extra}
}
@layer base {
  .card { background-color: red; padding: 12px; }
}
@layer theme {
  :root { --card: oklch(0.97 0 0); --ring: oklch(0.7 0.1 250); }
}
`,
    );
  source(`import './index.css';
export function App() { return <bake-container className="card"><bake-text>Ready</bake-text></bake-container>; }`);
  sheet();
  const good = build('ios');
  firstFrame(good);
  const css = readFileSync(good.artifacts['app.css'], 'utf8');
  // The native engine consumes the authored layers and Color 4 values.
  assert.match(css, /@layer theme, base, utilities;/);
  assert.match(css, /@layer utilities\s*\{\s*\.card \{ background-color: var\(--card\);/);
  assert.match(css, /@layer base\s*\{\s*\.card \{ background-color: red;/);
  assert.match(css, /--card: oklch\(0\.97 0 0\)/);
  assert.match(css, /--ring: oklch\(0\.7 0\.1 250\)/);
  assert.match(css, /color-mix\(in oklab, var\(--ring\) 50%, transparent\)/);
  assert.doesNotMatch(css, /:not\(#_/);

  sheet('\n  .card { clip-path: circle(50%); }');
  for (const target of ['ios', 'android']) {
    const report = build(target);
    assert.equal(report.ok, false);
    const error = report.errors?.find((e) => e.id === 'css-clip-path');
    assert.ok(error, JSON.stringify(report));
    assert.deepEqual([error.file.replaceAll('\\', '/'), error.line], ['src/index.css', 4]);
    assert.match(error.message, /clip-path/);
    assert.match(error.message, /Instead: use overflow: hidden with border-radius/);
  }
  // css.webOnly: the app names what a native target leaves out, and the build reports it.
  config({ webOnly: ['clip-path'] });
  const dropped = build('ios');
  assert.equal(dropped.ok, true, JSON.stringify(dropped));
  assert.deepEqual(dropped.webOnly, [{ entry: 'clip-path', css: ['clip-path: circle(50%)'] }]);
  assert.doesNotMatch(readFileSync(dropped.artifacts['app.css'], 'utf8'), /clip-path/);

  // An app font earlier on the same line: what the check reports still lands on the declaration.
  cpSync(
    join(repo, 'tests/fail-closed/apps/font-face-android/src/fonts/BakeFace-Regular.ttf'),
    join(root, 'src/BakeFace-Regular.ttf'),
  );
  sheet(
    ' } @font-face { font-family: "Bake Face"; src: url("./BakeFace-Regular.ttf"); } @layer utilities { .card { clip-path: circle(50%); }',
  );
  const afterFont = build('ios');
  assert.equal(afterFont.ok, true, JSON.stringify(afterFont));
  assert.deepEqual(afterFont.webOnly, [{ entry: 'clip-path', css: ['clip-path: circle(50%)'] }]);
  config(undefined);
  const rejected = build('ios');
  const fontError = rejected.errors?.find((e) => e.id === 'css-clip-path');
  assert.ok(fontError, JSON.stringify(rejected));
  assert.deepEqual([fontError.file.replaceAll('\\', '/'), fontError.line], ['src/index.css', 3]);
  assert.match(fontError.message, /clip-path/);
});

test('a web-only pseudo-class inside :is(), :where() or :not() leaves its selector out on native', (t) => {
  const { root, build, source } = app(t, 'react');
  const config = (css) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ targets: ['ios', 'android'], css })};`,
    );
  // What Tailwind writes for `group-has-[>svg]/alert:col-start-2` and
  // `[&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-lg`.
  writeFileSync(
    join(root, 'src/index.css'),
    `@layer utilities {
  .title { padding: 4px; }
  .title:is(:where(.group\\/alert):has(> svg) *) { padding: 8px; }
  .group > [data-slot]:not(:has(~ [data-slot])) { border-radius: 6px; }
  .other:is(.a, .b:has(> p)) { margin: 2px; }
  .\\[\\&\\>\\[data-slot\\]\\:not\\(\\:has\\(\\~\\[data-slot\\]\\)\\)\\]\\:rounded-r-lg\\! > [data-slot]:not(:has( ~ [data-slot])) { border-top-right-radius: 4px !important; }
}
`,
  );
  source(`import './index.css';
export function App() { return <bake-container className="title"><bake-text>Ready</bake-text></bake-container>; }`);
  for (const target of ['ios', 'android']) {
    const rejected = build(target);
    assert.equal(rejected.ok, false);
    assert.ok(
      rejected.errors?.filter((e) => e.id === 'css-selector' && e.message.includes(':has(')).length === 4,
      JSON.stringify(rejected),
    );
  }
  config({ webOnly: [':has()'] });
  // Removing :has() still leaves unsupported attribute selectors and :is() arguments.
  const partial = build('ios');
  assert.equal(partial.ok, false);
  assert.deepEqual(
    partial.errors.map((e) => e.id),
    Array(4).fill('css-selector'),
  );

  const selectors = ['.title:is(:has(> svg))', '.group > .slot:not(:has(~ .slot))', '.other:where(:has(> bake-text))'];
  writeFileSync(
    join(root, 'src/index.css'),
    ['@layer utilities {', '.title { padding: 4px; }', ...selectors.map((s) => s + ' { padding: 8px; }'), '}'].join(
      '\n',
    ),
  );
  for (const target of ['ios', 'android']) {
    const report = build(target);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.deepEqual(report.webOnly, [{ entry: ':has()', css: selectors }]);
    const css = readFileSync(report.artifacts['app.css'], 'utf8');
    assert.doesNotMatch(css, /:has/);
    assert.match(css, /\.title(:not\(#_\))* \{\s*padding: 4px/);
  }
});

test('a React native bundle carries the View and Text defaults in its stylesheet, not on each element', async (t) => {
  const { build, source } = app(t, 'react');
  source(`import { StyleSheet, Text, View } from '@bake-native/react';
const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 8 } });
export default function App() {
  return <View className="screen"><View style={styles.row}><Text>Ready</Text></View></View>;
}`);
  const result = build('ios');
  assert.ok(firstFrame(result).bytes.includes(Buffer.from('Ready')));
  // The adapter's stylesheet, with no specificity: the app's class rules win over the defaults.
  const css = readFileSync(result.artifacts['app.css'], 'utf8');
  assert.match(css, /:where\(bake-container, ?\.bake-view, ?\.bn-view\) ?\{[^}]*flex-direction: ?column/);
  assert.match(css, /:where\(bake-text:not\(bake-text bake-text\), ?\.bake-text\) ?\{[^}]*white-space: ?pre-wrap/);
  // The first commit sends each view's own style and nothing else.
  const { batches } = await deviceRun(result);
  assert.deepEqual(created(batches[0]), [
    ['bake-container', { className: 'screen' }],
    [
      'bake-container',
      { style: { flexDirection: 'row', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8 } },
    ],
    ['bake-text', {}],
  ]);
});

test('aria-hidden on a React View builds for native targets and reaches the host; another value fails', async (t) => {
  const { build, source } = app(t, 'react');
  const screen = (value) =>
    source(`import { Text, View } from '@bake-native/react';
export default function App() {
  return <View className="screen"><View aria-hidden=${value}><Text>Decoration</Text></View><Text>Ready</Text></View>;
}`);
  screen('{true}');
  const result = build('ios');
  assert.ok(firstFrame(result).bytes.includes(Buffer.from('Ready')));
  const { batches } = await deviceRun(result);
  assert.deepEqual(created(batches[0]).slice(0, 2), [
    ['bake-container', { className: 'screen' }],
    ['bake-container', { 'aria-hidden': 'true' }],
  ]);
  screen('{1}');
  const error = build('ios').errors.find((e) => e.id === 'react-prop');
  assert.equal(error?.file, 'src/App.tsx');
  assert.match(error.message, /aria-hidden must be a boolean/);
});

// Builds with an environment variable set for the `bake` process.
function withEnv(name, value, run) {
  const before = process.env[name];
  process.env[name] = value;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

test('a React view written in JSX is a host element in the native bundle and renders what its component renders', async (t) => {
  const { root, build, source } = app(t, 'react');
  // A view the build cannot rewrite stays a component: here it is passed to createElement.
  writeFileSync(
    join(root, 'src/Badge.tsx'),
    `import { createElement } from 'react';
import { Text } from '@bake-native/react';
export const Badge = ({ label }: { label: string }) => createElement(Text, { className: 'badge', style: { fontWeight: 'bold' } }, label);
`,
  );
  const screen = (more = '') =>
    source(`import { Pressable, StyleSheet, Text, View } from '@bake-native/react';
import { Badge } from './Badge';
const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 8 } });
export default function App() {
  return <View className="screen" testID="screen">
    <View style={styles.row} accessibilityLabel="Itinerary"><Text style={{ fontSize: 16 }}>Ready</Text><Badge label="New" /></View>
    <Pressable onPress={() => {}} accessibilityRole="button"><Text>Open</Text></Pressable>${more}
  </View>;
}`);
  screen();
  const bundle = mainSource;
  // A frame without the identity of the bytecode it was baked with.
  const frameContent = (result) => {
    const content = Buffer.from(firstFrame(result).bytes);
    const identity = Buffer.alloc(8);
    identity.writeBigUInt64LE(BigInt(`0x${result.hbcFnv}`));
    const at = content.indexOf(identity);
    assert.ok(at >= 0, 'the frame names its bytecode');
    return content.fill(0, at, at + 8);
  };
  const rewritten = build('ios');
  const frame = frameContent(rewritten);
  const js = bundle(rewritten);
  assert.match(js, /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?View\.\$\$bakeHost\(\{/);
  assert.match(js, /\("bake-text", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Text\.\$\$bakeHost\(\{/);
  assert.match(js, /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Pressable\.\$\$bakeHost\(\{/);
  assert.match(js, /createElement\)\((?:require_vendor\.)?Text, \{/, 'the Badge keeps its component');
  const first = created((await deviceRun(rewritten)).batches[0]);
  assert.deepEqual(
    first.map(([type]) => type),
    ['bake-container', 'bake-container', 'bake-text', 'bake-text', 'bake-container', 'bake-text'],
  );
  assert.deepEqual(first[1], [
    'bake-container',
    {
      style: { flexDirection: 'row', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8 },
      'aria-label': 'Itinerary',
    },
  ]);
  assert.deepEqual(first[3], ['bake-text', { style: { fontWeight: 'bold' }, className: 'badge' }]);
  // The same app with every view a component: the same first frame and the same first commit.
  const components = withEnv('BAKE_REACT_HOST_CALLS', '0', () => build('ios'));
  assert.doesNotMatch(bundle(components), /\.\$\$bake(Host|AsWritten)\(/);
  assert.notEqual(components.hbcFnv, rewritten.hbcFnv);
  assert.deepEqual(frameContent(components), frame);
  assert.deepEqual(created((await deviceRun(components)).batches[0]), first);

  // A view the build reads in full (a class, children and a style of properties the host has as
  // they are written) takes its props object as it is: the element has what the component gives
  // it, in the order the props are written.
  screen(`
    <View className="dot" style={{ position: 'absolute', width: 12, height: 12, backgroundColor: '#16a34a' }}><Text>1</Text></View>`);
  const written = build('ios');
  assert.match(
    bundle(written),
    /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?View\.\$\$bakeAsWritten\(\{\s*className: "dot"/,
  );
  assert.match(
    bundle(written),
    /\("bake-text", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Text\.\$\$bakeAsWritten\(\{ children: "1" \}\)/,
  );
  const dot = created((await deviceRun(written)).batches[0]).slice(-2);
  assert.deepEqual(dot, [
    [
      'bake-container',
      { className: 'dot', style: { position: 'absolute', width: 12, height: 12, backgroundColor: '#16a34a' } },
    ],
    ['bake-text', {}],
  ]);
  assert.deepEqual(Object.keys(dot[0][1]), ['className', 'style']);
  const asComponents = withEnv('BAKE_REACT_HOST_CALLS', '0', () => build('ios'));
  assert.deepEqual(created((await deviceRun(asComponents)).batches[0]).slice(-2), dot);
});

test('the checks of a rewritten React view read the source as it is written', (t) => {
  const { build, source } = app(t, 'react');
  // One line holds a view for this target and, behind it, one for another target.
  const screen = (target) =>
    source(`import { Pressable, Text, View } from '@bake-native/react';
export default function App() {
  return import.meta.env.BAKE_TARGET === '${target}' ? <View className="screen"><Text>Ready</Text></View> : <Pressable onHoverIn={() => {}}><Text>Hold</Text></Pressable>;
}`);
  // Code for another target is not in this bundle, and nothing of it is reported: the rewrite of
  // the view before it moves no position onto it.
  screen('ios');
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  // The same view in this target's code is reported where it is written.
  screen('web');
  const report = build('ios');
  assert.equal(report.ok, false);
  const error = report.errors?.find((e) => /onHoverIn/.test(e.message));
  assert.ok(error, JSON.stringify(report));
  assert.deepEqual([error.file, error.line], ['src/App.tsx', 3]);
  assert.match(error.message, /onPress/);
  // A style property right behind the rewritten call, in a component the first screen does not
  // render: only the build's reading of the source finds it.
  source(`import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
function Details() {
  return <View style={{ gridRow: 4 }}><Text style={{ fontSize: 16 }}>Details</Text></View>;
}
export default function App() {
  const [open, setOpen] = useState(false);
  return open ? <Details/> : <Pressable onPress={() => setOpen(true)}><Text>Open</Text></Pressable>;
}`);
  const style = build('ios');
  assert.equal(style.ok, false);
  const property = style.errors?.find((e) => /gridRow/.test(e.message));
  assert.ok(property, JSON.stringify(style));
  assert.deepEqual([property.file, property.line, property.column], ['src/App.tsx', 4, 25]);
});

test('React checks a runtime value in the first render and in a checked bundle; a release bundle leaves out what it cannot use', async (t) => {
  const { build, source } = app(t, 'react');
  // Values the build cannot read from the source: they come from a function.
  const screen = (initial) =>
    source(`import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from '@bake-native/react';
const styles = StyleSheet.create({ card: { padding: 8, flexDirection: 'row' } });
const pick = (bad: boolean, good: any, wrong: any) => (bad ? wrong : good);
export default function App() {
  const [bad, setBad] = useState(${initial});
  useEffect(() => { setBad(true); }, []);
  return <View className="screen" style={styles.card}>
    <View style={{ width: pick(bad, 120, 'wide'), height: pick(bad, 40, {}), opacity: 1 }}
      accessibilityLabel={pick(bad, 'card', 7)} />
    <Text style={{ fontSize: pick(bad, 16, 'big'), color: 'red' }}>{bad ? 'After' : 'Ready'}</Text>
    <Pressable onPress={pick(bad, () => {}, 'open')}><Text>Open</Text></Pressable>
    <View className="bar" style={{ width: pick(bad, 80, 'wide'), opacity: pick(bad, 1, 'faint') }} />
    <View className="dot" style={{ width: pick(bad, 12, BigInt(12)), top: pick(bad, 4, { y: 4 }), left: 2 }} />
  </View>;
}`);
  screen('false');
  const release = build('ios');
  assert.ok(firstFrame(release).bytes.includes(Buffer.from('Ready')));
  const device = await deviceRun(release);
  assert.deepEqual(device.thrown, []);
  assert.deepEqual(created(device.batches[0]).slice(0, 3), [
    [
      'bake-container',
      {
        style: { flexDirection: 'row', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8 },
        className: 'screen',
      },
    ],
    ['bake-container', { style: { width: 120, height: 40, opacity: 1 }, 'aria-label': 'card' }],
    ['bake-text', { style: { fontSize: '1rem', color: 'red' } }],
  ]);
  // The last two views are ones the build read in full: their props go to the host as they are.
  const js = mainSource(release);
  assert.equal(js.match(/View\.\$\$bakeAsWritten\(\{\s*className: "(bar|dot)"/g)?.length, 2);
  assert.deepEqual(created(device.batches[0]).slice(-2), [
    ['bake-container', { className: 'bar', style: { width: 80, opacity: 1 } }],
    ['bake-container', { className: 'dot', style: { width: 12, top: 4, left: 2 } }],
  ]);
  // After the first commit: the height that is no value and the label that is no text are gone,
  // the width and the font size go to the style engine, which drops what it cannot read
  // (bake-css adapter_release.rs), and the Pressable without a handler stops listening. Of the
  // views the build read in full, the one with words where numbers belong still goes as it is
  // written; the one with a BigInt and an object takes the conversion, which leaves both out, so
  // the batch has nothing its writer cannot write.
  assert.deepEqual(
    device.batches
      .slice(1)
      .flatMap((batch) => batch.commands)
      .map((c) => (c.op === 'event' ? [c.op, c.type, c.listener] : [c.op, c.props])),
    [
      ['update', { style: { width: 'wide', opacity: 1 } }],
      ['update', { value: 'After' }],
      ['update', { style: { fontSize: 'NaNrem', color: 'red' } }],
      ['event', 'click', null],
      ['update', { className: 'bar', style: { width: 'wide', opacity: 'faint' } }],
      ['update', { style: { left: 2 }, className: 'dot' }],
    ],
  );
  // A bundle that checks every render, as a bake dev bundle does, refuses the same update.
  const checked = await deviceRun(withEnv('BAKE_DEV_CHECKS', '1', () => build('ios')));
  assert.deepEqual(
    checked.thrown.map((error) => error.message),
    ['Unsupported value for style "width". Use a non-negative number, percentage or "auto".'],
  );
  // React takes the screen down with the error, as every bundle did before release stopped checking.
  assert.deepEqual(
    checked.batches.slice(1).map((batch) => batch.commands[0].op),
    ['remove'],
  );
  // In the first render the build refuses it, at the view.
  screen('true');
  const refused = build('ios');
  assert.equal(refused.ok, false);
  const diagnostics = refused.diagnostics.join('\n');
  assert.match(diagnostics, /First-screen bake failed for ios/);
  assert.match(
    diagnostics,
    /src\/App\.tsx:9:\d+: .*Unsupported value for style "width"\. Use a non-negative number, percentage or "auto"\./,
  );
});
