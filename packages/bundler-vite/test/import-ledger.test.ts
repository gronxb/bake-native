import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { createImportLedger } from '../src/plugins/import-ledger.ts';

/** A ledger of `/app` whose other plugins answer from `disk`: `<importer>|<source>` to an id. */
function setup(disk: Record<string, string>) {
  const ledger = createImportLedger('/app');
  const asked: string[] = [];
  const container = {
    async resolve(source: string, importer: string, options: any) {
      assert.equal(options.skipSelf, true);
      asked.push(`${importer}|${source}`);
      const id = disk[`${importer.split('?')[0]}|${source}`];
      return id === undefined ? null : { id, external: false };
    },
  };
  const resolve = async (source: string, importer?: string, options?: any) =>
    ledger.plugin.resolveId.handler.call(container, source, importer, options);
  const changed = async () =>
    [...(await ledger.changed(async (source, importer) => (await resolve(source, importer))?.id ?? null))].sort();
  return { ledger, asked, resolve, changed };
}

describe('createImportLedger', () => {
  test('names the files with an import that leads to another file, to nothing, or from nothing to a file', async () => {
    const disk: Record<string, string> = {
      '/app/a.ts|./x': '/app/x.ts',
      '/app/b.ts|./y': '/app/y.ts',
      '/app/d.ts|./same': '/app/same.ts',
    };
    const { resolve, changed } = setup(disk);
    assert.deepEqual(await resolve('./x', '/app/a.ts'), { id: '/app/x.ts', external: false });
    await resolve('./y', '/app/b.ts');
    assert.equal(await resolve('./z', '/app/c.ts'), null);
    await resolve('./same', '/app/d.ts');
    assert.deepEqual(await changed(), []);
    disk['/app/a.ts|./x'] = '/app/x.web.ts';
    delete disk['/app/b.ts|./y'];
    disk['/app/c.ts|./z'] = '/app/z.ts';
    assert.deepEqual(await changed(), ['/app/a.ts', '/app/b.ts', '/app/c.ts']);
    assert.deepEqual(await changed(), [], 'the new answers are the ones to compare with next');
  });

  test('takes the parts of one file as one importer', async () => {
    const disk: Record<string, string> = { '/app/a.tsrx|./x': '/app/x.ts', '/app/a.tsrx|./y': '/app/y.ts' };
    const { resolve, changed } = setup(disk);
    await resolve('./x', '/app/a.tsrx');
    await resolve('./y', '/app/a.tsrx?part=1');
    delete disk['/app/a.tsrx|./x'];
    assert.deepEqual(await changed(), ['/app/a.tsrx']);
  });

  test('forgets the imports of one file, or all', async () => {
    const disk: Record<string, string> = { '/app/a.ts|./x': '/app/x.ts', '/app/b.ts|./x': '/app/x.ts' };
    const { ledger, resolve, changed } = setup(disk);
    await resolve('./x', '/app/a.ts');
    await resolve('./x', '/app/b.ts');
    ledger.forget('/app/a.ts');
    delete disk['/app/a.ts|./x'];
    delete disk['/app/b.ts|./x'];
    assert.deepEqual(await changed(), ['/app/b.ts']);
    ledger.forget();
    disk['/app/b.ts|./x'] = '/app/x.ts';
    assert.deepEqual(await changed(), []);
  });

  test('a question that fails counts as another answer', async () => {
    const { ledger, resolve } = setup({ '/app/a.ts|./x': '/app/x.ts' });
    await resolve('./x', '/app/a.ts');
    assert.deepEqual([...(await ledger.changed(() => Promise.reject(new Error('no'))))], ['/app/a.ts']);
  });

  test('leaves packages, files outside the app, entries, scans and its own questions alone', async () => {
    const { asked, resolve, changed } = setup({});
    await resolve('./x', '/app/node_modules/lib/a.ts');
    await resolve('./x', '/application/a.ts');
    await resolve('./x', undefined);
    await resolve('./x', '/app/a.ts', { scan: true });
    await resolve('./x', '/app/a.ts', { custom: { 'bake-import-ledger': true } });
    assert.deepEqual(asked, []);
    assert.deepEqual(await changed(), []);
  });
});
