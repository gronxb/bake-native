import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { configBuildFields, loadBakeConfig, validateConfig } from '../cli/config.ts';
import { defineConfig } from '../src/config.ts';

test('plain config forwards the same compatibility policy and Vite settings as defineConfig', async () => {
  for (const reactNativeCompat of [true, false]) {
    const root = mkdtempSync(join(tmpdir(), 'bake-compat-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, 'bake.config.mjs');
    const vite = { define: { APP_NAME: '"example"' } };
    const raw = { reactNativeCompat, vite };
    writeFileSync(file, `export default ${JSON.stringify(raw)};`);
    const loaded = await loadBakeConfig(root);
    assert.ok(loaded);
    assert.deepEqual(configBuildFields(loaded).vite, { ...vite, reactNativeCompat });
    assert.deepEqual(loaded.config, validateConfig(defineConfig(raw), file).config);
    assert.deepEqual(validateConfig({ reactNativeCompat }, file).config.vite, { reactNativeCompat });
  }
});

test('plain config rejects a non-boolean compatibility policy at the offending key', () => {
  assert.throws(
    () => validateConfig({ reactNativeCompat: 'yes' }, 'bake.config.ts'),
    /bake\.config\.ts.*reactNativeCompat must be a boolean/,
  );
  // @ts-expect-error Check untyped config files too.
  assert.throws(() => defineConfig({ reactNativeCompat: 'yes' }), /reactNativeCompat must be a boolean/);
});
