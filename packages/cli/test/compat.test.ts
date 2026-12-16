// The version table (compat.json) and bake build's fail-closed check against it (src/compat.ts).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { COMPAT, compatIssues, nativeTool } from '../dist/internal.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ok = {
  packageVersion: COMPAT['@bake-native/core'],
  hermesc: { path: 'hermesc', bytecode: COMPAT.hermes.bytecode, package: null },
  hostProtocol: COMPAT.hostProtocol,
  octane: COMPAT.octane,
};
const tool = {
  tool: 'bake-frame',
  version: COMPAT['@bake-native/core'],
  schemaDigest: COMPAT.schemaDigest,
  batchDigest: COMPAT.batchDigest,
};

test('every host toolchain package has hermesc and bake-css-lint', () => {
  for (const [key, entry] of Object.entries(COMPAT.toolchain)) {
    assert.equal(entry.package, `@bake-native/toolchain-${key}`);
    assert.ok(entry.tools.includes('hermesc'), key);
    assert.ok(entry.tools.includes('bake-css-lint'), key);
  }
});

test('the table is the package version', () => {
  assert.equal(COMPAT['@bake-native/core'], pkg.version);
  assert.deepEqual(compatIssues(COMPAT, ok), []);
});

test('each mismatch is named with its cause', () => {
  const cases = [
    [{ packageVersion: '9.9.9' }, /install is mixed/],
    [{ hermesc: { path: 'h', bytecode: 96 } }, /emits Hermes bytecode v96; runtime .* runs only v100/],
    [{ hermesc: { path: 'h', bytecode: null } }, /does not report an HBC bytecode version/],
    [
      {
        hermesc: {
          path: 'h',
          bytecode: 100,
          package: { name: '@bake-native/toolchain-win32-x64', version: '0.0.0-old' },
        },
      },
      /released together/,
    ],
    [{ hostProtocol: COMPAT.hostProtocol + 1 }, /understands up to/],
    [{ octane: '0.1.0' }, /builds for octane/],
    [
      { tools: [{ name: 'bake-css-lint', path: 'l', version: null }] },
      /bake-css-lint l does not report what it was built for/,
    ],
    [
      { tools: [{ name: 'bake-frame', path: 'b', version: { ...tool, version: '0.0.0-old' } }] },
      /built for @bake-native\/core 0\.0\.0-old[\s\S]*BAKE_FRAME/,
    ],
    [{ tools: [{ name: 'bake-frame', path: 'b', version: { ...tool, schemaDigest: '0x0' } }] }, /host schema 0x0/],
    [
      { tools: [{ name: 'bake-frame', path: 'b', version: { ...tool, batchDigest: '0x0' } }] },
      /renderer batch schema 0x0/,
    ],
  ];
  for (const [facts, message] of cases) {
    const issues = compatIssues(COMPAT, { ...ok, ...facts });
    assert.equal(issues.length, 1, JSON.stringify(facts));
    assert.match(issues[0], message);
  }
  assert.match(compatIssues(COMPAT, { ...ok, hostProtocol: 3 })[0], /rebuild the bundle with `bake build`/);
});

test("bake build fails closed on an hermesc that is not this table's", () => {
  // node is not a Hermes compiler: `node -version` reports no HBC bytecode version.
  const root = fileURLToPath(new URL('../../../examples/app', import.meta.url));
  const r = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../dist/bake.js', import.meta.url)),
      'build',
      '-t',
      'windows',
      '--root',
      root,
      '--out',
      '.bake/compat-test',
      '--json',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, BAKE_HERMESC: process.execPath },
    },
  );
  assert.equal(r.status, 1, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.ok, false);
  assert.match(
    report.targets.windows.diagnostics.join('\n'),
    /version table[\s\S]*does not report an HBC bytecode version/,
  );
});

// A build without cargo on PATH: an installed toolchain's tools (here the CSS linter built once, as
// the toolchain package carries it) are all it needs. Without a linter it fails closed: the CSS
// check is never skipped.
const buildWithoutCargo = (cssLint: string) => {
  const root = fileURLToPath(new URL('../../../examples/app', import.meta.url));
  const r = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../dist/bake.js', import.meta.url)),
      'build',
      '-t',
      'mac',
      '--root',
      root,
      '--out',
      '.bake/compat-test',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: process.platform === 'win32' ? (process.env.SystemRoot ?? '') : '/usr/bin:/bin',
        BAKE_CSS_LINT: cssLint,
      },
    },
  );
  return { r, root };
};

test('Signal Engine bake build succeeds without cargo on PATH and emits a binary frame.baked', (t) => {
  const { r, root } = buildWithoutCargo(nativeTool('bake-css-lint'));
  if (/hermesc/.test(r.stderr)) return t.skip('no hermesc on this machine');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(root, '.bake/compat-test/mac/frame.baked')), 'frame.baked emitted');
}, 600_000); // the first run builds the linter with cargo

test('without a CSS linter (no cargo, no BAKE_CSS_LINT) bake build fails closed instead of skipping the check', (t) => {
  const { r } = buildWithoutCargo('');
  if (/hermesc/.test(r.stderr)) return t.skip('no hermesc on this machine');
  assert.notEqual(r.status, 0, 'the build must not skip the CSS check');
  assert.match(r.stdout + r.stderr, /bake-css-lint: cargo is not on PATH/);
}, 300_000);
