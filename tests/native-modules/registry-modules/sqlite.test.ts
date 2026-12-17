import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { hasNative, NativeModuleRegistry, webSpec as registerWebSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';
import type { Sqlite as SqliteInterface } from '../../../registry/modules/sqlite/Sqlite.native.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = join(repo, 'registry/modules/sqlite/Sqlite.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Sqlite.native.ts');

const glueBody = webSpec(spec).replace(/^import .*$/m, '');
new Function('webSpec', glueBody)(registerWebSpec);

describe('Sqlite web module + generated webSpec + hasNative()', () => {
  test('hasNative() is false before registration and true after', async () => {
    expect(hasNative('Sqlite')).toBe(false);
    expect(hasNative('Sqlite.open')).toBe(false);

    await import('../../../registry/modules/sqlite/Sqlite.web.ts');

    expect(hasNative('Sqlite')).toBe(true);
    expect(hasNative('Sqlite.open')).toBe(true);
    expect(hasNative('Sqlite.close')).toBe(true);
    expect(hasNative('Sqlite.execute')).toBe(true);
    expect(hasNative('Sqlite.query')).toBe(true);
    expect(hasNative('Sqlite.executeBatch')).toBe(true);
    expect(hasNative('Sqlite.missing')).toBe(false);
  });

  test('every method fails closed with E_UNAVAILABLE on web when called with valid arguments', async () => {
    await import('../../../registry/modules/sqlite/Sqlite.web.ts');
    const Sqlite = NativeModuleRegistry.getEnforcing<SqliteInterface>('Sqlite');

    await assert.rejects(Sqlite.open('app.db'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(Sqlite.close('h1'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(Sqlite.execute('h1', 'SELECT 1'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(Sqlite.execute('h1', 'INSERT INTO t VALUES (?)', [1, 'a', null, true]), {
      code: 'E_UNAVAILABLE',
    });
    await assert.rejects(Sqlite.query('h1', 'SELECT 1'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(Sqlite.query('h1', 'SELECT ?', ['x']), { code: 'E_UNAVAILABLE' });
    await assert.rejects(Sqlite.executeBatch('h1', ['CREATE TABLE t (id INT)', 'INSERT INTO t VALUES (1)']), {
      code: 'E_UNAVAILABLE',
    });
  });

  test('generated webSpec rejects invalid arguments with E_ARGUMENT before E_UNAVAILABLE runs', async () => {
    await import('../../../registry/modules/sqlite/Sqlite.web.ts');
    const Sqlite = NativeModuleRegistry.getEnforcing<Record<string, (...args: unknown[]) => Promise<unknown>>>('Sqlite');

    await assert.rejects(Sqlite.open(), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.open(123), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.open('a', 'extra'), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.close(42), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.execute('h1'), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.execute('h1', 'SELECT 1', 'not-array'), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.query(1, 'SELECT 1'), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.executeBatch('h1', 'SELECT 1'), { code: 'E_ARGUMENT' });
    await assert.rejects(Sqlite.executeBatch('h1', [123]), { code: 'E_ARGUMENT' });
  });
});
