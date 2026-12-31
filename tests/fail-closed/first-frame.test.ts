// The frames that a native build bakes, and what a failed bake leaves.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { bake, buildApp, here, repo } from './fixtures.ts';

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
