import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { hasNative, NativeModuleRegistry, webSpec as registerWebSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';
import type { FileSystem as FileSystemInterface } from '../../../registry/modules/file-system/FileSystem.native.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = join(repo, 'registry/modules/file-system/FileSystem.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'FileSystem.native.ts');

const glueBody = webSpec(spec).replace(/^import .*$/m, '');
new Function('webSpec', glueBody)(registerWebSpec);

describe('FileSystem web module + generated webSpec + hasNative()', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('hasNative() is false before registration and true after', async () => {
    expect(hasNative('FileSystem')).toBe(false);
    expect(hasNative('FileSystem.documentDirectory')).toBe(false);
    expect(hasNative('FileSystem.readAsString')).toBe(false);

    await import('../../../registry/modules/file-system/FileSystem.web.ts');

    expect(hasNative('FileSystem')).toBe(true);
    expect(hasNative('FileSystem.documentDirectory')).toBe(true);
    expect(hasNative('FileSystem.cacheDirectory')).toBe(true);
    expect(hasNative('FileSystem.tempDirectory')).toBe(true);
    expect(hasNative('FileSystem.readAsString')).toBe(true);
    expect(hasNative('FileSystem.downloadFile')).toBe(true);
    expect(hasNative('FileSystem.nonexistent')).toBe(false);
  });

  test('an address means what it means on every host', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');
    type Case = { os: string; address: string; insert?: [number, number]; path: string; error?: string };
    const table = readFileSync(join(repo, 'tests/conformance/file-address/cases.json'), 'utf8');
    const { read, write } = JSON.parse(table) as { read: Case[]; write: Case[] };
    const mine = (cases: Case[]) => cases.filter((one) => one.os === 'posix');
    const uri = async (given: string) => (await FS.getInfo(given)).uri;
    for (const { address: text, insert: [at, unit] = [0, 0], path, error } of mine(read)) {
      const address = unit ? text.slice(0, at) + String.fromCharCode(unit) + text.slice(at) : text;
      if (error) await expect(uri(address), address).rejects.toMatchObject({ code: 'E_ARGUMENT', message: expect.stringContaining(error) });
      else expect(await uri(address), address).toBe(await uri(path));
    }
    // The files of the page have no folder of their own and no empty name, and a plain path may have dots.
    for (const { address, path } of mine(write).filter((one) => one.address && !/\/$|\/\//.test(one.path)))
      expect(await uri(path), path).toBe(address);
  });

  test('a name with signs of a URL stays one file', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');
    const name = 'a#b?c%d é 한.txt';
    const folder = `${FS.documentDirectory}signs/`;
    const uri = folder + encodeURIComponent(name);
    await FS.writeAsString(uri, 'text');
    expect(await FS.readAsString(`/documents/signs/${name}`)).toBe('text');
    expect(await FS.readAsString(`${folder}a%23b%3Fc%25d é 한.txt`)).toBe('text');
    expect(await FS.readDirectory(folder)).toEqual([name]);
    await FS.makeDirectory(`${folder}b%20c`);
    expect(await FS.readDirectory(folder)).toEqual([name, 'b c']);
  });

  test('copy and move check both places before anything changes', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');
    const at = (name: string) => `${FS.documentDirectory}nest/${name}`;
    await FS.writeAsString(at('a/b/x'), 'data');
    for (const call of ['copy', 'move'] as const) {
      for (const [from, to] of [
        // Into the folder that it is in, and the other way round.
        ['a/b/', '%61/'],
        ['a/b', 'a'],
        ['a/b/x', 'a'],
        ['a/b/x', '%61/%62/'],
        ['a', '%61/b/c'],
        ['a/', 'a/c'],
        // An address that is refused counts before a file that is missing.
        ['missing', 'a?b'],
        ['missing#', 'a'],
      ] as const)
        await assert.rejects(FS[call](at(from), at(to)), { code: 'E_ARGUMENT' }, `${call} ${from} to ${to}`);
      await assert.rejects(FS[call](at('missing'), at('a')), { code: 'E_NOT_FOUND' });
      // One place with two spellings.
      for (const [from, to] of [['a', '%61/'], ['a/b/x', '%61/%62/%78']] as const) await FS[call](at(from), at(to));
      expect(await FS.readAsString(at('a/b/x')), call).toBe('data');
      expect(await FS.readDirectory(at('')), call).toEqual(['a']);
    }
    await FS.delete(at(''));
  });

  test('no call takes away a folder of the app', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');
    const start = [FS.documentDirectory, FS.cacheDirectory, FS.tempDirectory];
    const file = `${FS.documentDirectory}own/file.txt`;
    await FS.writeAsString(file, 'file');
    for (const folder of start) await FS.writeAsString(`${folder}kept.txt`, 'kept');

    // All of this is in the memory of the page, so the root is given to the calls too.
    for (const taken of [...start, 'file:///', `${FS.cacheDirectory}../documents`])
      for (const call of [
        () => FS.delete(taken),
        () => FS.move(taken, `${FS.documentDirectory}own/moved`),
        () => FS.move(file, taken),
        () => FS.copy(file, taken),
        () => FS.writeAsString(taken, 'x'),
        () => FS.downloadFile('http://127.0.0.1:9/x', taken),
      ])
        await assert.rejects(call, { code: 'E_ARGUMENT' }, `${call} of ${taken}`);

    for (const folder of start) {
      expect(await FS.readAsString(`${folder}kept.txt`)).toBe('kept');
      await FS.delete(`${folder}kept.txt`);
    }
    await FS.copy(FS.tempDirectory, `${FS.documentDirectory}own/copy`);
    await FS.delete(`${FS.documentDirectory}own`);
  });

  test('supports UTF-8, base64, getInfo, toTempFile, copy, move, delete, and directory operations', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');

    expect(FS.documentDirectory).toBe('file:///documents/');
    expect(FS.cacheDirectory).toBe('file:///cache/');
    expect(FS.tempDirectory).toBe('file:///tmp/');

    const file = `${FS.documentDirectory}sub/hello.txt`;
    expect((await FS.getInfo(file)).exists).toBe(false);

    await FS.writeAsString(file, 'hello 🐙');
    expect(await FS.readAsString(file)).toBe('hello 🐙');
    expect(await FS.readAsString(file, { encoding: 'base64' })).toBe(
      Buffer.from('hello 🐙', 'utf8').toString('base64'),
    );

    const info = await FS.getInfo(file);
    expect(info.exists).toBe(true);
    expect(info.isDirectory).toBe(false);
    expect(info.size).toBe(Buffer.byteLength('hello 🐙', 'utf8'));
    expect(info.mimeType).toBe('text/plain');

    // Relative .. normalization resolves cleanly
    expect(await FS.readAsString(`${FS.documentDirectory}sub/inner/../hello.txt`)).toBe('hello 🐙');

    // Base64 write + strict invalid base64 rejection
    const bin = `${FS.documentDirectory}bin.dat`;
    await FS.writeAsString(bin, 'aGVs\nbG8=', { encoding: 'base64' });
    expect(await FS.readAsString(bin)).toBe('hello');
    await assert.rejects(FS.writeAsString(bin, 'not!base64!', { encoding: 'base64' }), { code: 'E_ARGUMENT' });

    // Local toTempFile
    const tempInfo = await FS.toTempFile(file);
    expect(tempInfo.exists).toBe(true);
    expect(tempInfo.uri.startsWith(FS.tempDirectory)).toBe(true);
    expect(await FS.readAsString(tempInfo.uri)).toBe('hello 🐙');

    // Self-copy / self-move preserve file
    await FS.copy(file, file);
    await FS.move(file, file);
    expect(await FS.readAsString(file)).toBe('hello 🐙');

    // Directory operations
    const deep = `${FS.cacheDirectory}dir1/dir2`;
    await assert.rejects(FS.makeDirectory(deep), { code: 'E_FAILED' });
    await FS.makeDirectory(deep, { intermediates: true });
    await FS.makeDirectory(deep);
    await FS.writeAsString(`${deep}/b.txt`, 'b');
    await FS.writeAsString(`${deep}/a.txt`, 'a');
    expect(await FS.readDirectory(deep)).toEqual(['a.txt', 'b.txt']);

    // Directory copy/move & self-descendant guard
    const dir1 = `${FS.cacheDirectory}dir1`;
    await assert.rejects(FS.copy(dir1, `${dir1}/inside`), { code: 'E_ARGUMENT' });
    await assert.rejects(FS.move(dir1, `${dir1}/inside`), { code: 'E_ARGUMENT' });
    const dirCopy = `${FS.cacheDirectory}dir1-copy`;
    await FS.copy(dir1, dirCopy);
    expect(await FS.readAsString(`${dirCopy}/dir2/a.txt`)).toBe('a');

    // Delete & idempotent delete
    await FS.delete(dirCopy);
    await assert.rejects(FS.delete(dirCopy), { code: 'E_NOT_FOUND' });
    await FS.delete(dirCopy, { idempotent: true });

    // Cannot read/write a directory as a file, or makeDirectory over a file, or toTempFile a dir
    await assert.rejects(FS.readAsString(deep), { code: 'E_FAILED' });
    await assert.rejects(FS.writeAsString(deep, 'x'), { code: 'E_FAILED' });
    await assert.rejects(FS.writeAsString(`${bin}/child.txt`, 'x'), { code: 'E_FAILED' });
    await assert.rejects(FS.makeDirectory(bin), { code: 'E_FAILED' });
    await assert.rejects(FS.readDirectory(bin), { code: 'E_ARGUMENT' });
    await assert.rejects(FS.toTempFile(deep), { code: 'E_ARGUMENT' });
  });

  test('downloadFile and remote toTempFile use fetch and surface E_ARGUMENT / E_FAILED', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS = NativeModuleRegistry.getEnforcing<FileSystemInterface>('FileSystem');

    let seenHeaders: HeadersInit | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders = init?.headers;
      const url = String(input);
      if (url.includes('500')) {
        return new Response('err', { status: 500 });
      }
      if (url.includes('network')) {
        throw new Error('offline');
      }
      return new Response('remote-body', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'x-from': 'mock' },
      });
    }) as typeof fetch;

    const dest = `${FS.documentDirectory}dl.txt`;
    const res = await FS.downloadFile('https://example.com/data.txt', dest, {
      headers: { Authorization: 'Bearer tok' },
    });
    expect(res.status).toBe(200);
    expect(res.uri).toBe(dest);
    expect(res.headers['x-from']).toBe('mock');
    expect(seenHeaders).toEqual({ Authorization: 'Bearer tok' });
    expect(await FS.readAsString(dest)).toBe('remote-body');

    const handoff = await FS.toTempFile('https://example.com/pic.txt');
    expect(handoff.exists).toBe(true);
    expect(handoff.mimeType).toBe('text/plain');
    expect(await FS.readAsString(handoff.uri)).toBe('remote-body');

    await assert.rejects(FS.downloadFile('https://example.com/500', dest), { code: 'E_FAILED' });
    await assert.rejects(FS.downloadFile('https://example.com/network', dest), { code: 'E_FAILED' });
    await assert.rejects(FS.toTempFile('https://example.com/500'), { code: 'E_FAILED' });
  });

  test('rejects invalid URIs, URLs, and spec argument types with E_ARGUMENT', async () => {
    await import('../../../registry/modules/file-system/FileSystem.web.ts');
    const FS =
      NativeModuleRegistry.getEnforcing<Record<string, (...args: unknown[]) => Promise<unknown>>>('FileSystem');

    for (const badUri of ['', 'file://', 'ftp://example.com/x', 'data:text/plain,hi', 'a\0b']) {
      await assert.rejects(FS.getInfo(badUri), { code: 'E_ARGUMENT' });
    }
    for (const badUrl of ['', 'ftp://example.com/a', 'http://', 'https://', 'file:///documents/a']) {
      await assert.rejects(FS.downloadFile(badUrl, 'file:///documents/x.txt'), { code: 'E_ARGUMENT' });
    }

    // Spec-enforced argument checks
    await assert.rejects(FS.readAsString(123), { code: 'E_ARGUMENT' });
    await assert.rejects(FS.writeAsString('file:///documents/a.txt', 'x', { encoding: 'hex' }), {
      code: 'E_ARGUMENT',
    });
    await assert.rejects(FS.delete('file:///documents/a.txt', { idempotent: 'yes' }), { code: 'E_ARGUMENT' });
  });
});
