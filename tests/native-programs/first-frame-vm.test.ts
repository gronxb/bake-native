// The baked frame against the device VM. It starts bake_headless, which the CI job
// signal-engine-and-rust builds; without it the test fails.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { framePlan, verifyFrames } from '../../packages/cli/src/build-frames.ts';
import { copyBundleFiles } from '../../packages/cli/src/xcframework.ts';
import { buildApp, repo } from '../fail-closed/fixtures.ts';
import { app, firstFrame } from '../fail-closed/renderer-app.ts';

const headless =
  process.env.BAKE_HEADLESS ??
  join(
    process.env.CARGO_TARGET_DIR ?? join(repo, 'native/rust/target'),
    'debug',
    process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless',
  );
const boot = (hbc: string, ...args: string[]) =>
  JSON.parse(execFileSync(headless, ['--bundle', hbc, ...args], { encoding: 'utf8' }));

// The root is empty in the baked frame. What JavaScript puts in it later has to show.
test.for([
  ['react', 'an effect', "const [text, setText] = useState(''); useEffect(() => setText('Loaded'), []); return text ? <Text>{text}</Text> : null;"],
  ['react', 'a Suspense with no fallback', 'return <Suspense fallback={null}><Body /></Suspense>;'],
  ['octane', 'an empty @pending', '@try { <Body /> } @pending { @if (false) { <Text>Never</Text> } }'],
] as const)('%s: an app with an empty baked frame shows what comes in later with %s', ([renderer, , body], t) => {
  const { root, source, build } = app(t, renderer);
  const strong = renderer === 'octane' ? "compiler: { strong: true }, " : '';
  writeFileSync(join(root, 'bake.config.ts'), `export default { ${strong}targets: ['mac'], allowEmptyFirstScreen: true };`);
  const at = renderer === 'octane' ? '@' : '';
  const inner = at ? 'const text = use(later); <Text>{text}</Text>' : 'return <Text>{use(later)}</Text>;';
  source(`import { ${at ? '' : 'Suspense, '}use, useEffect, useState } from '${renderer}';
import { Text } from '@bake-native/${renderer}';
const later = Promise.resolve('Loaded');
function Body() ${at}{ ${inner} }
export function App() ${at}{ ${body} }`);
  const { file } = firstFrame(build('mac'));
  const started = boot(join(dirname(file), 'app.hbc'), '--advance-ms', '1000');
  assert.deepEqual([started.bakedLoaded, started.frame0Texts, started.postIdleTexts], [true, [], ['Loaded']]);
});

// Eight builds, one after another: about 70 s on a CI runner.
test(
  'Strong publishes only native frames that the device VM adopts, across targets and locales',
  { timeout: 240_000 },
  (t) => {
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
    const adopted = boot(clock.artifacts['app.hbc']);
    assert.equal(adopted.bakedLoaded, true);
    assert.deepEqual(adopted.frame0Texts, ['frame clock']);
    assert.equal(adopted.viewsCreatedOnAdopt, 0);
    const plan = framePlan({ preview: {} } as any, ['ko', 'en']);
    const verify = () => verifyFrames({ target: 'mac', outDir: clock.dir, hbcFnv: clock.hbcFnv }, plan);
    verify();
    writeFileSync(clock.artifacts['frame.baked'], original[1]);
    assert.throws(verify, /manifest does not pair frame\.baked/);
    const refused = boot(clock.artifacts['app.hbc']);
    assert.equal(refused.bakedLoaded, false);
    assert.equal(refused.viewsBeforeHermes, 0);
    writeFileSync(config, "export default { bake: false, targets: ['mac'] };");
    writeFileSync(join(root, 'package.json'), '{"octane":{"strong":true}}');
    assert.match(run('build', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
    assert.match(run('check', 'mac').targets.mac.diagnostics.join(' '), /bake: false conflicts/);
  },
);
