import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { androidStages } from './check-android-stages.ts';
import { plan } from './check-plan.ts';
import { parseToml, rustFilesRun, rustTokens } from './ci-tests-cargo.ts';
import { STUDIO_WASM, webStages } from './check-web-stages.ts';

const step = (label: string, cmd: string, args: string[], extra = {}) => ({ label, cmd, args, ...extra });
const stages = webStages(step, 'vitest', { CARGO_TARGET_DIR: 'tools-target' });

test('the core test of the docs stage runs after the build, on the file the build writes', () => {
  const docs = stages.docs!();
  const build = docs.findIndex((s) => s.args.includes('@bake-native/docs'));
  const core = docs.findIndex((s) => s.args.includes('tests/style-order/core.test.ts'));
  expect(build).toBe(0);
  expect(core).toBeGreaterThan(build);
  expect(docs[core]!.env).toEqual({ BAKE_CORE_WASM: STUDIO_WASM });

  const script = readFileSync(join(import.meta.dirname, '../docs/scripts/build-studio-wasm.ts'), 'utf8');
  expect(script).toContain("const outDir = join(docsDir, 'public', 'studio');");
  expect(script).toContain("const wasmOut = join(outDir, 'bake-core.wasm');");
  expect(STUDIO_WASM).toBe('docs/public/studio/bake-core.wasm');
});

test('web-virtual compares with Chromium and checks the Tailwind sheet without writing it', () => {
  const commands = stages['web-virtual']!().map(({ cmd, args }) => [cmd, ...args].join(' '));
  expect(commands).toContain('node tools/conformance/css-diff/run-chromium-diff.ts');
  expect(commands).toContain('node examples/shadcn/tailwind.ts --check');
});

test('android-modules runs the tests of the demo, of all registry modules and of the Brownfield app', () => {
  const commands = androidStages(step, 'vitest')['android-modules']!().map(({ cmd, args }) => [cmd, ...args].join(' '));
  expect(commands).toEqual([
    'sh native/android/gradlew --project-dir native/android :bakenative-demo:testDebugUnitTest',
    'node tools/registry-module-tests.ts --target android',
    'node examples/brownfield-modules.ts android',
    'sh examples/android-brownfield/gradlew --project-dir examples/android-brownfield :app:testDebugUnitTest',
  ]);
});

test('web-virtual runs every test of the vendored Taffy, and a change of one of its files selects the stage', () => {
  const repo = join(import.meta.dirname, '..');
  const files = execFileSync('git', ['ls-files', 'native/rust/vendor/taffy'], { cwd: repo, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\/(?:src\/.*\.rs|Cargo\.toml)$/.test(f));
  const read = (file: string) => readFileSync(join(repo, file), 'utf8');
  const manifest = 'native/rust/vendor/taffy/Cargo.toml';
  const manifests = new Map([[manifest, parseToml(manifest, read(manifest))]]);
  const sources = { has: (f: string) => files.includes(f), tokens: (f: string) => rustTokens(read(f)) };
  const rust = files.filter((f) => f.endsWith('.rs'));
  const cargo = stages['web-virtual']!().filter((s) => s.cmd === 'cargo');
  const [all, asBakeCore] = cargo.map(({ args }) => [...rustFilesRun(args, 'linux', manifests, rust, sources)].sort());
  const marked = rust.filter((f) => /#\[test\]/.test(read(f)));
  expect(marked.length).toBeGreaterThan(20);
  expect(all).toEqual(marked);
  // The same unit tests: without these features the file would be empty.
  expect(asBakeCore!.length).toBeGreaterThan(20);
  for (const { env } of cargo) expect(env).toEqual({ CARGO_TARGET_DIR: 'tools-target' });
  for (const file of files)
    expect(plan([file], { full: false, quick: false, cargo: true }).run).toContain('web-virtual');
});

test('the docs build uses the cargo directory of the tools', () => {
  expect(stages.docs!()[0]!.env).toEqual({ CARGO_TARGET_DIR: 'tools-target' });
});
