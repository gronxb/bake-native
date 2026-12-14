import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { compilerRoot, coreRoot, readCompilerJson, readCoreJson } from '../src/package-root.ts';

describe('package-root', () => {
  test('resolves compiler and core roots and reads package JSON metadata', () => {
    assert.equal(existsSync(join(compilerRoot, 'package.json')), true);
    assert.equal(existsSync(join(coreRoot, 'package.json')), true);
    assert.equal(readCompilerJson('package.json').name, '@bake-native/compiler');
    assert.equal(readCoreJson('package.json').name, '@bake-native/core');
    assert.ok(readCoreJson('src/native-support.json').globals);
  });
});
