// Rules on small apps: native modules, library packages, and where each error points to.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'vitest';
import { bake, buildApp, buildFixture, repo } from './fixtures.ts';

test('an unsupported Intl member points to the source relative to a linked app root', async () => {
  const r = await buildFixture('intl-unsupported', { linkRoot: true });
  const error = r.errors?.find((e) => e.id === 'intl-unsupported');
  assert.ok(error, r.error ?? r.diagnostics?.join('\n'));
  assert.deepEqual([error.file, error.line, error.column], ['src/App.tsrx', 5, 24]);
});

test('both adapters report invalid SafeAreaView edges where the array is written', (t) => {
  for (const [adapter, file, source] of [
    ['react', 'App.tsx', "export default function App() { return <SafeAreaView edges={['top', 'start']} />; }"],
    ['octane', 'App.tsrx', "export function App() @{ <SafeAreaView edges={['top', 'start']} /> }"],
  ]) {
    const { root, run } = buildApp(t);
    writeFileSync(join(root, 'src', file), `import { SafeAreaView } from '@bake-native/${adapter}';\n${source}\n`);
    const { errors } = run('check', 'mac').targets.mac;
    assert.equal(errors.length, 1, JSON.stringify(errors));
    const [error] = errors;
    assert.deepEqual([error.id, error.file, error.line], ['safe-area-edges', `src/${file}`, 2]);
    assert.match(
      error.message,
      /\[safe-area-edges\] Use an edges array containing only "top", "right", "bottom", or "left"/,
    );
  }
});

// The author of an app cannot rename the prop of a package's component, so a wrapper has to be a way out.
for (const [adapter, extension, at, wrap] of [
  ['react', 'tsx', '', (markup) => `return ${markup};`],
  ['octane', 'tsrx', '@', (markup) => markup],
] as const) {
  test(`a ${adapter} component of a package that takes no CSS as its style gets it through a wrapper`, (t) => {
    const { root, run } = buildApp(t);
    const kit = join(root, 'node_modules/card-kit');
    mkdirSync(kit, { recursive: true });
    writeFileSync(
      join(kit, 'package.json'),
      JSON.stringify({ name: 'card-kit', version: '1.0.0', type: 'module', exports: `./index.${extension}` }),
    );
    writeFileSync(
      join(kit, `index.${extension}`),
      `import { Text } from '@bake-native/${adapter}';
export function Card(props) ${at}{ ${wrap('<Text>{props.style.cornerRadius}</Text>')} }
`,
    );
    writeFileSync(
      join(root, 'src', `App.${extension}`),
      `import { Card } from 'card-kit';
function LookCard(props) ${at}{ ${wrap('<Card style={props.look} />')} }
function Direct() ${at}{ ${wrap('<Card style={{ cornerRadius: 8 }} />')} }
function Wrapped() ${at}{ ${wrap('<LookCard look={{ cornerRadius: 8 }} />')} }
export ${adapter === 'react' ? 'default ' : ''}function App() ${at}{ ${wrap('<><Direct /><Wrapped /></>')} }
`,
    );
    const { mac } = run('check', 'mac').targets;
    assert.deepEqual(
      mac.errors?.map((e) => [e.id, e.line]),
      [
        ['inline-style-property', 3],
        ['css-property', 3],
      ],
      JSON.stringify(mac),
    );
  });
}

for (const [renderer, file, component] of [
  ['octane', 'App.tsrx', 'export function App() @{ <text>{dir()}</text> }'],
  ['react', 'App.tsx', 'export function App() { return <bake-text>{dir()}</bake-text>; }'],
]) {
  test(`importing a locale helper from the package root adds no unused ${renderer} code`, (t) => {
    const { root, run } = buildApp(t);
    const bytes = (entry) => {
      writeFileSync(join(root, 'src', file), `import { dir } from ${JSON.stringify(entry)};\n${component}`);
      const result = run('build', 'web');
      assert.ok(result.ok, JSON.stringify(result.targets));
      const assets = join(root, 'dist/web/assets');
      return readdirSync(assets)
        .filter((file) => file.endsWith('.js'))
        .reduce((total, file) => total + readFileSync(join(assets, file)).length, 0);
    };
    const direct = bytes(join(repo, 'packages/core/src/locale.js').replaceAll('\\', '/'));
    assert.ok(direct > 0);
    assert.equal(bytes('@bake-native/core'), direct);
    assert.equal(bytes(`@bake-native/${renderer}`), direct);
  });
}

// Ten builds and checks: more than the default 60 s on a CI runner.
test(
  'a mobile-only module fails at live required calls and permits a guarded desktop fallback',
  { timeout: 240_000 },
  (t) => {
    const { root, source, run } = buildApp(t);
    const dest = join(root, 'native/share');
    mkdirSync(dest, { recursive: true });
    for (const file of ['Share.native.ts', 'Share.ios.swift', 'Share.kt'])
      cpSync(join(repo, 'registry/modules/share', file), join(dest, file));
    const app = (body) =>
      source(`import { NativeModuleRegistry as registry } from '@bake-native/octane';
export function App() @{ const go = () => { ${body} }; <view onClick={go}>Share</view> }`);
    const call = "registry.getEnforcing('Share').share({ title: 'Hi' });";
    app(call);
    const required = run('check', 'ios,android,mac,windows,web');
    for (const target of ['ios', 'android']) assert.equal(required.targets[target].ok, true);
    for (const target of ['mac', 'windows', 'web']) assert.equal(required.targets[target].errors[0].id, 'module-share');
    app("const share = registry.get('Share'); if (!share) return; share.share({ title: 'Hi' });");
    const fallback = run('build', 'mac,windows,web');
    assert.ok(fallback.ok, JSON.stringify(fallback.targets));
    for (const target of ['mac', 'windows']) {
      assert.deepEqual(fallback.targets[target].requires.modules, []);
      assert.deepEqual(fallback.targets[target].registration.appModules, []);
    }
    // Octane captures the registry by identity in a keyed row's memo dependencies.
    source(`import { NativeModuleRegistry } from '@bake-native/octane';
import { useState } from 'octane';
export function App() @{
  const [picked, setPicked] = useState('first');
  <view>@for (const item of ['first', 'second']; key item) {
    <view aria-pressed={item === picked} onClick={() => {
      setPicked(item);
      NativeModuleRegistry.get('Share')?.share({ title: item });
    }}>{item}</view>
  }</view>
}`);
    const rows = run('build', 'mac');
    assert.ok(rows.ok, JSON.stringify(rows.targets));
    assert.deepEqual(rows.targets.mac.requires.modules, []);
    app(`registry.get('Share')?.share({ title: 'Hi' }); ${call}`);
    assert.equal(run('check', 'windows').targets.windows.errors[0].id, 'module-share');
    app(`if (import.meta.env.BAKE_TARGET === 'ios') { ${call} }`);
    const desktop = run('build', 'mac');
    assert.ok(desktop.ok, JSON.stringify(desktop.targets));
    assert.deepEqual(desktop.targets.mac.requires.modules, []);
    writeFileSync(
      join(root, 'src/fallback.js'),
      "import { NativeModuleRegistry } from '@bake-native/octane'; export function run() { NativeModuleRegistry.getEnforcing('Share').share({ title: 'mobile only' }); }",
    );
    app(
      `const share = registry.get('Share'); if (share) { share.share({ title: 'Hi' }); } else import('./fallback').then((m) => m.run());`,
    );
    assert.equal(run('check', 'web').targets.web.errors[0].file, 'src/fallback.js');
  },
);

test('an iOS package omits signatures for its guarded Android-only module', (t) => {
  const { root, source, run } = buildApp(t);
  const dir = join(root, 'native/scanner');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'Scanner.native.ts'),
    "import type { NativeModule } from '@bake-native/core'; export interface Scanner extends NativeModule { scan(): void; }",
  );
  writeFileSync(join(dir, 'Scanner.kt'), 'class Scanner : ScannerSpec() { override fun scan() {} }');
  writeFileSync(join(root, 'package.json'), '{"name":"scan","bakenative":{"package":{"name":"Scan"}}}');
  source(
    "import { NativeModuleRegistry } from '@bake-native/octane'; export function App() @{ <view onClick={() => { NativeModuleRegistry.get('Scanner')?.scan(); }}>Scan</view> }",
  );
  const build = run('build', 'ios');
  assert.ok(build.ok, JSON.stringify(build.targets));
  assert.deepEqual(build.targets.ios.requires.native, {});
  assert.deepEqual(build.targets.ios.registration.appModules, []);
});

function installedCoreApp(t: TestContext) {
  const { root, source, run } = buildApp(t);
  const feature = join(root, 'src/node_modules/gallery-feature');
  const core = join(feature, 'node_modules/@bake-native/core');
  const original = join(repo, 'packages/core');
  mkdirSync(core, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(original, 'package.json'), 'utf8'));
  for (const file of ['package.json', ...pkg.files.filter((f) => !f.startsWith('!'))]) {
    // THIRD_PARTY_NOTICES.txt is written only when the package is packed (tools/release/third-party.ts).
    if (file === 'THIRD_PARTY_NOTICES.txt' && !existsSync(join(original, file))) continue;
    cpSync(join(original, file), join(core, file), { recursive: true });
  }
  // A local package patch moves the declaration lines relative to the CLI's own copy.
  const nativeFile = join(core, 'src/native.js');
  writeFileSync(nativeFile, '// Local installation\n' + readFileSync(nativeFile, 'utf8'));
  writeFileSync(
    join(feature, 'package.json'),
    JSON.stringify({ name: 'gallery-feature', type: 'module', exports: './index.js' }),
  );
  writeFileSync(
    join(feature, 'index.js'),
    `import { NativeModuleRegistry } from '@bake-native/core';
export function gallery() { return NativeModuleRegistry.get('GalleryScreen')?.route; }
export function scan() { return NativeModuleRegistry.getEnforcing('Scanner').scan(); }`,
  );
  for (const [name, member] of [
    ['GalleryScreen', 'readonly route: string;'],
    ['Scanner', 'scan(): void;'],
    ['Preview', 'readonly route: string;'],
  ]) {
    const dir = join(root, 'native', name.toLowerCase());
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, name + '.native.ts'),
      `import type { NativeModule } from '@bake-native/core'; export interface ${name} extends NativeModule { ${member} }`,
    );
  }
  writeFileSync(join(root, 'native/scanner/Scanner.kt'), 'class Scanner : ScannerSpec() { override fun scan() {} }');
  writeFileSync(
    join(root, 'src/native.js'),
    `export const NativeModuleRegistry = { get: () => ({ route: 'local' }) };
export function hasNative(name) { return name === 'Preview'; }`,
  );
  return { source, run, nativeFile, core, pkg };
}

test('an installed core registers only the optional gallery module on iOS', (t) => {
  const { source, run } = installedCoreApp(t);
  source(`import { gallery, scan } from 'gallery-feature';
import { NativeModuleRegistry } from './native.js';
export function App() @{ <view onClick={() => {
  gallery();
  console.log(NativeModuleRegistry.get('Preview')?.route);
  if (import.meta.env.BAKE_TARGET === 'android') scan();
}}>Gallery</view> }`);
  const ios = run('build', 'ios');
  assert.ok(ios.ok, JSON.stringify(ios.targets));
  assert.deepEqual(ios.targets.ios.requires.optionalNativeModules, ['GalleryScreen']);
  assert.deepEqual(ios.targets.ios.requires.nativeModules, []);
  assert.deepEqual(ios.targets.ios.registration.appModules, ['GalleryScreen']);
});

function scannerApp(t: TestContext) {
  const app = installedCoreApp(t);
  app.source(`import { scan } from 'gallery-feature';
export function App() @{ <view onClick={scan}>Scan</view> }`);
  return app;
}

test('an installed core reports the Android-only scanner on iOS and web', (t) => {
  const { run } = scannerApp(t);
  const unsupported = run('check', 'ios,web');
  for (const target of ['ios', 'web']) assert.equal(unsupported.targets[target].errors[0]?.id, 'module-scanner');
});

test('an installed core with changed native exports is rejected', (t) => {
  const { run, nativeFile } = scannerApp(t);
  const runtime = readFileSync(nativeFile, 'utf8');
  writeFileSync(nativeFile, runtime.replace('export function hasNative(', 'export { hasNative }; function hasNative('));
  assert.match(run('check', 'ios').targets.ios.diagnostics.join(' '), /Cannot identify the native exports/);
});

test('an installed core with a mismatched version is rejected', (t) => {
  const { run, core, pkg } = scannerApp(t);
  writeFileSync(join(core, 'package.json'), JSON.stringify({ ...pkg, version: '9.9.9' }));
  assert.match(run('check', 'ios').targets.ios.diagnostics.join(' '), /@bake-native\/core 9\.9\.9.*Install the same/);
});
