import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { afterEach, describe, test, vi } from 'vitest';
import { intlSdk } from '../src/formatjs/assets.ts';
import { webPackages } from '../src/formatjs/web-assets.ts';
import { webIntl } from '../src/formatjs/web.ts';

let tempDir: string | undefined;

afterEach(() => {
  vi.unstubAllGlobals();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe('formatjs/web, web-assets, and assets', () => {
  test('webIntl transforms Intl references, ignores guarded/shadowed uses, and resolves virtual modules', async () => {
    const plugin = webIntl(['en', 'ko'], parseAst);
    assert.equal(
      plugin.transform('typeof Intl.Segmenter; function f(Intl) { return Intl.PluralRules; }', 'src/app.ts'),
      undefined,
    );
    const transformed = plugin.transform("new Intl.PluralRules('ko');", 'src/app.ts');
    assert.ok(transformed);
    assert.match(transformed.code, /virtual:bake-intl\/check\/PluralRules/);

    const checkId = plugin.resolveId('virtual:bake-intl/check/PluralRules');
    assert.equal(checkId, '\0virtual:bake-intl/check/PluralRules');
    assert.match(plugin.load(checkId as string)!, /virtual:bake-intl\/install\/PluralRules/);

    const installId = plugin.resolveId('virtual:bake-intl/install/PluralRules');
    assert.equal(installId, '\0virtual:bake-intl/install/PluralRules');
    const installCode = plugin.load(installId as string)!;
    assert.match(installCode, /locale-data\/ko\.js/);
    assert.match(installCode, /locale-data\/en\.js/);
  });

  test('webPackages downloads, verifies hashes, caches, and repairs corrupt files', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'bake-compiler-web-intl-'));
    const pkgName = '@formatjs/intl-listformat';
    const depName = '@formatjs/fast-memoize';
    const files = new Map<string, string>();
    const makeEntry = (name: string, entries: Record<string, string>) => {
      const hashes: Record<string, string> = {};
      for (const [file, content] of Object.entries({ 'LICENSE.md': 'MIT', ...entries })) {
        hashes[file] = createHash('sha256').update(content).digest('base64');
        files.set(`https://unpkg.com/${name}@1.0.0/${file}`, content);
      }
      return { version: '1.0.0', files: hashes };
    };
    const catalog = {
      [pkgName]: makeEntry(pkgName, {
        'package.json': JSON.stringify({ dependencies: { [depName]: '1.0.0' } }),
        'locale-data/en.js': 'en-data',
      }),
      [depName]: makeEntry(depName, { 'package.json': '{}', 'index.js': 'memoize' }),
    };

    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      const body = files.get(url);
      return body !== undefined ? new Response(body) : new Response('not found', { status: 404 });
    });

    const store = webPackages(tempDir, catalog);
    assert.equal(store.has(pkgName, 'locale-data/en.js'), true);
    assert.equal(store.has(pkgName, 'locale-data/fr.js'), false);

    const outPath = await store.prepare(pkgName, 'locale-data/en.js');
    assert.equal(readFileSync(outPath, 'utf8'), 'en-data');
    const countAfterFirst = fetched.length;

    // Cache hit avoids network requests.
    assert.equal(await webPackages(tempDir, catalog).prepare(pkgName, 'locale-data/en.js'), outPath);
    assert.equal(fetched.length, countAfterFirst);

    // Corrupt file on disk triggers re-download and repair.
    writeFileSync(outPath, 'corrupted');
    await webPackages(tempDir, catalog).prepare(pkgName, 'locale-data/en.js');
    assert.equal(readFileSync(outPath, 'utf8'), 'en-data');
    assert.equal(fetched.length, countAfterFirst + 1);

    await assert.rejects(store.prepare(pkgName, 'locale-data/missing.js'), /Unknown FormatJS file/);
  });

  test('intlSdk rejects incompatible plan versions before touching network', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'bake-compiler-intl-sdk-'));
    await assert.rejects(
      intlSdk(tempDir, 'android', { version: '0.0.0-bad', locales: ['en'], apis: ['PluralRules'] }),
      /Incompatible FormatJS requirements/,
    );
  });
});
