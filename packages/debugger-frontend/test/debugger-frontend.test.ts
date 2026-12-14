import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, onTestFinished, test } from 'vitest';
import {
  buildDevToolsHttpUrl,
  CACHE_MARKER,
  createDebuggerFrontendHandler,
  ensureFrontendDir,
  extractTarGzEntries,
  hasMatchingMarker,
  hydrateFrontend,
  mimeTypeForPath,
  resolveFrontendAsset,
  resolveFrontendDir,
  sanitizeArchiveEntryPath,
  verifySha512Integrity,
} from '../src/index.js';

/** Build a valid POSIX ustar tar buffer (with PAX path header for names > 100 bytes). */
function buildTar(entries: { path: string; content?: string | Buffer; typeFlag?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  const writeHeader = (name: string, size: number, typeFlag: string) => {
    const header = Buffer.alloc(512, 0);
    header.write(name.slice(0, 100), 0, 'utf8');
    header.write('0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(size.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
    header.write('00000000000\0', 136, 'ascii');
    header.fill(0x20, 148, 156);
    header.write(typeFlag, 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
    return header;
  };
  const pushData = (data: Buffer) => {
    blocks.push(data);
    const rem = data.length % 512;
    if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
  };

  for (const e of entries) {
    const data = Buffer.isBuffer(e.content) ? e.content : Buffer.from(e.content ?? '', 'utf8');
    if (e.path.length > 99) {
      const body = `path=${e.path}\n`;
      const record = `${Buffer.byteLength(body) + String(Buffer.byteLength(body)).length + 1} ${body}`;
      const paxBuf = Buffer.from(record, 'utf8');
      blocks.push(writeHeader('PaxHeader', paxBuf.length, 'x'));
      pushData(paxBuf);
    }
    blocks.push(writeHeader(e.path, data.length, e.typeFlag ?? '0'));
    if (data.length > 0) pushData(data);
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

function sha512Sri(buf: Buffer): string {
  return `sha512-${createHash('sha512').update(buf).digest('base64')}`;
}

describe('@bake-native/debugger-frontend tar & path containment', () => {
  test('extractTarGzEntries strips prefix, excludes RN entries, supports PAX paths, and blocks tar-slip', () => {
    const longSubpath = 'panels/' + 'deep_nested_dir_'.repeat(7) + 'panel.js';
    const tar = buildTar([
      { path: 'package/dist/third-party/front_end/inspector.html', content: '<title>DevTools</title>' },
      { path: `package/dist/third-party/front_end/${longSubpath}`, content: 'export const ok = 1;' },
      { path: 'package/dist/third-party/front_end/rn_fusebox.html', content: 'excluded' },
      { path: 'package/dist/third-party/front_end/Images/react_native/logo.svg', content: 'excluded' },
      { path: 'package/dist/third-party/front_end/symlink.js', content: '', typeFlag: '2' },
      { path: 'package/dist/third-party/front_end/../../escape.txt', content: 'evil' },
      { path: '/etc/passwd', content: 'evil' },
      { path: 'C:/Windows/win.ini', content: 'evil' },
      { path: 'package/other.txt', content: 'ignored' },
    ]);
    const entries = extractTarGzEntries(gzipSync(tar), {
      stripPrefix: 'package/dist/third-party/front_end/',
      excludedPrefixes: ['rn_fusebox.html', 'Images/react_native/'],
    });
    assert.deepEqual(
      entries.map((e) => e.relPath),
      ['inspector.html', longSubpath],
    );
    assert.equal(entries[0].data.toString('utf8'), '<title>DevTools</title>');
    assert.equal(sanitizeArchiveEntryPath('../secret'), null);
    assert.equal(sanitizeArchiveEntryPath('/abs/path'), null);
    assert.equal(sanitizeArchiveEntryPath('D:\\escape'), null);
    assert.equal(sanitizeArchiveEntryPath('dir/'), null);

    // PAX size override + maxBytes decompression bomb guard
    const paxRec = (k: string, v: string) => {
      const rest = ` ${k}=${v}\n`;
      let len = Buffer.byteLength(rest) + 1;
      while (String(len).length + Buffer.byteLength(rest) !== len) {
        len = String(len).length + Buffer.byteLength(rest);
      }
      return `${len}${rest}`;
    };
    const paxTar = buildTar([
      { path: 'PaxHeader', content: paxRec('path', 'pkg/front_end/big.txt') + paxRec('size', '12'), typeFlag: 'x' },
      { path: 'pkg/front_end/placeholder', content: '0123456789ab' },
    ]);
    const paxExtracted = extractTarGzEntries(gzipSync(paxTar), { stripPrefix: 'pkg/front_end/' });
    assert.equal(paxExtracted.length, 1);
    assert.equal(paxExtracted[0].relPath, 'big.txt');
    assert.equal(paxExtracted[0].data.toString('utf8'), '0123456789ab');

    assert.throws(
      () => extractTarGzEntries(gzipSync(tar), { stripPrefix: 'package/dist/third-party/front_end/', maxBytes: 100 }),
      /larger than|limit|length|size|maximum/i,
    );
  });

  test('resolveFrontendAsset blocks traversal, drive letters, directories, and symlink escapes', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'bake-df-paths-'));
    onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));
    const root = join(tmp, 'front_end');
    mkdirSync(join(root, 'entrypoints'), { recursive: true });
    writeFileSync(join(root, 'inspector.html'), '<h1>DevTools</h1>');
    writeFileSync(join(root, 'entrypoints', 'app.js'), 'console.log(1);');
    writeFileSync(join(tmp, 'outside.txt'), 'SECRET');
    symlinkSync(join(tmp, 'outside.txt'), join(root, 'escape-link.txt'));

    assert.ok(resolveFrontendAsset(root, 'inspector.html')?.endsWith('inspector.html'));
    assert.ok(resolveFrontendAsset(root, 'entrypoints/app.js')?.endsWith('app.js'));
    assert.equal(resolveFrontendAsset(root, 'entrypoints'), null);
    assert.equal(resolveFrontendAsset(root, '../outside.txt'), null);
    assert.equal(resolveFrontendAsset(root, '%2e%2e/outside.txt'), null);
    assert.equal(resolveFrontendAsset(root, '/etc/passwd'), null);
    assert.equal(resolveFrontendAsset(root, 'C:/Windows/win.ini'), null);
    assert.equal(resolveFrontendAsset(root, 'escape-link.txt'), null);
    assert.equal(mimeTypeForPath('inspector.html'), 'text/html; charset=utf-8');
    assert.equal(mimeTypeForPath('entrypoints/app.js'), 'application/javascript; charset=utf-8');
    assert.equal(mimeTypeForPath('unknown.bin'), 'application/octet-stream');
  });

  test('resolveFrontendDir respects override -> env -> packageDir -> cacheDir precedence', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'bake-df-resolve-'));
    onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));
    const mkValid = (name: string) => {
      const dir = join(tmp, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'inspector.html'), 'ok');
      writeFileSync(join(dir, 'js_app.html'), 'ok');
      return dir;
    };
    const override = mkValid('override');
    const envDir = mkValid('env');
    const pkgDir = mkValid('pkg');
    const cacheDir = mkValid('cache');
    const emptyDir = join(tmp, 'missing');
    const partialDir = join(tmp, 'partial');
    mkdirSync(partialDir, { recursive: true });
    writeFileSync(join(partialDir, 'inspector.html'), 'ok'); // missing js_app.html

    assert.equal(resolveFrontendDir({ overrideDir: override, packageDir: pkgDir, cacheDir }), override);
    assert.equal(
      resolveFrontendDir({ env: { BAKE_DEBUGGER_FRONTEND_PATH: envDir }, packageDir: pkgDir, cacheDir }),
      envDir,
    );
    assert.equal(resolveFrontendDir({ env: {}, packageDir: pkgDir, cacheDir }), pkgDir);
    assert.equal(resolveFrontendDir({ env: {}, packageDir: emptyDir, cacheDir }), cacheDir);
    assert.equal(resolveFrontendDir({ env: {}, packageDir: partialDir, cacheDir: emptyDir }), null);
    assert.equal(resolveFrontendDir({ env: {}, packageDir: emptyDir, cacheDir: emptyDir }), null);
  });
});

describe('@bake-native/debugger-frontend hydration & HTTP handler', () => {
  test('hydrateFrontend verifies SHA-512, extracts atomically, and caches subsequent runs', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'bake-df-hydrate-'));
    onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));

    const tgz = gzipSync(
      buildTar([
        { path: 'pkg/front_end/inspector.html', content: '<title>DevTools</title>' },
        { path: 'pkg/front_end/js_app.html', content: '<title>JS DevTools</title>' },
        { path: 'pkg/front_end/app.js', content: 'export default 42;' },
      ]),
    );
    const integrity = sha512Sri(tgz);
    assert.equal(verifySha512Integrity(tgz, integrity), true);
    assert.equal(verifySha512Integrity(tgz, 'sha512-wrong'), false);

    const source = {
      name: 'Test Frontend',
      version: '1.0.0-test',
      license: 'BSD-3-Clause',
      url: 'https://example.invalid/devtools.tgz',
      integrity,
      stripPrefix: 'pkg/front_end/',
      excludedPrefixes: [],
      defaultEntrypoint: 'inspector.html',
      entrypoints: ['inspector.html'],
    };

    let fetchCalls = 0;
    const fetchImpl = (async () => {
      fetchCalls++;
      return new Response(tgz, { status: 200 });
    }) as unknown as typeof fetch;

    const targetDir = join(tmp, 'front_end');
    const r1 = await hydrateFrontend(targetDir, { source, fetchImpl });
    assert.equal(r1.cached, false);
    assert.equal(r1.fileCount, 3);
    assert.equal(fetchCalls, 1);
    assert.equal(hasMatchingMarker(targetDir, source), true);
    assert.equal(readFileSync(join(targetDir, 'inspector.html'), 'utf8'), '<title>DevTools</title>');
    assert.equal(existsSync(join(targetDir, CACHE_MARKER)), true);

    // Cached second call does not re-fetch
    const r2 = await hydrateFrontend(targetDir, { source, fetchImpl });
    assert.equal(r2.cached, true);
    assert.equal(fetchCalls, 1);

    // Tampered archive fails closed
    const badTarget = join(tmp, 'bad_front_end');
    await assert.rejects(
      hydrateFrontend(badTarget, {
        source: { ...source, integrity: 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' },
        fetchImpl,
      }),
      /SHA-512 integrity check failed/,
    );
    assert.equal(existsSync(badTarget), false);

    // ensureFrontendDir coalesces concurrent hydrations and respects autoDownload: false
    const emptyCache = join(tmp, 'auto-cache');
    assert.equal(
      await ensureFrontendDir({ env: {}, packageDir: join(tmp, 'none'), cacheDir: emptyCache, autoDownload: false }),
      null,
    );
    fetchCalls = 0;
    const [d1, d2] = await Promise.all([
      ensureFrontendDir({ env: {}, packageDir: join(tmp, 'none'), cacheDir: emptyCache, source, fetchImpl }),
      ensureFrontendDir({ env: {}, packageDir: join(tmp, 'none'), cacheDir: emptyCache, source, fetchImpl }),
    ]);
    assert.equal(d1, emptyCache);
    assert.equal(d2, emptyCache);
    assert.equal(fetchCalls, 1);
  });

  test('buildDevToolsHttpUrl and createDebuggerFrontendHandler serve static assets, embedderScript, redirects, and block traversal', async () => {
    assert.equal(
      buildDevToolsHttpUrl({
        baseUrl: 'http://127.0.0.1:8097',
        wsUrl: 'ws://127.0.0.1:8097/inspector/debug/ios',
      }),
      'http://127.0.0.1:8097/devtools/inspector.html?ws=127.0.0.1:8097/inspector/debug/ios',
    );
    assert.equal(
      buildDevToolsHttpUrl({
        baseUrl: 'https://127.0.0.1:8097',
        wsUrl: 'wss://127.0.0.1:8097/inspector/debug/ios',
        entrypoint: 'js_app.html',
      }),
      'https://127.0.0.1:8097/devtools/js_app.html?wss=127.0.0.1:8097/inspector/debug/ios',
    );

    const tmp = mkdtempSync(join(tmpdir(), 'bake-df-http-'));
    onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));
    const fe = join(tmp, 'front_end');
    mkdirSync(fe, { recursive: true });
    writeFileSync(join(fe, 'inspector.html'), '<title>Chrome DevTools</title>');
    writeFileSync(join(tmp, 'secret.txt'), 'TOP_SECRET');

    let currentDir: string | null = fe;
    const handle = createDebuggerFrontendHandler({ mountPath: '/devtools', getFrontendDir: () => currentDir });
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (handle(req, res, url.pathname, url.search)) return;
      res.writeHead(404).end('outside');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    onTestFinished(() => new Promise<void>((done) => server.close(() => done())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const redir = await fetch(`${base}/devtools?ws=127.0.0.1:8097/inspector/debug/ios`, { redirect: 'manual' });
    assert.equal(redir.status, 302);
    assert.equal(redir.headers.get('location'), '/devtools/inspector.html?ws=127.0.0.1:8097/inspector/debug/ios');

    const html = await fetch(`${base}/devtools/inspector.html`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type') ?? '', /text\/html/);
    assert.match(await html.text(), /Chrome DevTools/);

    const embedder = await fetch(`${base}/devtools/embedder-static/embedderScript.js`);
    assert.equal(embedder.status, 200);
    assert.match(embedder.headers.get('content-type') ?? '', /javascript/);
    assert.equal(await embedder.text(), '');

    const trav = await fetch(`${base}/devtools/..%2fsecret.txt`);
    assert.equal(trav.status, 403);
    assert.doesNotMatch(await trav.text(), /TOP_SECRET/);

    const post = await fetch(`${base}/devtools/inspector.html`, { method: 'POST' });
    assert.equal(post.status, 405);

    currentDir = null;
    const missing = await fetch(`${base}/devtools/inspector.html`);
    assert.equal(missing.status, 503);
  });
});
