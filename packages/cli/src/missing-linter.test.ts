import assert from 'node:assert/strict';
import { test } from 'vitest';
import { COMPAT, missingToolReason } from './compat.ts';

const version = COMPAT['@bake-native/core'];

test('a platform without a linter is named, with both ways to get on', () => {
  const message = missingToolReason('bake-css-lint', 'linux-arm64');
  assert.match(message, /ships no bake-css-lint for linux-arm64/);
  assert.match(message, /\n1\. Build on a supported platform: darwin-arm64, darwin-x64, linux-x64, win32-x64\./);
  assert.match(message, /Docker on an Apple silicon Mac, add --platform linux\/amd64/);
  assert.ok(message.includes(`git clone --depth 1 --branch v${version} https://github.com/gronxb/bake-native.git`));
  assert.match(
    message,
    /cargo build --release --locked --manifest-path native\/rust\/Cargo\.toml -p bake-css-lint\n +export BAKE_CSS_LINT="\$PWD\/native\/rust\/target\/release\/bake-css-lint"/,
  );
});

test('Windows on ARM gets the PowerShell form and no Docker hint', () => {
  const message = missingToolReason('bake-css-lint', 'win32-arm64');
  assert.match(message, /for win32-arm64/);
  assert.ok(message.includes('$env:BAKE_CSS_LINT = "$PWD\\native\\rust\\target\\release\\bake-css-lint.exe"'));
  assert.doesNotMatch(message, /Docker|export /);
});

test('another tool keeps its own way out', () => {
  assert.match(missingToolReason('bake-frame', 'linux-arm64'), /no toolchain package for linux-arm64 .*set BAKE_FRAME/);
});
