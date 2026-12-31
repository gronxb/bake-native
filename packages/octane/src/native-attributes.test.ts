// `bake build` refuses an attribute the native targets ignore, also in this package's own
// templates. Checked here so that such an attribute fails before every Octane app does.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { markupIssues } from '../../compiler/src/index.ts';
import { bundleNative } from '../test/native-bundle.ts';

const sources = readdirSync(new URL('.', import.meta.url), { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsrx') && !file.endsWith('-web.tsrx'));

test.each(['ios', 'android', 'mac', 'windows'])('every template has only attributes %s supports', async (target) => {
  assert.ok(sources.includes('view.tsrx'));
  const found = await Promise.all(
    sources.map(async (file) => {
      const code = await bundleNative(file, target);
      const { issues } = markupIssues(parseAst(code), target, { code });
      return issues.filter((issue) => issue.id.startsWith('attribute-')).map((issue) => `${file}: ${issue.message}`);
    }),
  );
  assert.deepEqual(found.flat(), []);
});
