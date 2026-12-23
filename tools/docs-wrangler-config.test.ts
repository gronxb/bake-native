import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

import { mergeWranglerDeployConfig, parseJsonc } from '../docs/scripts/wrangler-config.ts';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('parseJsonc strips comments and trailing commas while preserving URLs inside strings', () => {
  const parsed = parseJsonc(`
    // leading comment
    {
      /* block comment */
      "name": "bake-native-docs",
      "url": "https://bake-native.com//docs/*keep*/",
      "workers_dev": false,
      "preview_urls": true,
    }
  `);

  assert.deepEqual(parsed, {
    name: 'bake-native-docs',
    url: 'https://bake-native.com//docs/*keep*/',
    workers_dev: false,
    preview_urls: true,
  });
});

test('mergeWranglerDeployConfig forwards workers_dev and preview_urls into Waku generated config', () => {
  const rootConfig = parseJsonc(readFileSync(resolve(rootDir, 'docs/wrangler.jsonc'), 'utf8'));
  const generatedConfig = {
    name: 'bake-native-docs',
    main: 'index.js',
    assets: { binding: 'ASSETS', directory: '../public' },
    no_bundle: true,
  };

  const merged = mergeWranglerDeployConfig(rootConfig, generatedConfig);
  assert.equal(merged.workers_dev, false);
  assert.equal(merged.preview_urls, true);
  assert.equal(merged.main, 'index.js');
  assert.deepEqual(merged.assets, generatedConfig.assets);
  assert.equal(merged.no_bundle, true);
});

test('docs package syncs the Wrangler config after a build, then writes and checks the site notices', () => {
  const docsPkg = JSON.parse(readFileSync(resolve(rootDir, 'docs/package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  assert.equal(
    docsPkg.scripts.postbuild,
    'node scripts/sync-wrangler-config.ts && node ../tools/release/site-notices.ts',
  );
});
