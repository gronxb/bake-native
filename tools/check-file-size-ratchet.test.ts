import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  FILE_SIZE_RULE_ID,
  RULES,
  GENERATED_SOURCE_FILES,
  MAX_PROD_FILE_LINES,
  RATCHET_PATH,
  countLines,
  findFileSizeViolations,
  findRatchetRegressions,
  findViolations,
  isProductionSourceForSizeGate,
  parseRatchetJson,
} from './check-repo-rules.ts';
function makeLines(count: number, eol = '\n', trailingNewline = true): string {
  if (count === 0) return '';
  const body = Array.from({ length: count }, (_, i) => `const line_${i + 1} = ${i + 1};`).join(eol);
  return trailingNewline ? body + eol : body;
}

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
    'packages/cli/vendor/jsi/jsi/jsi.h',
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
