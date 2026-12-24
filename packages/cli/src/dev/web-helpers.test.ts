import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, test } from 'vitest';
import {
  buildWebFsAllowList,
  DEV_CLIENT_URL,
  isAllowedOpenEditorRequest,
  normalizeWebBuildErrors,
  normalizeWebSymbolicateRequest,
  openBrowser,
  openBrowserCommand,
  readLimitedJsonBody,
  realPathOrSelf,
  renderWebDevIndexHtml,
  toProjectRelativePath,
  WEB_ENTRY,
} from './web-helpers.ts';

describe('realPathOrSelf and toProjectRelativePath', () => {
  test('realPathOrSelf delegates to injected realpath and falls back on error', () => {
    assert.equal(
      realPathOrSelf('/link/app', () => '/real/app'),
      '/real/app',
    );
    assert.equal(
      realPathOrSelf('/missing/app', () => {
        throw new Error('ENOENT');
      }),
      '/missing/app',
    );
  });

  test('normalizes absolute project paths, strips query strings, and leaves external paths intact', () => {
    const identity = (p: string) => p;
    assert.equal(toProjectRelativePath(undefined, '/app', identity), undefined);
    assert.equal(toProjectRelativePath('', '/app', identity), undefined);
    assert.equal(toProjectRelativePath('src/App.tsx?t=123', '/app', identity), 'src/App.tsx');
    assert.equal(toProjectRelativePath('/app/src/App.tsx?v=1', '/app', identity), 'src/App.tsx');
    assert.equal(toProjectRelativePath('/other/lib.ts?v=2', '/app', identity), '/other/lib.ts');
  });
});

describe('isAllowedOpenEditorRequest', () => {
  test('accepts same-origin loopback JSON requests and rejects CSRF/cross-port attempts', () => {
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json; charset=utf-8',
        fetchSite: 'same-origin',
        origin: 'http://localhost:5180',
        port: 5180,
      }),
      true,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: '',
        origin: 'http://127.0.0.1:5180',
        port: 5180,
      }),
      true,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: '',
        origin: 'http://[::1]:5180',
        port: 5180,
      }),
      true,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: '',
        origin: undefined,
        port: 5180,
      }),
      true,
    );

    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'text/plain',
        fetchSite: 'same-origin',
        origin: 'http://localhost:5180',
        port: 5180,
      }),
      false,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: 'cross-site',
        origin: 'http://localhost:5180',
        port: 5180,
      }),
      false,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: 'same-site',
        origin: 'http://localhost:9999',
        port: 5180,
      }),
      false,
    );
    assert.equal(
      isAllowedOpenEditorRequest({
        contentType: 'application/json',
        fetchSite: 'same-origin',
        origin: 'https://evil.example',
        port: 5180,
      }),
      false,
    );
  });
});

describe('normalizeWebSymbolicateRequest & normalizeWebBuildErrors', () => {
  test('normalizes symbolication payload kinds and build fallbacks', () => {
    assert.deepEqual(
      normalizeWebSymbolicateRequest({ kind: 'hmr', name: 'TypeError', message: 'bad', stack: 'at a', build: 5 }, 2),
      {
        kind: 'hmr',
        name: 'TypeError',
        message: 'bad',
        stack: 'at a',
        target: 'web',
        build: 5,
      },
    );
    assert.deepEqual(normalizeWebSymbolicateRequest({ kind: 'weird' }, 0), {
      kind: 'runtime',
      name: undefined,
      message: 'Unknown error',
      stack: '',
      target: 'web',
      build: undefined,
    });
    assert.equal(normalizeWebSymbolicateRequest({}, 4).build, 4);
  });

  test('normalizes build error locations through inProject', () => {
    const out = normalizeWebBuildErrors(
      [
        {
          message: 'Unexpected token',
          code: 'PARSE_ERROR',
          loc: { file: '/app/src/App.tsx?t=1', line: 3, column: 2 },
        },
      ],
      (file) => toProjectRelativePath(file, '/app', (p) => p),
    );
    assert.deepEqual(out, [
      {
        message: 'Unexpected token',
        name: undefined,
        code: 'PARSE_ERROR',
        pluginCode: undefined,
        help: undefined,
        hint: undefined,
        id: 'src/App.tsx',
        loc: { file: 'src/App.tsx', line: 3, column: 2 },
      },
    ]);
  });
});

describe('buildWebFsAllowList, renderWebDevIndexHtml, openBrowserCommand & openBrowser', () => {
  test('deduplicates fsAllow paths and includes realpaths and absolute style directories', () => {
    const allow = buildWebFsAllowList(
      '/work/app',
      ['/pkg/core', undefined, null, '/pkg/cli'],
      ['./relative.css', '/shared/theme/base.css'],
      (p) => (p === '/work/app' ? '/real/app' : p),
    );
    assert.deepEqual(allow, [
      '/work/app',
      '/real/app',
      '/work/app/node_modules',
      '/pkg/core',
      '/pkg/cli',
      '/shared/theme',
    ]);
  });

  test('renders dev index HTML with build marker, client, entry, and optional favicon', () => {
    const plain = renderWebDevIndexHtml(7, undefined);
    assert.match(plain, /window\.__bakeBuild = 7;/);
    assert.ok(plain.includes(DEV_CLIENT_URL));
    assert.ok(plain.includes(WEB_ENTRY));
    // The page's own font comes before any stylesheet a script adds, so that the app's font wins.
    const style = plain.indexOf('<style>@layer bake-controls{:where(html){font-family:system-ui}}</style>');
    assert.ok(style > 0 && style < plain.indexOf('<script'));
    assert.ok(plain.includes('<link rel="icon" href="data:,">'));

    const withIcon = renderWebDevIndexHtml(7, '/__bake/favicon.png');
    assert.ok(withIcon.includes('<link rel="icon" type="image/png" href="/__bake/favicon.png">'));
  });

  test('builds OS-specific browser launch commands and dispatches through injected spawnProcess', () => {
    assert.deepEqual(openBrowserCommand('http://localhost:5180/', 'win32'), [
      'cmd',
      ['/c', 'start', '""', 'http://localhost:5180/'],
    ]);
    assert.deepEqual(openBrowserCommand('http://localhost:5180/', 'darwin'), ['open', ['http://localhost:5180/']]);
    assert.deepEqual(openBrowserCommand('http://localhost:5180/', 'linux'), ['xdg-open', ['http://localhost:5180/']]);

    const spawned: [string, string[]][] = [];
    openBrowser('http://localhost:5180/', {
      platform: 'darwin',
      spawnProcess: (cmd, args) => spawned.push([cmd, args]),
    });
    assert.deepEqual(spawned, [['open', ['http://localhost:5180/']]]);
  });
});

describe('readLimitedJsonBody', () => {
  function fakeReqRes() {
    const req = new EventEmitter() as IncomingMessage & { destroyed?: boolean };
    req.destroy = (() => {
      req.destroyed = true;
      return req;
    }) as any;
    let status: number | undefined;
    let body = '';
    const res = {
      writeHead(code: number) {
        status = code;
        return this;
      },
      end(chunk?: string) {
        if (chunk) body += chunk;
        return this;
      },
    } as unknown as ServerResponse;
    return { req, res, status: () => status, body: () => body };
  }

  test('parses valid JSON within limit', () => {
    const { req, res, status } = fakeReqRes();
    let parsed: any;
    readLimitedJsonBody(req, res, 64, (msg) => (parsed = msg));
    req.emit('data', Buffer.from('{"file":"src/App.tsx"}'));
    req.emit('end');
    assert.equal(status(), undefined);
    assert.deepEqual(parsed, { file: 'src/App.tsx' });
  });

  test('responds 400 on malformed JSON', () => {
    const { req, res, status } = fakeReqRes();
    let called = false;
    readLimitedJsonBody(req, res, 64, () => (called = true));
    req.emit('data', '{bad');
    req.emit('end');
    assert.equal(called, false);
    assert.equal(status(), 400);
  });

  test('responds 413 and destroys request on payload overflow', () => {
    const { req, res, status, body } = fakeReqRes();
    let called = false;
    readLimitedJsonBody(req, res, 8, () => (called = true));
    req.emit('data', Buffer.from('{"a":"123456789"}'));
    req.emit('end');
    assert.equal(called, false);
    assert.equal(status(), 413);
    assert.equal(body(), 'Payload Too Large');
    assert.equal((req as any).destroyed, true);
  });
});
