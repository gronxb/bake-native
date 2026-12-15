// node --test tools/check-repo-rules.test.ts
// Repository rules (tools/check-repo-rules.ts): each rule catches a fixture that breaks it,
// ignores a look-alike and files it does not read, and the repository's own files pass.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { LEGACY_E2E_CONFIGS, RULES, findViolations } from './check-repo-rules.ts';

const script = fileURLToPath(new URL('./check-repo-rules.ts', import.meta.url));
// Built from parts so this file does not match itself.
const w = (...parts) => parts.join('');
const rules = (file, text) => findViolations(file, text).map((v) => v.rule);

test('every rule has an id, the files it reads, a pattern and a fix', () => {
  for (const r of RULES) {
    assert.match(r.id, /^[a-z-]+$/);
    assert.ok(r.files instanceof RegExp && r.pattern instanceof RegExp && r.pattern.global, r.id);
    assert.ok(r.fix.length > 40, r.id);
  }
});

test('kill-by-pattern: stopping processes by name in scripts', () => {
  for (const line of [
    `${w('p', 'kill')} -f xcodebuild`,
    `execSync('${w('kill', 'all')} Simulator')`,
    `${w('task', 'kill')} /F /IM node.exe`,
    `${w('Stop', '-Process')} -Name adb -Force`,
  ]) {
    assert.deepEqual(rules('tests/e2e/x.ts', line), ['kill-by-pattern'], line);
  }
  assert.deepEqual(rules('tools/x.sh', `${w('p', 'kill')} adb`), ['kill-by-pattern']);
  // By pid is fine, and so is prose.
  for (const line of [
    'process.kill(pid, "SIGTERM")',
    `${w('task', 'kill')} /PID 42`,
    `${w('Stop', '-Process')} -Id $p.Id`,
  ]) {
    assert.deepEqual(rules('tests/e2e/x.ts', line), [], line);
  }
  assert.deepEqual(rules('docs/testing.mdx', `never ${w('p', 'kill')}`), []);
});

test('agent-device-transport: setting the shared daemon transport or server mode', () => {
  const name = (s) => w('AGENT_DEVICE_', 'DAEMON_', s);
  assert.deepEqual(rules('tests/e2e/a.ts', `env: { ${name('TRANSPORT')}: 'http' }`), ['agent-device-transport']);
  assert.deepEqual(rules('tools/run.sh', `${name('SERVER_MODE')}=dual node x.ts`), ['agent-device-transport']);
  assert.deepEqual(rules('tests/e2e/a.ts', `delete env.${name('TRANSPORT')}`), []);
  assert.deepEqual(rules('docs/x.md', `${name('TRANSPORT')}=http`), []);
});

test('fbjni: no fbjni includes, namespaces or Gradle coordinates', () => {
  const fb = w('fb', 'jni');
  assert.deepEqual(rules('native/android/x/Foo.cpp', `#include <${fb}/${fb}.h>`), ['fbjni']);
  assert.deepEqual(rules('native/android/build.gradle.kts', `implementation("com.facebook.${fb}:${fb}:0.6.0")`), [
    'fbjni',
  ]);
  assert.deepEqual(rules('native/android/x/Foo.h', `// generated through kolibri (no ${fb}, no JNI functions)`), []);
});

test('hand-written-jni: no Java_ functions in C or C++', () => {
  const fn = `JNIEXPORT void JNICALL ${w('Java', '_')}com_example_Foo_bar(JNIEnv*, jobject)`;
  assert.deepEqual(rules('native/android/foo.cpp', fn), ['hand-written-jni']);
  assert.deepEqual(
    rules('native/rust/crates/x/src/jni.rs', `extern "system" fn ${w('Java', '_')}x_y(env: JNIEnv)`),
    [],
  );
});

test('js-to-native: no Static Hermes compiler in build scripts', () => {
  const sh = w('sher', 'mes');
  assert.deepEqual(rules('tools/build-hermes/run.ts', `run('${sh}', ['-emit-c', 'app.js'])`), ['js-to-native']);
  assert.deepEqual(rules('native/hermes/CMakeLists.txt', `add_custom_command(COMMAND ${sh}.exe app.js)`), [
    'js-to-native',
  ]);
  // The statically linked Hermes library is not JS compiled to native code.
  assert.deepEqual(rules('tools/build-xcframework/build.ts', '// libhermes.a: static Hermes archives'), []);
});

test('view-flattening: no collapsable prop in the packages', () => {
  const c = w('collap', 'sable');
  assert.deepEqual(rules('packages/react/src/primitives.tsx', `export interface ViewProps { ${c}?: boolean }`), [
    'view-flattening',
  ]);
  assert.deepEqual(rules('packages/react/src/primitives.test.ts', `assert.equal(props.${c}, undefined)`), []);
  assert.deepEqual(rules('examples/app/src/App.tsx', `<View ${c}={false} />`), []);
});

test('single-end-to-end-config: tests/e2e/e2e.config.ts is the only E2E config', () => {
  assert.deepEqual(rules('tests/e2e/e2e.new-feature.config.ts', 'export default {};\n'), ['single-end-to-end-config']);
  assert.deepEqual(rules('tests/e2e/e2e.registry-modules.config.ts', 'export default {};\n'), [
    'single-end-to-end-config',
  ]);
  assert.deepEqual(rules('tests/e2e/e2e.config.ts', 'export default {};\n'), []);
  // The configs the unified one replaced are gone for good: recreating one is a violation.
  for (const name of ['scenarios', 'a11y-overlays', 'intl-format']) {
    const path = `tests/e2e/e2e.${name}.config.ts`;
    assert.equal(LEGACY_E2E_CONFIGS.has(path), false, path);
    assert.deepEqual(rules(path, 'export default {};\n'), ['single-end-to-end-config'], path);
  }
  // A legacy config still on the allowlist, and specs, are not this rule's business.
  assert.deepEqual(rules('tests/e2e/e2e.parity5.config.ts', 'export default {};\n'), []);
  assert.deepEqual(rules('tests/e2e/scenarios/registry-modules/primitives.e2e.ts', 'export default {};\n'), []);
  assert.deepEqual(rules('tests/e2e/platform/keyboard/keyboard.e2e.ts', 'export default {};\n'), []);
});

test('single-end-to-end-config: the fix names the suite layout and the five commands', () => {
  const [violation] = findViolations('tests/e2e/e2e.new-feature.config.ts', 'export default {};\n');
  const { fix } = RULES.find((rule) => rule.id === violation.rule);
  for (const part of [
    'tests/e2e/e2e.config.ts',
    'tests/e2e/scenarios/',
    'tests/e2e/platform/',
    'pnpm e2e:<platform>',
  ]) {
    assert.ok(fix.includes(part), part);
  }
});

test('vendored sources are not checked', () => {
  assert.deepEqual(rules('native/rust/vendor/taffy/run.sh', `${w('p', 'kill')} x`), []);
});

test('the CLI reports path:line:col [rule] and the fix, exit 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-rules-'));
  writeFileSync(join(dir, 'x.ts'), `ok();\nexecSync('${w('kill', 'all')} -9 Simulator');\n`);
  const r = spawnSync(process.execPath, [script, 'x.ts'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^x\.ts:2:11: \[kill-by-pattern\]/m);
  assert.match(r.stderr, /pids your own run started/);
});

test('the repository follows the rules', () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
