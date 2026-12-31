// The toolchain version a CI job installs (`tools/ci-toolchain.ts`).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { toolchainPackage } from './ci-toolchain.ts';

const checkout = { name: '@bake-native/toolchain-linux-x64', version: '0.12.0' };

test('an old branch installs the toolchain of its own version, not the newest one', () => {
  assert.equal(toolchainPackage(checkout, '["0.11.0", "0.12.0", "0.13.0"]'), '@bake-native/toolchain-linux-x64@0.12.0');
  assert.equal(toolchainPackage(checkout, '"0.12.0"'), '@bake-native/toolchain-linux-x64@0.12.0');
});

test('a version that npm does not have yet installs the latest one', () => {
  for (const published of ['["0.10.0", "0.11.0"]', '"0.11.0"', '["0.12.0-beta.1", "10.12.0"]']) {
    assert.equal(toolchainPackage(checkout, published), '@bake-native/toolchain-linux-x64@latest', published);
  }
});

test('an answer that is not a list of versions stops the job', () => {
  assert.throws(() => toolchainPackage(checkout, ''));
});
