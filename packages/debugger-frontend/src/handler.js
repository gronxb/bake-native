// Zero-dependency HTTP request handler and URL builder for serving Chromium DevTools frontend.
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { UPSTREAM_SOURCE } from './manifest.js';
import { mimeTypeForPath, resolveFrontendAsset, resolveFrontendDir } from './paths.js';

const EMBEDDER_SCRIPT_REL = 'embedder-static/embedderScript.js';

/**
 * Build the HTTP URL that opens Chromium DevTools connected to a CDP WebSocket target.
 * Example:
 *   http://127.0.0.1:8097/devtools/inspector.html?ws=127.0.0.1:8097/inspector/debug/ios
 */
export function buildDevToolsHttpUrl(options) {
  const {
    baseUrl,
    wsUrl,
    entrypoint = UPSTREAM_SOURCE.defaultEntrypoint,
    mountPath = '/devtools',
    params,
  } = options;
  const parsedBase = new URL(baseUrl);
  const parsedWs = new URL(wsUrl);
  const protoKey = parsedWs.protocol === 'wss:' ? 'wss' : 'ws';
  const wsTarget = `${parsedWs.host}${parsedWs.pathname}${parsedWs.search}${parsedWs.hash}`;
  const cleanMount = mountPath.endsWith('/') ? mountPath.slice(0, -1) : mountPath;
  const cleanEntry = entrypoint.replace(/^\/+/, '');
  const extra = params
    ? Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== false)
        .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('')
    : '';
  return `${parsedBase.origin}${cleanMount}/${cleanEntry}?${protoKey}=${wsTarget}${extra}`;
}

/**
 * Create a Node `http` request handler for serving the Chromium DevTools frontend at `mountPath`
 * (default `/devtools`). Returns `true` when the request path falls under `mountPath`.
 */
export function createDebuggerFrontendHandler(options = {}) {
  const mountPath = (options.mountPath ?? '/devtools').replace(/\/+$/, '') || '/devtools';
  const defaultEntrypoint = options.defaultEntrypoint ?? UPSTREAM_SOURCE.defaultEntrypoint;
  const getDir = () => {
    if (typeof options.getFrontendDir === 'function') return options.getFrontendDir();
    if (options.frontendDir) return options.frontendDir;
    return resolveFrontendDir();
  };

  return function handleDebuggerFrontendRequest(req, res, pathname, search = '') {
    if (pathname !== mountPath && !pathname.startsWith(`${mountPath}/`)) {
      return false;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
      return true;
    }

    const sub = pathname.slice(mountPath.length);
    if (sub === '' || sub === '/') {
      res.writeHead(302, { Location: `${mountPath}/${defaultEntrypoint}${search}` });
      res.end();
      return true;
    }

    const relPath = sub.slice(1);
    if (relPath === EMBEDDER_SCRIPT_REL) {
      const script =
        typeof options.embedderScript === 'function'
          ? options.embedderScript()
          : typeof options.embedderScript === 'string'
            ? options.embedderScript
            : '';
      res.writeHead(200, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : script);
      return true;
    }

    const frontendDir = getDir();
    if (!frontendDir) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(
        req.method === 'HEAD'
          ? undefined
          : 'Chromium DevTools frontend assets are not prepared yet. Run `pnpm --filter @bake-native/debugger-frontend build` or enable network access.',
      );
      return true;
    }

    // Reject obvious traversal attempts explicitly with 403 before filesystem lookup.
    let decoded;
    try {
      decoded = decodeURIComponent(relPath);
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return true;
    }
    if (
      decoded.includes('\0') ||
      decoded.includes('..') ||
      decoded.startsWith('/') ||
      decoded.startsWith('\\') ||
      /^[a-zA-Z]:/.test(decoded)
    ) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return true;
    }

    const filePath = resolveFrontendAsset(frontendDir, relPath);
    if (!filePath) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return true;
    }

    const ext = extname(filePath).toLowerCase();
    const cacheControl = ext === '.html' ? 'no-store' : 'public, max-age=3600';
    let body;
    try {
      body = readFileSync(filePath);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return true;
    }
    res.writeHead(200, {
      'content-type': mimeTypeForPath(filePath),
      'content-length': String(body.length),
      'cache-control': cacheControl,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
