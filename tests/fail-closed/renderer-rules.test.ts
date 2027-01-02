// Rules on React and Octane source: what the build refuses, and the line that each error points to.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { app, created, deviceRun, firstFrame, mainSource, repo, withEnv } from './renderer-app.ts';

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
          : '\nexport function App() @{ <view onClick={inspect}>Inspect</view> }'),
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
  <view><Button label={locale() === 'fr' ? 'Partager' : 'Share itinerary'} onPress={() => Share.share({ text: 'Route' })} /></view>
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

for (const renderer of ['react', 'octane']) {
  test(`the style of a generated view is checked as CSS where the app uses it: ${renderer}`, (t) => {
    const { root, source, run } = app(t, renderer);
    writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios'] };");
    const views = join(root, 'native/views');
    mkdirSync(views, { recursive: true });
    for (const file of ['Swatch.native.ts', 'Swatch.web.js', 'apple'])
      cpSync(join(repo, 'examples/native-view/native/views', file), join(views, file), { recursive: true });
    const manifest = join(root, 'package.json');
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    pkg.bakenative = { views: { Swatch: { apple: 'native/views/apple' } } };
    writeFileSync(manifest, JSON.stringify(pkg));
    const extension = renderer === 'react' ? 'js' : 'tsrx';
    writeFileSync(
      join(root, 'src/views.ts'),
      `export { Swatch as Paint } from '../native/views/generated/Swatch.${extension}';`,
    );
    const use = `<Paint color="#fff" side={48} style={{ filter: 'blur(3px)', userSelect: 'none' }} />`;
    source(
      `import { Paint } from './views';\nexport function App() ${renderer === 'react' ? `{ return ${use}; }` : `@{ ${use} }`}`,
    );
    // The generator writes for the renderer that the app uses.
    const generated = run('native', 'view', 'gen', 'native/views/Swatch.native.ts');
    assert.equal(generated.status, 0, generated.stderr);
    const { stdout, stderr } = run('check', '--target', 'ios', '--json');
    const { errors } = JSON.parse(stdout || JSON.stringify({ stderr })).targets.ios;
    for (const id of ['css-filter-function', 'inline-style-property'])
      assert.ok(
        errors?.some((e) => e.id === id && e.line === 2 && e.file.startsWith('src/App.')),
        `${id}: ${stdout}`,
      );
  });
}

test('React SwiftUI bakes on iOS and reports the universal alternative at its use site elsewhere', (t) => {
  const { root, build, source } = app(t, 'react');
  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios', 'android', 'mac'] };");
  source(`import { Host, VStack, Text, padding } from '@bake-native/react/ui/swift-ui';
export function App() {
  return <Host><VStack modifiers={[padding({ all: 12 })]}><Text>Platform settings</Text></VStack></Host>;
}`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Platform settings')));
  for (const target of ['android', 'mac']) {
    const refused = build(target);
    assert.equal(refused.ok, false, target);
    const rejected = refused.errors?.find(
      (e) => e.file === 'src/App.tsx' && e.line === 3 && e.id === 'ui-swift-ui-target',
    );
    assert.ok(rejected, JSON.stringify(refused));
    assert.match(rejected.message, /@bake-native\/react\/ui(?!\/swift-ui)/);
  }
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

// Host elements the build cannot read (component libraries: shadcn/ui, Radix) are checked when
// they are created, with the build's own support table. The first render is the bake, so a
// failing site on the first screen is a build error at that site.
// Each use builds the app twice, so it is a test of its own with its own time limit.
describe('React checks props spread onto a host when the element is created', () => {
  const screen = (source, use) =>
    source(`function Row(props: any) { return <bake-container data-slot="row" {...props} />; }
export function App() { return ${use}; }
function wide() { return 'wide'; }`);
  test('props that native takes build', (t) => {
    const { build, source } = app(t, 'react');
    screen(source, '<Row role="status" aria-label="State"><bake-text>Ready</bake-text></Row>');
    assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
    screen(
      source,
      `<Row style={{ pointerEvents: 'none', marginTop: 8 }} onClick={() => {}}><bake-text>Ready</bake-text></Row>`,
    );
    assert.equal(build('android').ok, true);
  });
  const created = [1, 71];
  test.for([
    [
      '<Row title="tip"><bake-text>Ready</bake-text></Row>',
      'attribute-title',
      created,
      /Instead: visible text or aria-label/,
    ],
    // A value that the build reads is refused at the start of its style object, before anything is created.
    [
      '<Row style={{ marginTop: "wide" }}><bake-text>Ready</bake-text></Row>',
      'css-value',
      [2, 44],
      /`margin-top: wide` is not supported on native targets.* An object in the `style` of a component is checked as CSS/,
    ],
    // One that comes from a function is found when the element is created.
    [
      '<Row style={{ marginTop: wide() }}><bake-text>Ready</bake-text></Row>',
      'react-host-props',
      created,
      /Instead: a class, or write a supported style on the element itself/,
    ],
    [
      '<Row onClick="open"><bake-text>Ready</bake-text></Row>',
      'react-host-props',
      created,
      /Pass a function for onClick/,
    ],
    [
      '<Row src="/a.png"><bake-text>Ready</bake-text></Row>',
      'react-host-props',
      created,
      /Instead: write src on the element itself/,
    ],
  ] as Array<[string, string, number[], RegExp]>)('%s is an error', ([use, rule, place, alternative], t) => {
    const { build, source } = app(t, 'react');
    screen(source, use);
    for (const target of ['ios', 'android']) {
      const report = build(target);
      assert.equal(report.ok, false, use);
      const error = report.errors?.find((e) => e.id === rule);
      assert.ok(error, JSON.stringify(report));
      const found = [error.file, error.line, error.column];
      assert.deepEqual(found, ['src/App.tsx', ...place], `the error for ${use} points to ${found.join(':')}`);
      assert.match(error.message, alternative);
    }
  });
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
    const place = [error.file, error.line];
    assert.deepEqual(place, ['src/App.tsx', line], `the error for ${use} points to ${place.join(':')}`);
    assert.match(error.message, alternative);
  }
});

test('React checks JSX of a component the build cannot resolve when it is created', (t) => {
  const { build, source } = app(t, 'react');
  const screen = (tag) =>
    source(`function Tag({ as: Comp, ...rest }: any) { return <Comp {...rest} />; }
export function App() { return <Tag as="${tag}"><bake-text>Ready</bake-text></Tag>; }`);
  screen('bake-container');
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  screen('marquee');
  const dynamic = build('ios');
  assert.equal(dynamic.ok, false);
  const error = dynamic.errors?.find((e) => e.id === 'element-unknown');
  assert.ok(error, JSON.stringify(dynamic));
  assert.deepEqual([error.file, error.line], ['src/App.tsx', 1]);
});

test('React resolves native namespace exports and draws a third-party member whose source native can run', (t) => {
  const { build, source } = app(t, 'react', undefined, ['radix-ui']);
  source(`import * as UI from '@bake-native/react';
export function App() { return <UI.View><UI.Text>Ready</UI.Text></UI.View>; }`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
  // The build does not know a package's members. They are checked when they are created, and the
  // package's own source is checked as before.
  source(`import { Slot } from 'radix-ui';
export function App() { return <Slot.Root><bake-container><bake-text>Ready</bake-text></bake-container></Slot.Root>; }`);
  assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('Ready')));
});

// A refused build looks for every error, so it takes as long as one that passes: one build for each test.
for (const [name, imports, jsx] of [
  [
    'AlertDialog',
    'AlertDialog as AlertDialogPrimitive',
    '<AlertDialogPrimitive.Root><AlertDialogPrimitive.Trigger>Ready</AlertDialogPrimitive.Trigger></AlertDialogPrimitive.Root>',
  ],
  ['Dialog', 'Dialog', '<Dialog.Root><Dialog.Trigger>Ready</Dialog.Trigger></Dialog.Root>'],
]) {
  test(`React refuses the third-party ${name} in the package's own source, which native cannot run`, (t) => {
    const { build, source } = app(t, 'react', undefined, ['radix-ui']);
    source(`import { ${imports} } from 'radix-ui';\nexport function App() { return ${jsx}; }`);
    const result = build('ios');
    assert.equal(result.ok, false, imports);
    assert.ok(
      result.errors.every((e) => e.file.includes('node_modules/')),
      imports,
    );
  });
}

test('React reports a third-party member that is picked at run time in the package, and nothing in the app', (t) => {
  const { build, source } = app(t, 'react', undefined, ['radix-ui']);
  source(`import { Dialog } from 'radix-ui';
function Dynamic({ part }: { part: 'Trigger' }) { const Element = Dialog[part]; return <Element>Ready</Element>; }
export function App() { return <Dynamic part="Trigger" />; }`);
  const rejected = build('ios');
  assert.equal(rejected.ok, false);
  const appErrors = rejected.errors.filter((e) => e.file === 'src/App.tsx');
  assert.deepEqual(appErrors, []);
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
  return <View style={{ backfaceVisibility: 'hidden' }}><Text style={{ fontSize: 16 }}>Details</Text></View>;
}
export default function App() {
  const [open, setOpen] = useState(false);
  return open ? <Details/> : <Pressable onPress={() => setOpen(true)}><Text>Open</Text></Pressable>;
}`);
  const style = build('ios');
  assert.equal(style.ok, false);
  const property = style.errors?.find((e) => /backfaceVisibility/.test(e.message));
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
  // The check of style values is the build's, and stays out of the bundle.
  assert.doesNotMatch(js, /Invalid inline style|Unencodable inline style/);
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
      ['update', { style: { fontSize: 'big', color: 'red' } }],
      ['event', 'click', null],
      ['update', { className: 'bar', style: { width: 'wide', opacity: 'faint' } }],
      ['update', { style: { left: 2 }, className: 'dot' }],
    ],
  );
  // A bundle that checks every render, as a bake dev bundle does, refuses the same update. This host has
  // no CSS engine to ask about the width, so the first refusal is the height, which is no value at all.
  const checked = await deviceRun(withEnv('BAKE_DEV_CHECKS', '1', () => build('ios')));
  assert.deepEqual(
    checked.thrown.map((error) => error.message),
    [
      'Unencodable inline style `height: {}` on native targets: value cannot be encoded and would be dropped at runtime. Instead: pass a supported value for `height` (inline-style-value).',
    ],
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
    /src\/App\.tsx:9:\d+: .*Invalid inline style `width: "wide"`: `width: wide` is not supported on native targets/,
  );
});
