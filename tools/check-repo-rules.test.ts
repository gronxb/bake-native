// node --test tools/check-repo-rules.test.ts
// Repository rules (tools/check-repo-rules.ts): each rule catches a fixture that breaks it,
// ignores a look-alike and files it does not read, and the repository's own files pass.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  E2E_CONFIG,
  E2E_SCRIPTS,
  FILE_SIZE_FIX,
  FILE_SIZE_RATCHET,
  FILE_SIZE_RULE_ID,
  GENERATED_SOURCE_FILES,
  LEGACY_E2E_CONFIGS,
  MAX_PROD_FILE_LINES,
  PIPELINE_CONFIGS,
  RATCHET_PATH,
  RULE_FIXES,
  RULES,
  canonicalPathForCheck,
  checkFiles,
  countLines,
  defaultBaseRef,
  findFileSizeViolations,
  findRatchetRegressions,
  findViolations,
  isProductionSourceForSizeGate,
  listEntriesWithoutFile,
  parseBaseRatchetJson,
  parseCliArgs,
  parseRatchetJson,
  resolveEffectiveRoot,
} from './check-repo-rules.ts';

const script = fileURLToPath(new URL('./check-repo-rules.ts', import.meta.url));
const repoRoot = dirname(dirname(script));
// Built from parts so this file does not match itself.
const w = (...parts) => parts.join('');
const rules = (file, text) => findViolations(file, text).map((v) => v.rule);

function makeLines(count: number, eol = '\n', trailingNewline = true): string {
  if (count === 0) return '';
  const body = Array.from({ length: count }, (_, i) => `const line_${i + 1} = ${i + 1};`).join(eol);
  return trailingNewline ? body + eol : body;
}

function makeTempDir(prefix = 'bake-rules-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeRepoFile(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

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
  assert.deepEqual(rules(E2E_CONFIG, 'export default {};\n'), []);
  assert.equal(E2E_CONFIG, 'tests/e2e/e2e.config.ts');
  // tests/e2e/**/e2e*.config.*: any folder, any extension, any separator after "e2e".
  for (const path of [
    'tests/e2e/e2e.foo.config.ts',
    'tests/e2e/e2e.config.mts',
    'tests/e2e/e2e.foo.config.json',
    'tests/e2e/e2e-foo.config.mjs',
    'tests/e2e/parity5/e2e.config.ts',
    'tests/e2e/scenarios/video/e2e.video.config.ts',
  ]) {
    assert.deepEqual(rules(path, 'export default {};\n'), ['single-end-to-end-config'], path);
  }
  // The configs the unified one replaced are gone for good, and so are the ones that became
  // pipelines: recreating one is a violation.
  for (const name of ['scenarios', 'a11y-overlays', 'intl-format', 'parity5', 'android', 'bench', 'flicker']) {
    const path = `tests/e2e/e2e.${name}.config.ts`;
    assert.equal(LEGACY_E2E_CONFIGS.has(path), false, path);
    assert.deepEqual(rules(path, 'export default {};\n'), ['single-end-to-end-config'], path);
  }
  // The legacy configs still on the allowlist (until it is empty), and specs, are not this rule's business.
  for (const path of LEGACY_E2E_CONFIGS) assert.deepEqual(rules(path, 'export default {};\n'), [], path);
  assert.deepEqual(rules('tests/e2e/scenarios/registry-modules/primitives.e2e.ts', 'export default {};\n'), []);
  assert.deepEqual(rules('tests/e2e/platform/keyboard/keyboard.e2e.ts', 'export default {};\n'), []);
});

test('pipeline-config-list: a pipeline config is allowed only when the closed list names it', () => {
  assert.deepEqual(rules('tests/e2e/pipeline.foo.config.ts', 'export default {};\n'), ['pipeline-config-list']);
  // tests/e2e/**/pipeline*.config.*: a listed name in another folder or with another extension is not listed.
  for (const path of [
    'tests/e2e/pipeline.config.ts',
    'tests/e2e/pipeline-foo.config.mjs',
    'tests/e2e/pipeline.parity5-ios.config.mts',
    'tests/e2e/parity5/pipeline.parity5-ios.config.ts',
  ]) {
    assert.deepEqual(rules(path, 'export default {};\n'), ['pipeline-config-list'], path);
  }
  assert.deepEqual(rules('tests/e2e/pipeline.parity5-ios.config.ts', 'export default {};\n'), []);
  assert.ok(PIPELINE_CONFIGS.size > 0);
  for (const [path, purpose] of PIPELINE_CONFIGS) {
    assert.match(path, /^tests\/e2e\/pipeline\.[a-z0-9-]+\.config\.ts$/);
    assert.deepEqual(rules(path, 'export default {};\n'), [], path);
    // One line saying what it measures or which artifact it checks.
    assert.ok(purpose.length > 20 && !purpose.includes('\n'), path);
  }
  // The files a pipeline reads are not configs.
  assert.deepEqual(rules('tests/e2e/parity5/pipeline.ts', 'export {};\n'), []);
  assert.deepEqual(rules('tests/e2e/flicker/snapshot-hydration.e2e.ts', 'export {};\n'), []);
});

test('pipeline-config-list: the fix names the list and where a functional check goes', () => {
  const [violation] = findViolations('tests/e2e/pipeline.foo.config.ts', 'export default {};\n');
  const { fix } = RULES.find((rule) => rule.id === violation.rule);
  for (const part of ['PIPELINE_CONFIGS', 'tests/e2e/pipeline.<name>.config.ts', 'tests/e2e/scenarios/', 'not E2E']) {
    assert.ok(fix.includes(part), part);
  }
});

test('closed lists: an entry that names no file is reported', () => {
  const all = [
    E2E_CONFIG,
    ...LEGACY_E2E_CONFIGS,
    ...PIPELINE_CONFIGS.keys(),
    RATCHET_PATH,
    ...GENERATED_SOURCE_FILES.keys(),
    ...FILE_SIZE_RATCHET.keys(),
  ];
  const missing = (files, ratchet = FILE_SIZE_RATCHET) =>
    listEntriesWithoutFile(files, ratchet).map((v) => `${v.file} [${v.rule}]`);
  assert.deepEqual(missing(all), []);
  assert.deepEqual(missing(all.map((file) => file.replaceAll('/', '\\'))), []);
  const [pipeline] = PIPELINE_CONFIGS.keys();
  assert.deepEqual(missing(all.filter((file) => file !== pipeline)), [`${pipeline} [pipeline-config-list]`]);
  assert.deepEqual(missing(all.filter((file) => file !== E2E_CONFIG)), [`${E2E_CONFIG} [single-end-to-end-config]`]);
  assert.deepEqual(missing(all.filter((file) => file !== RATCHET_PATH)), [`${RATCHET_PATH} [${FILE_SIZE_RULE_ID}]`]);
  for (const legacy of LEGACY_E2E_CONFIGS) {
    assert.deepEqual(missing(all.filter((file) => file !== legacy)), [`${legacy} [single-end-to-end-config]`]);
  }
  assert.ok(GENERATED_SOURCE_FILES.size > 0);
  for (const generated of GENERATED_SOURCE_FILES.keys()) {
    assert.deepEqual(
      missing(all.filter((file) => file !== generated)),
      [`${generated} [${FILE_SIZE_RULE_ID}]`],
      generated,
    );
  }
  assert.ok(FILE_SIZE_RATCHET.size > 0);
  for (const ratcheted of FILE_SIZE_RATCHET.keys()) {
    assert.deepEqual(
      missing(all.filter((file) => file !== ratcheted)),
      [`${ratcheted} [${FILE_SIZE_RULE_ID}]`],
      ratcheted,
    );
  }
  // Also verify explicit ratchet override reports missing entries with [file-size-ratchet].
  const customRatchet = new Map([['packages/custom/src/big.ts', 900]]);
  const baseWithoutRatchet = [
    E2E_CONFIG,
    ...LEGACY_E2E_CONFIGS,
    ...PIPELINE_CONFIGS.keys(),
    RATCHET_PATH,
    ...GENERATED_SOURCE_FILES.keys(),
  ];
  assert.deepEqual(missing(baseWithoutRatchet, customRatchet), [`packages/custom/src/big.ts [${FILE_SIZE_RULE_ID}]`]);
  // Files nobody listed do not make up for a missing one.
  assert.equal(missing(['tests/e2e/pipeline.foo.config.ts']).length, all.length);
});

test('end-to-end-script-names: only the five root scripts are named e2e:*', () => {
  const pkg = (scripts) => JSON.stringify({ name: 'x', scripts, devDependencies: { e2e: '0.26.1' } }, null, 2);
  const five = Object.fromEntries(
    [...E2E_SCRIPTS].map((name) => [
      name,
      `pnpm --filter @bake-native/e2e-tests exec e2e run --target ${name.slice(4)}`,
    ]),
  );
  assert.deepEqual(Object.keys(five), ['e2e:ios', 'e2e:android', 'e2e:web', 'e2e:macos', 'e2e:windows']);
  assert.deepEqual(rules('package.json', pkg(five)), []);
  // A sixth one at the root, and any at all in another package (the five names too).
  assert.deepEqual(rules('package.json', pkg({ ...five, 'e2e:foo': 'e2e run --grep foo' })), [
    'end-to-end-script-names',
  ]);
  assert.deepEqual(rules('tests/e2e/package.json', pkg({ 'e2e:foo': 'e2e run --grep foo' })), [
    'end-to-end-script-names',
  ]);
  assert.deepEqual(rules('tests/e2e/package.json', pkg({ 'e2e:android': 'e2e run --target android' })), [
    'end-to-end-script-names',
  ]);
  assert.deepEqual(rules('examples/app/package.json', pkg({ 'e2e:': 'e2e run' })), ['end-to-end-script-names']);
  // A pipeline keeps a name of its own: no e2e or test script runs one, a root e2e:<platform> neither.
  const pipeline = 'e2e run --config pipeline.parity5-ios.config.ts';
  for (const [file, name] of [
    ['package.json', 'e2e:ios'],
    ['package.json', 'test:parity5'],
    ['tests/e2e/package.json', 'test'],
    ['tests/e2e/package.json', 'e2e'],
  ]) {
    assert.deepEqual(rules(file, pkg({ [name]: pipeline })), ['end-to-end-script-names'], `${file} ${name}`);
  }
  // Scripts named after what they measure, unit tests, the runner as a dependency, other JSON files.
  assert.deepEqual(
    rules(
      'tests/e2e/package.json',
      pkg({
        'parity5:ios': pipeline,
        'pipeline:android-legs': 'e2e run --config pipeline.android-legs.config.ts',
        'test:verify': 'vitest run verify.test.ts',
        e2e: 'e2e run',
      }),
    ),
    [],
  );
  assert.deepEqual(rules('tests/e2e/scripts.json', pkg({ 'e2e:foo': 'e2e run' })), []);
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

test('third-party-compat: forbids third-party compat/radix stand-in directories under packages', () => {
  assert.deepEqual(rules('packages/react/src/compat/cmdk.js', 'export {};\n'), ['third-party-compat']);
  assert.deepEqual(rules('packages/react/src/radix/popper.js', 'export {};\n'), ['third-party-compat']);
  assert.deepEqual(rules('packages/octane/src/compat/vaul.js', 'export {};\n'), ['third-party-compat']);
  // First-party version/OTA compatibility modules are files, not third-party compat directories.
  assert.deepEqual(rules('packages/cli/src/compat.ts', 'export {};\n'), []);
  assert.deepEqual(rules('packages/compiler/src/bundle-compat.ts', 'export {};\n'), []);
  assert.deepEqual(rules('packages/react/src/dom.js', 'export {};\n'), []);
});

test('vendored sources are not checked', () => {
  assert.deepEqual(rules('native/rust/vendor/taffy/run.sh', `${w('p', 'kill')} x`), []);
});

test('RULE_FIXES includes file-size-ratchet with clear remediation text', () => {
  const fix = RULE_FIXES.get(FILE_SIZE_RULE_ID);
  assert.equal(fix, FILE_SIZE_FIX);
  assert.ok(typeof fix === 'string' && fix.length > 80);
  for (const part of [
    `${MAX_PROD_FILE_LINES} lines`,
    '500-600 lines',
    'packages/',
    'native/',
    'tools/',
    'tests/e2e/support/',
    RATCHET_PATH,
    'shrink-only',
    'unit tests',
  ]) {
    assert.ok(fix.includes(part), `expected fix to include "${part}"`);
  }
  for (const r of RULES) {
    assert.equal(RULE_FIXES.get(r.id), r.fix, r.id);
  }
});

test('countLines: empty, single line, LF/CRLF/CR/mixed endings, and no trailing-newline bypass', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\r\n'), 1);
  assert.equal(countLines('a\r'), 1);
  assert.equal(countLines('\n'), 1);
  assert.equal(countLines('\r\n'), 1);
  assert.equal(countLines('\r'), 1);
  assert.equal(countLines('\n\n'), 2);
  assert.equal(countLines('a\nb'), 2);
  assert.equal(countLines('a\nb\n'), 2);

  const makeMixed = (n: number, trailing: string) => {
    const eols = ['\n', '\r\n', '\r'];
    let out = '';
    for (let i = 0; i < n; i++) {
      out += `const x${i} = ${i};`;
      if (i < n - 1) out += eols[i % eols.length];
    }
    return out + trailing;
  };

  for (const target of [MAX_PROD_FILE_LINES, MAX_PROD_FILE_LINES + 1]) {
    for (const eol of ['\n', '\r\n', '\r']) {
      assert.equal(countLines(makeLines(target, eol, true)), target, `${target} with trailing ${JSON.stringify(eol)}`);
      assert.equal(
        countLines(makeLines(target, eol, false)),
        target,
        `${target} without trailing ${JSON.stringify(eol)}`,
      );
    }
    for (const trailing of ['', '\n', '\r\n', '\r']) {
      assert.equal(
        countLines(makeMixed(target, trailing)),
        target,
        `${target} mixed trailing=${JSON.stringify(trailing)}`,
      );
    }
  }
});

test('isProductionSourceForSizeGate: roots, extensions, normalization, and exclusions', () => {
  // Included roots and every included extension.
  const includedExtensions = [
    '.ts',
    '.tsx',
    '.tsrx',
    '.mts',
    '.cts',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.swift',
    '.kt',
    '.rs',
    '.cpp',
    '.cc',
    '.cxx',
    '.c',
    '.h',
    '.hh',
    '.hpp',
    '.hxx',
  ];
  for (const ext of includedExtensions) {
    assert.equal(isProductionSourceForSizeGate(`packages/core/src/mod${ext}`), true, ext);
    assert.equal(isProductionSourceForSizeGate(`native/host/mod${ext}`), true, ext);
    assert.equal(isProductionSourceForSizeGate(`tools/helper${ext}`), true, ext);
    assert.equal(isProductionSourceForSizeGate(`tests/e2e/support/helper${ext}`), true, ext);
  }

  // Hand-written look-alikes trying to abuse .test./.spec. multi-dot names or nested dist/target dirs stay guarded.
  for (const bypassAttempt of [
    'packages/foo/src/foo.test.prod.ts',
    'packages/foo/src/api.spec.parser.ts',
    'packages/foo/src/dist/huge.ts',
    'packages/foo/src/target/huge.ts',
    'native/rust/crates/bake-core/src/target/huge.rs',
  ]) {
    assert.equal(isProductionSourceForSizeGate(bypassAttempt), true, bypassAttempt);
  }

  // Case-insensitive extension matching blocks uppercase bypasses, and ./ or \ normalization works.
  for (const path of [
    'packages/core/src/BIG.TS',
    'native/jsi/BIG.CPP',
    'native/uikit/Sources/BIG.SWIFT',
    'packages/react/src/App.Tsx',
    'native/rust/crates/bake-core/src/Lib.Rs',
    './packages/core/src/mod.ts',
    '././tools/helper.ts',
    'packages\\core\\src\\mod.ts',
    '.\\native\\jsi\\mod.cpp',
    '.\\tests\\e2e\\support\\helper.ts',
  ]) {
    assert.equal(isProductionSourceForSizeGate(path), true, path);
  }

  // tests/e2e/support/ IS guarded (not excluded by /tests/), while tests inside it ARE excluded.
  assert.equal(isProductionSourceForSizeGate('tests/e2e/support/foo.ts'), true);
  assert.equal(isProductionSourceForSizeGate('tests/e2e/support/nested/bar.ts'), true);
  assert.equal(isProductionSourceForSizeGate('tests/e2e/support/foo.test.ts'), false);
  assert.equal(isProductionSourceForSizeGate('tests/e2e/support/foo.spec.ts'), false);
  assert.equal(isProductionSourceForSizeGate('tests/e2e/support/fixtures/sample.ts'), false);

  // Hand-written look-alikes named "generated" are NOT excluded (only closed GENERATED_SOURCE_FILES allowlist is).
  for (const path of [
    'packages/foo/src/generated-big.ts',
    'packages/foo/src/generated/big.ts',
    'tools/generated/emit.ts',
    'native/uikit/Sources/GeneratedHelper.swift',
  ]) {
    assert.equal(isProductionSourceForSizeGate(path), true, path);
  }

  // Every entry in GENERATED_SOURCE_FILES is excluded (including ./ and \ variants).
  assert.ok(GENERATED_SOURCE_FILES.size > 0);
  for (const generated of GENERATED_SOURCE_FILES.keys()) {
    assert.equal(isProductionSourceForSizeGate(generated), false, generated);
    assert.equal(isProductionSourceForSizeGate(`./${generated}`), false, `./${generated}`);
    assert.equal(isProductionSourceForSizeGate(generated.replaceAll('/', '\\')), false, `backslash ${generated}`);
  }

  // Excluded: out-of-scope roots, non-source extensions, vendored trees, build outputs, declarations, tests/fixtures.
  for (const path of [
    // Out-of-scope roots
    'examples/app/src/App.tsx',
    'docs/content/docs/example.tsx',
    'docs/src/helper.ts',
    'tests/e2e/scenarios/router/router.e2e.ts',
    'tests/e2e/platform/ios/keyboard.ts',
    'registry/modules/camera/index.ts',
    'root-script.ts',
    // Non-source extensions in guarded roots
    'packages/core/package.json',
    'packages/core/src/styles.css',
    'tools/file-size-ratchet.json',
    'native/android/build.gradle.kts',
    // Vendored & node_modules
    'vendor/lib/foo.ts',
    'native/rust/vendor/taffy/src/lib.rs',
    'node_modules/pkg/index.js',
    'packages/core/node_modules/pkg/index.js',
    // Build outputs
    'packages/core/dist/index.js',
    'native/rust/target/debug/build.rs',
    'native/uikit/.build/checkouts/foo.swift',
    // Type declarations
    'packages/core/src/index.d.ts',
    'packages/core/src/index.d.mts',
    'packages/core/src/index.d.cts',
    'packages/core/src/index.D.TS',
    // Test filenames
    'packages/core/src/foo.test.ts',
    'packages/core/src/foo.spec.tsx',
    'packages/react/src/popper.oracle.test.ts',
    'native/android/bakenative/src/main/kotlin/com/bakenative/FooTest.kt',
    'native/uikit/Sources/FooTests.swift',
    'native/rust/crates/bake-core/src/layout_tests.rs',
    'native/rust/crates/bake-core/src/layout_test.rs',
    'native/rust/crates/bake-core/src/tests.rs',
    'native/rust/crates/bake-core/src/tests_layout.rs',
    // Test / fixture directories
    'packages/core/test/helper.ts',
    'packages/core/tests/helper.ts',
    'native/uikit/Tests/Helper.swift',
    'native/uikit/uikit-tests/Helper.swift',
    'packages/core/fixtures/sample.ts',
    'packages/core/__tests__/helper.ts',
    'tools/fixtures/big.ts',
  ]) {
    assert.equal(isProductionSourceForSizeGate(path), false, path);
  }
});

test('findFileSizeViolations and findViolations: 800-line cap, ratchet caps, stale entries, and exclusions', () => {
  const newFile = 'packages/foo/src/new-module.ts';
  const ratchetedFile = 'packages/foo/src/legacy.ts';
  const ratchet = new Map([[ratchetedFile, 950]]);

  // New/regular production file: 800 passes, 801 fails at line 801 (LF/CRLF, with/without trailing newline).
  for (const eol of ['\n', '\r\n']) {
    for (const trailing of [true, false]) {
      const ok800 = makeLines(800, eol, trailing);
      assert.deepEqual(findFileSizeViolations(newFile, ok800, { ratchet }), []);
      assert.deepEqual(findViolations(newFile, ok800, RULES, { ratchet }), []);

      const bad801 = makeLines(801, eol, trailing);
      const [v1] = findFileSizeViolations(newFile, bad801, { ratchet });
      assert.equal(v1?.rule, FILE_SIZE_RULE_ID);
      assert.equal(v1?.line, 801);
      assert.equal(v1?.column, 1);
      assert.match(v1?.match ?? '', /801 lines exceeds the 800-line limit/);

      const [v2] = findViolations(newFile, bad801, RULES, { ratchet });
      assert.equal(v2?.rule, FILE_SIZE_RULE_ID);
      assert.equal(v2?.line, 801);
    }
  }

  // Hand-written file with a fake "// Generated by ..." comment is NOT excluded and fails at 801 lines.
  const fakeGenerated = `// Generated by my-hand-written-script - DO NOT EDIT\n${makeLines(800)}`;
  const [fakeGenViolation] = findFileSizeViolations('packages/foo/src/generated/big.ts', fakeGenerated, { ratchet });
  assert.equal(fakeGenViolation?.rule, FILE_SIZE_RULE_ID);
  assert.equal(fakeGenViolation?.line, 801);

  // Ratcheted file at cap passes; at cap + 1 fails at line cap + 1.
  assert.deepEqual(findFileSizeViolations(ratchetedFile, makeLines(950), { ratchet }), []);
  assert.deepEqual(findViolations(ratchetedFile, makeLines(950), RULES, { ratchet }), []);

  const [overCap] = findFileSizeViolations(ratchetedFile, makeLines(951), { ratchet });
  assert.equal(overCap?.rule, FILE_SIZE_RULE_ID);
  assert.equal(overCap?.line, 951);
  assert.match(overCap?.match ?? '', /951 lines exceeds its shrink-only ratchet cap of 950/);

  const [overCapViaFind] = findViolations(ratchetedFile, makeLines(951), RULES, { ratchet });
  assert.equal(overCapViaFind?.rule, FILE_SIZE_RULE_ID);
  assert.equal(overCapViaFind?.line, 951);

  // Ratcheted file shrunk to 801 (or between 801 and cap) passes.
  assert.deepEqual(findFileSizeViolations(ratchetedFile, makeLines(801), { ratchet }), []);
  assert.deepEqual(findFileSizeViolations(ratchetedFile, makeLines(900), { ratchet }), []);

  // Ratcheted file shrunk to <= 800 (800 or 500) while still listed in ratchet FAILS (stale entry).
  for (const shrunkLines of [800, 500]) {
    const [stale] = findFileSizeViolations(ratchetedFile, makeLines(shrunkLines), { ratchet });
    assert.equal(stale?.rule, FILE_SIZE_RULE_ID);
    assert.equal(stale?.line, 1);
    assert.match(stale?.match ?? '', new RegExp(`${shrunkLines} lines is now <= 800; remove this stale entry`));

    const [staleViaFind] = findViolations(ratchetedFile, makeLines(shrunkLines), RULES, { ratchet });
    assert.equal(staleViaFind?.rule, FILE_SIZE_RULE_ID);
    assert.equal(staleViaFind?.line, 1);
  }

  // Excluded files at 1200 lines pass in both findFileSizeViolations and findViolations.
  const [generatedFile] = GENERATED_SOURCE_FILES.keys();
  const big1200 = makeLines(1200);
  for (const excluded of [
    'packages/foo/src/big.test.ts',
    'packages/foo/fixtures/big.ts',
    'native/rust/vendor/taffy/src/big.rs',
    'packages/foo/src/types.d.ts',
    generatedFile,
  ]) {
    assert.deepEqual(findFileSizeViolations(excluded, big1200, { ratchet }), [], excluded);
    assert.deepEqual(findViolations(excluded, big1200, RULES, { ratchet }), [], excluded);
  }
});

test('parseRatchetJson: validates JSON, duplicates, sorting, canonical paths, caps, and eligibility', () => {
  // Valid empty and valid sorted ratchet JSON.
  const emptyParsed = parseRatchetJson('{}\n');
  assert.deepEqual(emptyParsed.violations, []);
  assert.equal(emptyParsed.entries.size, 0);

  const validJson = JSON.stringify(
    {
      'native/jsi/foo.cpp': 900,
      'packages/core/src/bar.ts': 801,
      'tests/e2e/support/helper.ts': 1050,
      'tools/script.ts': 850,
    },
    null,
    2,
  );
  const validParsed = parseRatchetJson(validJson);
  assert.deepEqual(validParsed.violations, []);
  assert.deepEqual(
    [...validParsed.entries.entries()],
    [
      ['native/jsi/foo.cpp', 900],
      ['packages/core/src/bar.ts', 801],
      ['tests/e2e/support/helper.ts', 1050],
      ['tools/script.ts', 850],
    ],
  );

  // Invalid JSON.
  const invalidJson = parseRatchetJson('{ broken json');
  assert.equal(invalidJson.violations.length, 1);
  assert.equal(invalidJson.violations[0].rule, FILE_SIZE_RULE_ID);
  assert.match(invalidJson.violations[0].match, /invalid JSON/);

  // Non-object JSON (array, null, primitive).
  for (const raw of ['[]', 'null', '42', '"hello"', 'true']) {
    const res = parseRatchetJson(raw);
    assert.equal(res.violations.length, 1, raw);
    assert.equal(res.violations[0].rule, FILE_SIZE_RULE_ID);
    assert.match(res.violations[0].match, /must be a JSON object/);
  }

  // Duplicate keys in raw JSON.
  const dupJson = '{\n  "packages/a/src/x.ts": 900,\n  "packages/a/src/x.ts": 850\n}\n';
  const dupRes = parseRatchetJson(dupJson);
  assert.ok(
    dupRes.violations.some((v) => v.rule === FILE_SIZE_RULE_ID && v.line === 3 && /duplicate entry/.test(v.match)),
  );

  // Unsorted keys.
  const unsortedJson = '{\n  "packages/b/src/x.ts": 900,\n  "packages/a/src/x.ts": 900\n}\n';
  const unsortedRes = parseRatchetJson(unsortedJson);
  assert.ok(
    unsortedRes.violations.some((v) => v.rule === FILE_SIZE_RULE_ID && /sorted in ascending ASCII order/.test(v.match)),
  );

  // Non-canonical paths.
  for (const badPath of [
    './packages/a/src/x.ts',
    'packages/a/./src/x.ts',
    'packages/a/src/.',
    'packages\\a\\src\\x.ts',
    'packages/a/../b/src/x.ts',
    '/packages/a/src/x.ts',
    'packages/a//src/x.ts',
    ' packages/a/src/x.ts',
  ]) {
    const res = parseRatchetJson(JSON.stringify({ [badPath]: 900 }));
    assert.ok(
      res.violations.some((v) => v.rule === FILE_SIZE_RULE_ID && /canonical repo-relative path/.test(v.match)),
      badPath,
    );
  }

  // Non-integer or <= 800 caps.
  for (const badCap of [800, 799, 0, -5, 850.5, '900', null, true]) {
    const res = parseRatchetJson(JSON.stringify({ 'packages/a/src/x.ts': badCap }));
    assert.ok(
      res.violations.some((v) => v.rule === FILE_SIZE_RULE_ID && /invalid cap/.test(v.match)),
      JSON.stringify(badCap),
    );
    assert.equal(res.entries.has('packages/a/src/x.ts'), false);
  }

  // Excluded / non-production paths.
  const [generatedFile] = GENERATED_SOURCE_FILES.keys();
  for (const ineligible of [
    'packages/a/src/x.test.ts',
    'native/rust/vendor/taffy/src/lib.rs',
    'packages/a/src/types.d.ts',
    'examples/app/src/App.tsx',
    generatedFile,
  ]) {
    const res = parseRatchetJson(JSON.stringify({ [ineligible]: 900 }));
    assert.ok(
      res.violations.some((v) => v.rule === FILE_SIZE_RULE_ID && /not a guarded production source file/.test(v.match)),
      ineligible,
    );
  }

  // Checking tools/file-size-ratchet.json through findFileSizeViolations delegates to parseRatchetJson.
  assert.ok(
    findFileSizeViolations(RATCHET_PATH, unsortedJson).some((v) => /sorted in ascending ASCII order/.test(v.match)),
  );
});

test('findRatchetRegressions: shrink-only monotonicity and filterPaths', () => {
  const base = new Map([
    ['packages/a/src/a.ts', 1000],
    ['packages/b/src/b.ts', 900],
  ]);

  // Allows unchanged caps, lowered caps, and deleted entries.
  assert.deepEqual(findRatchetRegressions(base, new Map(base)), []);
  assert.deepEqual(
    findRatchetRegressions(
      base,
      new Map([
        ['packages/a/src/a.ts', 850],
        ['packages/b/src/b.ts', 900],
      ]),
    ),
    [],
  );
  assert.deepEqual(findRatchetRegressions(base, new Map([['packages/a/src/a.ts', 1000]])), []);
  assert.deepEqual(findRatchetRegressions(base, new Map()), []);

  // Blocks adding a new entry and blocks raising an existing cap.
  const regressed = new Map([
    ['packages/a/src/a.ts', 1001],
    ['packages/b/src/b.ts', 880],
    ['packages/c/src/c.ts', 850],
  ]);
  const allRegressions = findRatchetRegressions(base, regressed);
  assert.equal(allRegressions.length, 2);
  assert.equal(allRegressions[0].file, RATCHET_PATH);
  assert.equal(allRegressions[0].rule, FILE_SIZE_RULE_ID);
  assert.match(allRegressions[0].match, /raised ratchet cap for "packages\/a\/src\/a\.ts" from 1000 to 1001/);
  assert.equal(allRegressions[1].file, RATCHET_PATH);
  assert.equal(allRegressions[1].rule, FILE_SIZE_RULE_ID);
  assert.match(allRegressions[1].match, /added new entry "packages\/c\/src\/c\.ts" \(850 lines\)/);

  // Filtered to a specific path reports only matching regressions.
  const onlyA = findRatchetRegressions(base, regressed, { filterPaths: new Set(['packages/a/src/a.ts']) });
  assert.equal(onlyA.length, 1);
  assert.match(onlyA[0].match, /raised ratchet cap for "packages\/a\/src\/a\.ts"/);

  const onlyC = findRatchetRegressions(base, regressed, { filterPaths: new Set(['packages/c/src/c.ts']) });
  assert.equal(onlyC.length, 1);
  assert.match(onlyC[0].match, /added new entry "packages\/c\/src\/c\.ts"/);

  const onlyB = findRatchetRegressions(base, regressed, { filterPaths: new Set(['packages/b/src/b.ts']) });
  assert.deepEqual(onlyB, []);
});

test('the CLI reports path:line:col [rule] and the fix, exit 1', () => {
  const dir = makeTempDir();
  writeFileSync(join(dir, 'x.ts'), `ok();\nexecSync('${w('kill', 'all')} -9 Simulator');\n`);
  const r = spawnSync(process.execPath, [script, 'x.ts'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^x\.ts:2:11: \[kill-by-pattern\]/m);
  assert.match(r.stderr, /pids your own run started/);
});

test('file-size-ratchet CLI: blocks an 801-line new production file and prints rule + fix', () => {
  const dir = makeTempDir('bake-size-cli-');
  writeRepoFile(dir, 'packages/foo/src/ok.ts', makeLines(800));
  writeRepoFile(dir, 'packages/foo/src/big.ts', makeLines(801));

  const okRun = spawnSync(process.execPath, [script, 'packages/foo/src/ok.ts'], { cwd: dir, encoding: 'utf8' });
  assert.equal(okRun.status, 0, okRun.stderr);

  const badRun = spawnSync(process.execPath, [script, 'packages/foo/src/big.ts'], { cwd: dir, encoding: 'utf8' });
  assert.equal(badRun.status, 1);
  assert.match(badRun.stderr, /^packages\/foo\/src\/big\.ts:801:1: \[file-size-ratchet\]/m);
  assert.ok(badRun.stderr.includes(`[${FILE_SIZE_RULE_ID}] ${FILE_SIZE_FIX}`), badRun.stderr);
});

test('file-size-ratchet CLI: ./ prefix and subdirectory runs behave consistently with full-repo run', () => {
  const dir = makeTempDir('bake-size-sub-');
  writeRepoFile(dir, 'packages/foo/src/big.ts', makeLines(801));

  // Leading ./ prefix normalizes to the same canonical path and blocks the 801-line file.
  const dotSlashRun = spawnSync(process.execPath, [script, './packages/foo/src/big.ts'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(dotSlashRun.status, 1);
  assert.match(dotSlashRun.stderr, /^packages\/foo\/src\/big\.ts:801:1: \[file-size-ratchet\]/m);

  // Subdirectory canonicalization resolves identically to root-relative paths.
  const subDir = join(dir, 'packages/foo');
  assert.equal(canonicalPathForCheck('./src/big.ts', subDir, dir), 'packages/foo/src/big.ts');
  const subIssues = checkFiles(['./src/big.ts'], subDir, { effectiveRoot: dir, ratchet: new Map() });
  assert.equal(subIssues.length, 1);
  assert.equal(subIssues[0].file, 'packages/foo/src/big.ts');
  assert.equal(subIssues[0].rule, FILE_SIZE_RULE_ID);
  assert.equal(subIssues[0].line, 801);

  // Real repository subdirectory CLI runs (with and without ./) match full-repo ratchet and generated-file rules.
  const [sampleRatcheted] = FILE_SIZE_RATCHET.keys();
  const sampleDir = join(repoRoot, dirname(sampleRatcheted));
  const sampleBase = sampleRatcheted.slice(dirname(sampleRatcheted).length + 1);
  for (const arg of [sampleBase, `./${sampleBase}`]) {
    const r = spawnSync(process.execPath, [script, arg], { cwd: sampleDir, encoding: 'utf8' });
    assert.equal(r.status, 0, `${arg}: ${r.stderr}`);
  }

  const [sampleGenerated] = GENERATED_SOURCE_FILES.keys();
  const genDir = join(repoRoot, dirname(sampleGenerated));
  const genBase = sampleGenerated.slice(dirname(sampleGenerated).length + 1);
  const genRun = spawnSync(process.execPath, [script, `./${genBase}`], { cwd: genDir, encoding: 'utf8' });
  assert.equal(genRun.status, 0, genRun.stderr);
});

test('file-size-ratchet CLI: --base blocks cap increases, new entries, deleted ratcheted files, and stale entries', () => {
  const dir = makeTempDir('bake-size-git-');
  const legacyPath = 'packages/foo/src/legacy.ts';
  const otherPath = 'packages/foo/src/other.ts';
  const baseRatchetObj = {
    [legacyPath]: 900,
    [otherPath]: 850,
  };

  writeRepoFile(dir, legacyPath, makeLines(900));
  writeRepoFile(dir, otherPath, makeLines(850));
  writeRepoFile(dir, RATCHET_PATH, `${JSON.stringify(baseRatchetObj, null, 2)}\n`);

  gitIn(dir, ['init']);
  gitIn(dir, ['config', 'user.email', 'test@example.com']);
  gitIn(dir, ['config', 'user.name', 'Test User']);
  gitIn(dir, ['add', '.']);
  gitIn(dir, ['-c', 'commit.gpgsign=false', 'commit', '-m', 'base']);
  gitIn(dir, ['tag', 'base']);

  // Baseline passes when naming the ratcheted file.
  const baselineRun = spawnSync(process.execPath, [script, '--base', 'base', legacyPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(baselineRun.status, 0, baselineRun.stderr);

  // Raising a ratchet cap is blocked even when passing ONLY the source file (not tools/file-size-ratchet.json).
  writeRepoFile(dir, legacyPath, makeLines(905));
  writeRepoFile(dir, RATCHET_PATH, `${JSON.stringify({ [legacyPath]: 905, [otherPath]: 850 }, null, 2)}\n`);
  for (const baseArgs of [['--base', 'base'], ['--base=base']]) {
    const raiseRun = spawnSync(process.execPath, [script, ...baseArgs, legacyPath], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(raiseRun.status, 1, `expected failure for ${baseArgs.join(' ')}`);
    assert.match(raiseRun.stderr, /^tools\/file-size-ratchet\.json:1:1: \[file-size-ratchet\] raised ratchet cap/m);
  }

  // Adding a brand-new file to the ratchet is blocked even when passing ONLY the new source file.
  const addedPath = 'packages/foo/src/added.ts';
  writeRepoFile(dir, addedPath, makeLines(850));
  writeRepoFile(dir, legacyPath, makeLines(900));
  writeRepoFile(
    dir,
    RATCHET_PATH,
    `${JSON.stringify({ [addedPath]: 850, [legacyPath]: 900, [otherPath]: 850 }, null, 2)}\n`,
  );
  const addRun = spawnSync(process.execPath, [script, '--base', 'base', addedPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(addRun.status, 1);
  assert.match(addRun.stderr, /^tools\/file-size-ratchet\.json:1:1: \[file-size-ratchet\] added new entry/m);

  // Restore base ratchet; shrinking a ratcheted file to <= 800 lines without removing its entry fails (stale entry).
  unlinkSync(join(dir, addedPath));
  writeRepoFile(dir, RATCHET_PATH, `${JSON.stringify(baseRatchetObj, null, 2)}\n`);
  writeRepoFile(dir, legacyPath, makeLines(800));
  const staleRun = spawnSync(process.execPath, [script, '--base', 'base', legacyPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(staleRun.status, 1);
  assert.match(
    staleRun.stderr,
    /^packages\/foo\/src\/legacy\.ts:1:1: \[file-size-ratchet\] 800 lines is now <= 800; remove this stale entry/m,
  );

  // Deleting a ratcheted file on disk while still in the ratchet fails when named directly.
  writeRepoFile(dir, legacyPath, makeLines(900));
  unlinkSync(join(dir, otherPath));
  const deletedRun = spawnSync(process.execPath, [script, '--base', 'base', otherPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(deletedRun.status, 1);
  assert.match(
    deletedRun.stderr,
    /^packages\/foo\/src\/other\.ts:1:1: \[file-size-ratchet\] listed in tools\/file-size-ratchet\.json, but no such file/m,
  );

  // Lowering a cap and shrinking to match (still > 800) passes; shrinking to <= 800 and removing from ratchet passes.
  writeRepoFile(dir, legacyPath, makeLines(850));
  writeRepoFile(dir, RATCHET_PATH, `${JSON.stringify({ [legacyPath]: 850 }, null, 2)}\n`);
  const loweredRun = spawnSync(process.execPath, [script, '--base', 'base', legacyPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(loweredRun.status, 0, loweredRun.stderr);

  writeRepoFile(dir, legacyPath, makeLines(800));
  writeRepoFile(dir, RATCHET_PATH, '{}\n');
  const removedRun = spawnSync(process.execPath, [script, '--base', 'base', legacyPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(removedRun.status, 0, removedRun.stderr);

  // Deleting tools/file-size-ratchet.json fails closed when a baseline exists.
  unlinkSync(join(dir, RATCHET_PATH));
  const deletedRatchetRun = spawnSync(process.execPath, [script, '--base', 'base', RATCHET_PATH], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(deletedRatchetRun.status, 1);
  assert.match(deletedRatchetRun.stderr, /tools\/file-size-ratchet\.json was deleted/);

  // Explicit --base with a nonexistent git ref fails closed instead of silently skipping.
  writeRepoFile(dir, RATCHET_PATH, `${JSON.stringify(baseRatchetObj, null, 2)}\n`);
  writeRepoFile(dir, legacyPath, makeLines(900));
  const badBaseRun = spawnSync(process.execPath, [script, '--base', 'nonexistent-ref', legacyPath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(badBaseRun.status, 1);
  assert.match(badBaseRun.stderr, /shrink-only baseline check failed/);

  // Running from a subdirectory of an external repo discovers its ancestor ratchet baseline.
  const extSubDir = join(dir, 'packages/foo');
  assert.equal(resolveEffectiveRoot(extSubDir, ['./src/legacy.ts']), dir);
  writeRepoFile(dir, legacyPath, makeLines(901));
  const extSubRun = spawnSync(process.execPath, [script, '--base', 'base', './src/legacy.ts'], {
    cwd: extSubDir,
    encoding: 'utf8',
  });
  assert.equal(extSubRun.status, 1);
  assert.match(extSubRun.stderr, /^packages\/foo\/src\/legacy\.ts:901:1: \[file-size-ratchet\]/m);
});

test('file-size-ratchet hardening: parseBaseRatchetJson, CLI flags, NUL-byte guard, and symlinked entrypoint', () => {
  // parseBaseRatchetJson stays lenient so eligibility changes in a PR cannot disable baseline comparison.
  const [generatedFile] = GENERATED_SOURCE_FILES.keys();
  const baseMap = parseBaseRatchetJson(
    JSON.stringify({
      [generatedFile]: 1100,
      'packages/foo/src/legacy.ts': 900,
    }),
  );
  assert.ok(baseMap);
  assert.equal(baseMap.get(generatedFile), 1100);
  assert.equal(baseMap.get('packages/foo/src/legacy.ts'), 900);
  assert.equal(parseBaseRatchetJson('[]'), null);

  // defaultBaseRef respects BAKE_CHECK_BASE > GITHUB_BASE_REF > origin/main.
  assert.equal(defaultBaseRef({ BAKE_CHECK_BASE: 'abc123', GITHUB_BASE_REF: 'release' }), 'abc123');
  assert.equal(defaultBaseRef({ GITHUB_BASE_REF: 'release' }), 'origin/release');
  assert.equal(defaultBaseRef({}), 'origin/main');

  // parseCliArgs rejects unknown flags and flag-like --base refs, and honors --.
  assert.throws(() => parseCliArgs(['--unknown']), /unknown option/);
  assert.throws(() => parseCliArgs(['--base', '--all']), /valid git ref/);
  assert.throws(() => parseCliArgs(['--base=-foo']), /valid git ref/);
  assert.deepEqual(parseCliArgs(['--', '-weird-file.ts'], {}), {
    baseRef: 'origin/main',
    baseRefExplicit: false,
    files: ['-weird-file.ts'],
  });

  // Unknown flag on CLI exits 1 instead of silently succeeding as a missing file.
  const badFlag = spawnSync(process.execPath, [script, '--unknown-flag'], { encoding: 'utf8' });
  assert.equal(badFlag.status, 1);
  assert.match(badFlag.stderr, /unknown option/);

  // Inserting a NUL byte inside a guarded 801-line production file does not bypass the file-size cap.
  const dir = makeTempDir('bake-size-harden-');
  writeRepoFile(dir, 'packages/foo/src/nul-bypass.ts', `// \0\n${makeLines(800)}`);
  const nulRun = spawnSync(process.execPath, [script, 'packages/foo/src/nul-bypass.ts'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(nulRun.status, 1);
  assert.match(nulRun.stderr, /^packages\/foo\/src\/nul-bypass\.ts:801:1: \[file-size-ratchet\]/m);

  // Invoking the script through a symlink still executes the CLI (does not silently exit 0).
  const symlinkScript = join(dir, 'check-repo-rules-link.ts');
  symlinkSync(script, symlinkScript);
  const symlinkRun = spawnSync(process.execPath, [symlinkScript, 'packages/foo/src/nul-bypass.ts'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(symlinkRun.status, 1);
  assert.match(symlinkRun.stderr, /^packages\/foo\/src\/nul-bypass\.ts:801:1: \[file-size-ratchet\]/m);

  // Symlinking a production source file to a >800-line file under fixtures/ does not bypass the cap,
  // even when invoked with a realpath-aliased absolute path (e.g. /private/var/... vs /var/... on macOS).
  writeRepoFile(dir, RATCHET_PATH, '{}\n');
  writeRepoFile(dir, 'packages/foo/fixtures/real.ts', makeLines(801));
  symlinkSync(join(dir, 'packages/foo/fixtures/real.ts'), join(dir, 'packages/foo/src/linked.ts'));
  for (const linkedArg of ['packages/foo/src/linked.ts', join(realpathSync(dir), 'packages/foo/src/linked.ts')]) {
    const symlinkSrcRun = spawnSync(process.execPath, [script, linkedArg], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(symlinkSrcRun.status, 1, linkedArg);
    assert.match(symlinkSrcRun.stderr, /^packages\/foo\/src\/linked\.ts:801:1: \[file-size-ratchet\]/m);
  }

  // NUL byte in tools/file-size-ratchet.json fails closed instead of being skipped as binary.
  const nulRatchetDir = makeTempDir('bake-size-nul-ratchet-');
  writeRepoFile(nulRatchetDir, RATCHET_PATH, '{\0}');
  const nulRatchetRun = spawnSync(process.execPath, [script, RATCHET_PATH], {
    cwd: nulRatchetDir,
    encoding: 'utf8',
  });
  assert.equal(nulRatchetRun.status, 1);
  assert.match(nulRatchetRun.stderr, /^tools\/file-size-ratchet\.json:1:1: \[file-size-ratchet\] invalid JSON/m);

  // Symlinking tools/file-size-ratchet.json to a malformed file fails closed.
  const symRatchetDir = makeTempDir('bake-size-sym-ratchet-');
  writeRepoFile(symRatchetDir, 'bad.json', '{ broken');
  mkdirSync(join(symRatchetDir, 'tools'), { recursive: true });
  symlinkSync(join(symRatchetDir, 'bad.json'), join(symRatchetDir, RATCHET_PATH));
  const symRatchetRun = spawnSync(process.execPath, [script, RATCHET_PATH], {
    cwd: symRatchetDir,
    encoding: 'utf8',
  });
  assert.equal(symRatchetRun.status, 1);
  assert.match(symRatchetRun.stderr, /^tools\/file-size-ratchet\.json:1:1: \[file-size-ratchet\] invalid JSON/m);

  // Invalid BAKE_CHECK_BASE env var fails closed locally against this repository, including via a symlinked repo root.
  const repoAliasDir = makeTempDir('bake-repo-alias-');
  const repoAlias = join(repoAliasDir, 'repo-link');
  symlinkSync(repoRoot, repoAlias);
  for (const cwd of [repoRoot, realpathSync(repoRoot), repoAlias]) {
    const badEnvBase = spawnSync(process.execPath, [script, 'tools/file-size-ratchet.ts'], {
      cwd,
      env: { ...process.env, BAKE_CHECK_BASE: 'nonexistent-ref-for-test' },
      encoding: 'utf8',
    });
    assert.equal(badEnvBase.status, 1, cwd);
    assert.match(badEnvBase.stderr, /shrink-only baseline check failed/);
  }
});

test('no-global-native: rejects the retired global native proxy and $views references', () => {
  const prop = ['nat', 'ive'].join('');
  assert.deepEqual(rules('packages/core/src/foo.js', `const x = globalThis.${prop};\n`), ['no-global-native']);
  assert.deepEqual(rules('packages/core/src/foo.ts', `(globalThis as any).${prop} = {};\n`), ['no-global-native']);
  assert.deepEqual(rules('packages/core/src/foo.js', `globalThis['${prop}'];\n`), ['no-global-native']);
  assert.deepEqual(rules('native/jsi/foo.cpp', `g.${prop} = {};\n`), []);
  assert.deepEqual(rules('native/jsi/foo.cpp', `window.${prop}.Haptics();\n`), ['no-global-native']);
  assert.deepEqual(rules('packages/core/src/foo.js', `Reflect.get(globalThis, '${prop}');\n`), ['no-global-native']);
  assert.deepEqual(rules('packages/core/src/views.js', `const v = ${prop}.$views.Video;\n`), ['no-global-native']);
  // Historical CHANGELOG entries and modern __bn / NativeModuleRegistry APIs are allowed.
  assert.deepEqual(rules('packages/core/CHANGELOG.md', `Removed globalThis.${prop}.\n`), []);
  assert.deepEqual(rules('packages/core/src/foo.js', "NativeModuleRegistry.get('Haptics');\n"), []);
  assert.deepEqual(rules('packages/core/src/foo.js', "globalThis.__bn.invokeModule('Haptics', 'impact', []);\n"), []);
});

test('the repository follows the rules', () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
