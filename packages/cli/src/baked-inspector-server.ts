// Loopback HTTP server for `bake inspect baked --ui / --open`.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { analyzeBakedBuffer, serializeBakedReport } from './baked-inspect.ts';
import { discoverInspectorScreens, type InspectorCatalog } from './baked-inspector-data.ts';
import { renderBakedInspectorHtml } from './baked-inspector-page.ts';
import { openDefaultBrowser } from './devtools/chrome-launcher.ts';
import { computeHbcIdentity } from '@bake-native/core/host';

const DEFAULT_INSPECTOR_PORT = 4179;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
};

export interface BakedInspectorServerOptions {
  targetPath: string;
  port?: number | null;
  open?: boolean;
  hbc?: string | null;
  wasmPath?: string | null;
  initialParams?: Record<string, string>;
}

export interface BakedInspectorServerHandle {
  server: Server;
  port: number;
  url: string;
  catalog: InspectorCatalog;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function resolveContainedAsset(bundleDir: string, assetRel: string): string | null {
  const cleaned = assetRel.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  const root = resolve(bundleDir);
  const candidates = [resolve(root, cleaned), resolve(root, 'assets', cleaned)];
  for (const cand of candidates) {
    if (cand !== root && !cand.startsWith(root + sep)) continue;
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

function listenLoopback(server: Server, port: number): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const onErr = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onErr);
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr ? addr.port : port);
    };
    server.once('error', onErr);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function buildInitialQueryUrl(baseUrl: string, initialParams: Record<string, string>): string {
  const entries = Object.entries(initialParams).filter(([, v]) => v !== '');
  if (entries.length === 0) return baseUrl;
  const sp = new URLSearchParams();
  for (const [k, v] of entries) {
    if (k.startsWith('search.')) sp.set(`q.${k.slice(7)}`, v);
    else if (k.startsWith('params.')) sp.set(`p.${k.slice(7)}`, v);
    else sp.set(`param.${k}`, v);
  }
  return `${baseUrl}/?${sp.toString()}`;
}

export async function startBakedInspectorServer(
  opts: BakedInspectorServerOptions,
): Promise<BakedInspectorServerHandle> {
  const initialParams = opts.initialParams ?? {};
  // Fail-closed validate targetPath before binding a socket
  const initialCatalog = discoverInspectorScreens(opts.targetPath, {
    hbc: opts.hbc,
    wasmPath: opts.wasmPath,
  });

  let cachedWasm: Buffer | null = null;

  const loadCatalog = () =>
    discoverInspectorScreens(opts.targetPath, {
      hbc: opts.hbc,
      wasmPath: opts.wasmPath,
    });

  const handleRequest = (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;

    if (pathname === '/' || pathname === '/index.html') {
      const html = renderBakedInspectorHtml({ title: initialCatalog.title, initialParams });
      res.writeHead(200, { 'content-type': MIME_TYPES['.html'], 'cache-control': 'no-store' });
      res.end(html);
      return;
    }

    if (pathname === '/api/catalog') {
      const cat = loadCatalog();
      sendJson(res, 200, {
        title: cat.title,
        targetPath: cat.targetPath,
        hasWasm: cat.hasWasm,
        screens: cat.screens.map(({ filePath: _fp, bundleDir: _bd, hbcPath: _hp, manifestPath: _mp, ...pub }) => pub),
        dynamicScreens: cat.dynamicScreens,
      });
      return;
    }

    if (pathname === '/api/wasm') {
      const wasmPath = loadCatalog().wasmPath;
      if (!wasmPath || !existsSync(wasmPath)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('bake-core.wasm not found');
        return;
      }
      if (!cachedWasm) cachedWasm = readFileSync(wasmPath);
      res.writeHead(200, { 'content-type': MIME_TYPES['.wasm'], 'cache-control': 'public, max-age=3600' });
      res.end(cachedWasm);
      return;
    }

    if (pathname.startsWith('/api/baked/')) {
      const id = decodeURIComponent(pathname.slice('/api/baked/'.length));
      const screen = loadCatalog().screens.find((s) => s.id === id);
      if (!screen || !existsSync(screen.filePath)) {
        sendJson(res, 404, { error: `screen not found: ${id}` });
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(readFileSync(screen.filePath));
      return;
    }

    if (pathname.startsWith('/api/report/')) {
      const id = decodeURIComponent(pathname.slice('/api/report/'.length));
      const screen = loadCatalog().screens.find((s) => s.id === id);
      if (!screen || !existsSync(screen.filePath)) {
        sendJson(res, 404, { error: `screen not found: ${id}` });
        return;
      }
      let manifestFiles: Record<string, string> | null = null;
      if (screen.manifestPath && existsSync(screen.manifestPath)) {
        try {
          const m = JSON.parse(readFileSync(screen.manifestPath, 'utf8'));
          if (m?.files && typeof m.files === 'object') manifestFiles = m.files;
        } catch {}
      }
      const expectedHbcIdentity =
        screen.hbcPath && existsSync(screen.hbcPath) ? computeHbcIdentity(readFileSync(screen.hbcPath)) : null;
      const report = analyzeBakedBuffer(readFileSync(screen.filePath), {
        fileLabel: screen.relFile,
        hbcPath: screen.hbcPath,
        expectedHbcIdentity,
        manifestPath: screen.manifestPath,
        manifestFiles,
        manifestRelKey: screen.relFile,
      });
      sendJson(res, 200, serializeBakedReport(report, { css: true }));
      return;
    }

    if (pathname.startsWith('/api/assets/')) {
      const rest = pathname.slice('/api/assets/'.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) {
        res.writeHead(404);
        res.end();
        return;
      }
      const id = decodeURIComponent(rest.slice(0, slash));
      let assetRel: string;
      try {
        assetRel = decodeURIComponent(rest.slice(slash + 1));
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      const screen = loadCatalog().screens.find((s) => s.id === id);
      if (!screen) {
        res.writeHead(404);
        res.end();
        return;
      }
      const resolved = resolveContainedAsset(screen.bundleDir, assetRel);
      if (!resolved) {
        res.writeHead(404);
        res.end();
        return;
      }
      const mime = MIME_TYPES[extname(resolved).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' });
      res.end(readFileSync(resolved));
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  };

  const server = createServer(handleRequest);
  let boundPort: number;
  if (opts.port != null) {
    boundPort = await listenLoopback(server, opts.port);
  } else {
    try {
      boundPort = await listenLoopback(server, DEFAULT_INSPECTOR_PORT);
    } catch (err: any) {
      if (err?.code === 'EADDRINUSE') {
        boundPort = await listenLoopback(server, 0);
      } else {
        throw err;
      }
    }
  }

  const baseUrl = `http://127.0.0.1:${boundPort}`;
  const url = buildInitialQueryUrl(baseUrl, initialParams);
  if (opts.open) {
    openDefaultBrowser(url);
  }

  return {
    server,
    port: boundPort,
    url,
    catalog: initialCatalog,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
      }),
  };
}
