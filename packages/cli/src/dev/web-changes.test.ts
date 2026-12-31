import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { filesToCompile, isProjectConfig } from './web-changes.ts';

describe('isProjectConfig', () => {
  test('knows the files of the root that decide how every module is compiled', () => {
    for (const file of ['tsconfig.json', 'package.json', 'bake.config.ts', 'pnpm-lock.yaml', 'bake-modules.json'])
      assert.equal(isProjectConfig(file), true, file);
    for (const file of ['src/package.json', 'src/App.tsx', 'tsconfig.json.ts', undefined])
      assert.equal(isProjectConfig(file), false, String(file));
  });
});

describe('filesToCompile', () => {
  const session = {
    resolveImport: async () => null,
    globImporters: async (file: string, exists: boolean) =>
      file === '/app/pages/new.ts' ? [exists ? '/app/created.ts' : '/app/deleted.ts'] : [],
    stylesheets: () => ['/app/src/styles.css', '/app/node_modules/x/x.css', '/core/ui.css', '/application/a.css'],
  };
  const app = {
    root: '/app',
    imports: { changed: async () => new Set(['/app/importer.ts']) },
    ledger: { files: () => ['/app/finding.ts'] },
  };

  test('takes importers, glob importers, files with a finding and the stylesheets of the app', async () => {
    const files = await filesToCompile(session, app, ['/app/pages/new.ts', '/app/other.ts'], () => true);
    assert.deepEqual([...files].sort(), [
      '/app/created.ts',
      '/app/finding.ts',
      '/app/importer.ts',
      '/app/src/styles.css',
    ]);
  });

  test('tells a pattern whether the file came or went', async () => {
    const files = await filesToCompile(session, app, ['/app/pages/new.ts'], () => false);
    assert.ok(files.has('/app/deleted.ts') && !files.has('/app/created.ts'));
  });
});
