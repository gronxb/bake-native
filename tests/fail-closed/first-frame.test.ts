// The frames that a native build bakes, and what a failed bake leaves.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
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
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { BAKED_MAGIC, CUSTOM_TYPE, TAG_ID, decodeBaked } from '@bake-native/core/host';
import { previewCommit, previewScreens } from '../../packages/cli/src/build-preview.ts';
import { framePlan, verifyFrames } from '../../packages/cli/src/build-frames.ts';
import { copyBundleFiles } from '../../packages/cli/src/xcframework.ts';
import { bake, buildApp, here, repo } from './fixtures.ts';

test('Strong publishes only native frames that the device VM adopts, across targets and locales', (t) => {
  const { root, source, run } = buildApp(t);
  const config = join(root, 'bake.config.ts');
  writeFileSync(join(root, 'package.json'), '{"name":"first-frame"}');
  writeFileSync(
    config,
    "export default { compiler: { strong: true }, targets: ['mac', 'ios'], locales: ['en', 'ko'] };",
  );
  source("export function App({ name = 'Guest' }) @{ <text>{name + new Date(0).getUTCHours()}</text> }");
  const built = run('build', 'mac,ios');
  assert.ok(built.ok, JSON.stringify(built.targets));
  const files = ['mac', 'ios'].flatMap((target) =>
    ['app.hbc', 'frame.baked', 'manifest.json'].map((name) => {
      const path = join(root, 'dist', target, name);
      assert.equal(built.targets[target].artifacts[name], path);
      return path;
    }),
  );
  const original = files.map((p) => readFileSync(p));
  const resources = join(root, 'BakeNativeApp');
  mkdirSync(resources);
  copyBundleFiles(join(root, 'dist/ios'), resources);
  for (const name of ['frame.baked', 'app.hbc']) {
    assert.deepEqual(readFileSync(join(resources, name)), readFileSync(join(root, 'dist/ios', name)));
  }
  source(
    "import { locale } from '@bake-native/octane'; export function App() @{ if (import.meta.env.BAKE_TARGET === 'ios' && locale() === 'ko') throw new Error('no Korean screen'); <text>Updated</text> }",
  );
  writeFileSync(
    config,
    "export default { compiler: { strong: true }, targets: ['mac', 'ios'], locales: ['ko', 'en'] };",
  );
  const failed = run('build', 'mac,ios');
  assert.equal(failed.ok, false);
  assert.match(failed.targets.ios.diagnostics.join(' '), /ios[\s\S]*no Korean screen/);
  assert.deepEqual(
    files.map((p) => readFileSync(p)),
    original,
  );
  for (const [expression, reason] of [
    ['Date.now()', 'Date.now()'],
    ['new Date(0).getHours()', 'getHours()'],
  ]) {
    source(`const first = ${expression}; export function App() @{ <text>{first}</text> }`);
    const report = run('build', 'mac');
    assert.equal(report.ok, false);
    assert.ok(report.targets.mac.errors.some((e) => e.file === 'src/App.tsrx' && e.message.includes(reason)));
  }
  source(
    "import { NativeModuleRegistry } from '@bake-native/octane'; export function App() @{ <text>{NativeModuleRegistry.get('AppInfo') ? 'yes' : 'no'}</text> }",
  );
  const registryRead = run('build', 'mac');
  assert.ok(
    registryRead.targets.mac.errors.some(
      (e) => e.file === 'src/App.tsrx' && e.message.includes("hasNative('AppInfo')"),
    ),
  );
  // Both the preview and device expose a frame clock. Verify adoption on Hermes, then
  // substitute the previous release's snapshot to exercise both mismatch checks.
  source(
    "const raf = typeof requestAnimationFrame === 'function'; export function App() @{ <text>{raf ? 'frame clock' : 'no frame clock'}</text> }",
  );
  const clock = run('build', 'mac').targets.mac;
  assert.ok(clock.ok, JSON.stringify(clock));
  const headless =
    process.env.BAKE_HEADLESS ??
    join(
      process.env.CARGO_TARGET_DIR ?? join(repo, 'native/rust/target'),
      'debug',
      process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless',
    );
  const boot = () => JSON.parse(execFileSync(headless, ['--bundle', clock.artifacts['app.hbc']], { encoding: 'utf8' }));
  const adopted = boot();
  assert.equal(adopted.bakedLoaded, true);
  assert.deepEqual(adopted.frame0Texts, ['frame clock']);
  assert.equal(adopted.viewsCreatedOnAdopt, 0);
  const plan = framePlan({ preview: {} } as any, ['ko', 'en']);
  const verify = () => verifyFrames({ target: 'mac', outDir: clock.dir, hbcFnv: clock.hbcFnv }, plan);
  verify();
  writeFileSync(clock.artifacts['frame.baked'], original[1]);
  assert.throws(verify, /manifest does not pair frame\.baked/);
  const refused = boot();
  assert.equal(refused.bakedLoaded, false);
  assert.equal(refused.viewsBeforeHermes, 0);
  writeFileSync(config, "export default { bake: false, targets: ['mac'] };");
  writeFileSync(join(root, 'package.json'), '{"octane":{"strong":true}}');
  assert.match(run('build', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
  assert.match(run('check', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
});

function bakeProbeEnv() {
  const env = { ...process.env };
  if (process.platform === 'win32') {
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const artifacts = process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
    env[key] = `${join(artifacts, 'windows/x64')};${env[key] ?? ''}`;
  }
  return env;
}

test('SwiftUI controls send keyboard hints and accessible names in the first native commit', (t) => {
  const { root, source, run } = buildApp(t);
  source(`import { Button, Host, TextField, accessibilityLabel } from '@bake-native/octane/ui/swift-ui';
export function App() @{
  <Host matchContents>
    <TextField placeholder="Website" autoCapitalize="none" autoCorrect={false} inputMode="url" enterKeyHint="go" />
    <Button systemImage="gearshape" modifiers={[accessibilityLabel('Settings')]} />
  </Host>
}`);
  const build = run('build', 'ios');
  assert.ok(build.ok, JSON.stringify(build.targets));
  const snapshot = decodeBaked(readFileSync(join(root, 'dist/ios/frame.baked')));
  const host = snapshot.nodes.find((node) => node.customTypeId === CUSTOM_TYPE.SwiftUi);
  const { children } = JSON.parse(host.payload);
  const field = children.find((child) => child.kind === 'textfield');
  assert.deepEqual(field?.props, {
    placeholder: 'Website',
    text: '',
    autoCapitalize: 'none',
    autoCorrect: false,
    inputMode: 'url',
    enterKeyHint: 'go',
  });
  const button = children.find((child) => child.kind === 'button');
  assert.deepEqual(button?.props.modifiers, [{ $type: 'accessibilityLabel', value: 'Settings' }]);
});

test('a failed first render cannot publish a commit the app already posted', () => {
  const posted = `const text = __bn.create(${TAG_ID.Text}); __bn.text(text, 'Ready'); __bn.insert(__bn.root(), text, null);`;
  const probe = (js: string) =>
    previewScreens(
      { root: here, baked: true },
      'ios',
      { react: { reactRootParams: () => null } } as any,
      { js, css: '', chunks: [], lintTarget: { target: 'ios' }, bundle: { errors: [] } } as any,
    );
  const successful = probe(posted);
  assert.equal(successful.preview.mockBn._root.children[0].text, 'Ready');
  assert.throws(() => probe(posted + "throw new Error('device data is unavailable');"), /device data is unavailable/);
});

test('a failed locale bake leaves no shippable native bundle', { timeout: 240_000 }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bake-frame-locale-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), '{"name":"first-frame"}');
  writeFileSync(
    join(root, 'bake.config.ts'),
    `
    import { defineConfig } from 'bake-native';
    export default defineConfig({ targets: ['mac'], locales: ['ko', 'en'] });
  `,
  );
  const build = (value) => {
    writeFileSync(
      join(root, 'src/App.tsrx'),
      `
      import { locale } from '@bake-native/octane';
      export function App() @{
        const text = locale() === 'ko' ? ${value} : 'Hello';
        <text>{text}</text>
      }
    `,
    );
    return spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', 'mac', '--json'], {
      encoding: 'utf8',
      env: bakeProbeEnv(),
    });
  };
  const bundle = join(root, 'dist/mac');
  const pass = build("'안녕하세요'");
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  const snapshot = readFileSync(join(bundle, 'frame.baked'));
  assert.equal(snapshot.readUInt32LE(0), BAKED_MAGIC);

  const fail = build('String(Date.now())');
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  const result = JSON.parse(fail.stdout).targets.mac;
  assert.equal(result.ok, false);
  assert.match(result.errors[0]?.message, /Date\.now\(\).*ko/s);
  assert.equal(existsSync(bundle), false, 'a failed locale bake left a partial native bundle');
});

test('a requested bake records the render without running effects', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bake-frame-effects-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsrx'),
    `
    import { useEffect, useLayoutEffect, useInsertionEffect } from 'octane';
    export function App() @{
      useInsertionEffect(() => { throw new Error('runtime insertion effect'); });
      useLayoutEffect(() => { throw new Error('runtime layout effect'); });
      useEffect(() => { throw new Error('runtime passive effect'); });
      <text>Baked content</text>
    }
  `,
  );
  const result = spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', 'mac', '--json'], {
    encoding: 'utf8',
    env: bakeProbeEnv(),
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).targets.mac.ok, true);
  const bundle = join(root, 'dist/mac');
  const snapshot = readFileSync(join(bundle, 'frame.baked'));
  assert.equal(snapshot.readUInt32LE(0), BAKED_MAGIC);
  assert.ok(snapshot.includes(Buffer.from('Baked content')));
  const js = readFileSync(join(bundle, 'app.js'), 'utf8');
  // Force a bake without the prelude. An unchecked first render must still fail.
  const chunkDir = join(bundle, 'chunks');
  const chunks = new Map<string, string>();
  if (existsSync(chunkDir)) {
    for (const file of readdirSync(chunkDir).filter((file) => file.endsWith('.js'))) {
      chunks.set('chunks/' + file.replace(/\.js$/, '.hbc'), readFileSync(join(chunkDir, file), 'utf8'));
    }
  }
  const bare = previewCommit(
    'globalThis.__bakeBaking = true;\n' + js,
    'src/App.tsrx',
    '',
    'mac',
    false,
    undefined,
    undefined,
    false,
    chunks,
  );

  assert.match(bare.loadError ?? '', /the bake prelude is not loaded/);
});
