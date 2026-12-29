import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { describe, test } from 'vitest';
import {
  matchTsconfigPath,
  parseTsconfigPathRules,
  stripJsonc,
  tsconfigPathsPlugin,
} from '../src/plugins/tsconfig-paths.ts';

const root = resolve('/repo/app').split(sep).join('/');

describe('stripJsonc', () => {
  test('removes comments and trailing commas while preserving comment-like strings', () => {
    const raw = `{
      // line comment
      "url": "https://example.com/*keep*/", /* block comment */
      "arr": [1, 2,],
    }`;
    const parsed = JSON.parse(stripJsonc(raw));
    assert.deepEqual(parsed, { url: 'https://example.com/*keep*/', arr: [1, 2] });
  });
});

describe('parseTsconfigPathRules and matchTsconfigPath', () => {
  test('resolves exact and wildcard path mappings with baseUrl', () => {
    const rules = parseTsconfigPathRules(
      `{
        "compilerOptions": {
          "baseUrl": ".",
          "paths": {
            "@/*": ["src/*", "fallback/*"],
            "@config": ["src/config.ts"]
          }
        }
      }`,
      root,
    );
    assert.deepEqual(matchTsconfigPath('@/ui/Button', rules), [
      `${root}/src/ui/Button`,
      `${root}/fallback/ui/Button`,
    ]);
    assert.deepEqual(matchTsconfigPath('@config', rules), [`${root}/src/config.ts`]);
    assert.deepEqual(matchTsconfigPath('react', rules), []);
  });

  test('returns empty rules for malformed JSON', () => {
    assert.deepEqual(parseTsconfigPathRules('{ invalid', root), []);
  });
});

describe('tsconfigPathsPlugin', () => {
  test('falls back across multiple targets and ignores relative, virtual, or importerless ids', async () => {
    const plugin = tsconfigPathsPlugin(root, {
      exists: () => true,
      readFile: () => '{"compilerOptions":{"paths":{"@/*":["./src/*","./fallback/*"]}}}',
    });
    const attempts: string[] = [];
    const resolved = await plugin.resolveId.call(
      {
        resolve: async (candidate: string, _importer: string, opts: any) => {
          assert.equal(opts.skipSelf, true);
          attempts.push(candidate);
          return candidate.includes('fallback') ? { id: `${candidate}.ts` } : null;
        },
      },
      '@/foo',
      `${root}/src/App.tsx`,
      {},
    );
    assert.deepEqual(resolved, { id: `${root}/fallback/foo.ts` });
    assert.deepEqual(attempts, [`${root}/src/foo`, `${root}/fallback/foo`]);
    assert.equal(await plugin.resolveId.call({}, './local', `${root}/src/App.tsx`, {}), null);
    assert.equal(await plugin.resolveId.call({}, '\0virtual', `${root}/src/App.tsx`, {}), null);
    assert.equal(await plugin.resolveId.call({}, '@/foo', undefined, {}), null);
  });

  test('returns empty rules cleanly when tsconfig.json is missing or unreadable', async () => {
    const missing = tsconfigPathsPlugin(root, { exists: () => false });
    assert.equal(await missing.resolveId.call({}, '@/foo', `${root}/src/App.tsx`, {}), null);

    const unreadable = tsconfigPathsPlugin(root, {
      exists: () => true,
      readFile: () => {
        throw new Error('EACCES');
      },
    });
    assert.equal(await unreadable.resolveId.call({}, '@/foo', `${root}/src/App.tsx`, {}), null);
  });

  test('reads the paths again on reload', async () => {
    let folder = 'src';
    const plugin = tsconfigPathsPlugin(root, {
      exists: () => true,
      readFile: () => JSON.stringify({ compilerOptions: { paths: { '@/*': [`./${folder}/*`] } } }),
    });
    const lookup = () =>
      plugin.resolveId.call({ resolve: async (id: string) => ({ id }) }, '@/foo', `${root}/src/App.tsx`, {});
    folder = 'lib';
    assert.match((await lookup()).id, /\/src\/foo$/);
    plugin.reload();
    assert.match((await lookup()).id, /\/lib\/foo$/);
  });
});
