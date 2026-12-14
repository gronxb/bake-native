// Rozenite (https://www.rozenite.dev) integration for BakeNative's dev server.
//
// Supports BOTH:
//   1. Dynamic interop with official `@rozenite/middleware` when installed in the user's app
//      (initialized with non-RN integration so it never requires `react-native`).
//   2. Built-in zero-dependency Rozenite plugin discovery (`dist/rozenite.json`), static plugin
//      asset serving (`/rozenite/plugins/<plugin>/*`), `/rozenite/app/config`, and a built-in
//      Rozenite Panel Host + BakeNative DevTools Shell at `/rozenite/app` that bridges panel
//      iframes to the app's `__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__` over CDP.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPAT } from '../compat.js';

export interface RozenitePanelManifest {
  name: string;
  source: string;
}

export interface RozenitePluginManifest {
  name: string;
  panels: RozenitePanelManifest[];
}

export interface DiscoveredRozenitePlugin {
  /** Package name, e.g. `@rozenite/network-activity-plugin` or `my-rozenite-plugin`. */
  name: string;
  /** URL-safe plugin slug matching Rozenite's convention (`/` replaced by `_`). */
  slug: string;
  /** Canonical filesystem root of the installed package. */
  packageRoot: string;
  /** Canonical filesystem path to `<packageRoot>/dist`. */
  distDir: string;
  /** Parsed `dist/rozenite.json` manifest. */
  manifest: RozenitePluginManifest;
}

export interface RozeniteOptions {
  enabled?: boolean;
  include?: readonly string[];
  exclude?: readonly string[];
  destroyOnDetachPlugins?: readonly string[];
  pluginDisplay?: 'sidebar' | 'tabs';
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const ROZENITE_MANIFEST = 'rozenite.json';

function safeRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

function getNodeModulesSearchDirs(startDir: string): string[] {
  const dirs: string[] = [];
  let cur = resolve(startDir);
  for (;;) {
    dirs.push(join(cur, 'node_modules'));
    const parent = dirname(cur);
    if (parent === cur) return dirs;
    cur = parent;
  }
}

function readPackageName(dir: string): string | null {
  try {
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) return null;
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg?.name === 'string' ? pkg.name : null;
  } catch {
    return null;
  }
}

function resolveInstalledPackageRoot(projectRoot: string, packageName: string): string | null {
  for (const nmDir of getNodeModulesSearchDirs(projectRoot)) {
    const candidate = join(nmDir, ...packageName.split('/'));
    if (readPackageName(candidate) === packageName) {
      return safeRealpath(candidate);
    }
  }
  try {
    const req = createRequire(join(projectRoot, 'package.json'));
    const resolved = req.resolve(`${packageName}/package.json`, { paths: [projectRoot] });
    return safeRealpath(dirname(resolved));
  } catch {
    return null;
  }
}

function readPluginManifest(distDir: string, packageName: string): RozenitePluginManifest | null {
  const manifestPath = join(distDir, ROZENITE_MANIFEST);
  if (!existsSync(manifestPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const panels: RozenitePanelManifest[] = Array.isArray(raw?.panels)
      ? raw.panels
          .filter(
            (p: any) =>
              p &&
              typeof p.name === 'string' &&
              p.name.trim() &&
              typeof p.source === 'string' &&
              p.source.trim(),
          )
          .map((p: any) => ({ name: p.name.trim(), source: p.source.trim() }))
      : [];
    return {
      name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : packageName,
      panels,
    };
  } catch {
    return null;
  }
}

/**
 * Discover installed Rozenite plugins (packages with `dist/rozenite.json`) from the project's
 * `package.json` dependencies + devDependencies, honoring `include` and `exclude`.
 */
export function discoverRozenitePlugins(
  projectRoot: string,
  options: RozeniteOptions = {},
): DiscoveredRozenitePlugin[] {
  if (options.enabled === false) return [];
  const excluded = new Set(options.exclude ?? []);
  let candidates: string[];
  if (options.include && options.include.length > 0) {
    candidates = options.include.filter((name) => !excluded.has(name));
  } else {
    const pkgPath = join(projectRoot, 'package.json');
    if (!existsSync(pkgPath)) return [];
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      candidates = Array.from(
        new Set([
          ...Object.keys(pkg?.dependencies ?? {}),
          ...Object.keys(pkg?.devDependencies ?? {}),
        ]),
      ).filter((name) => !excluded.has(name));
    } catch {
      return [];
    }
  }

  const plugins: DiscoveredRozenitePlugin[] = [];
  const usedSlugs = new Set<string>();
  for (const name of candidates) {
    const pkgRoot = resolveInstalledPackageRoot(projectRoot, name);
    if (!pkgRoot) continue;
    const distDir = safeRealpath(join(pkgRoot, 'dist'));
    if (!distDir) continue;
    const manifest = readPluginManifest(distDir, name);
    if (!manifest) continue;
    const baseSlug = name.replaceAll('/', '_');
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    usedSlugs.add(slug);
    plugins.push({
      name,
      slug,
      packageRoot: pkgRoot,
      distDir,
      manifest,
    });
  }
  return plugins;
}

/**
 * Safely resolve a relative URL asset path inside `distDir`, rejecting any path traversal
 * (`..`, null bytes, absolute or Windows drive-letter paths, or symlink escapes outside `distDir`).
 */
export function resolvePluginAssetPath(distDir: string, relativeUrlPath: string): string | null {
  if (!relativeUrlPath || relativeUrlPath.includes('\0')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(relativeUrlPath);
  } catch {
    return null;
  }
  if (
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    decoded.startsWith('\\') ||
    isAbsolute(decoded) ||
    /^[a-zA-Z]:/.test(decoded)
  ) {
    return null;
  }
  const normalized = normalize(decoded).replace(/^([/\\])+/, '');
  if (
    !normalized ||
    normalized === '..' ||
    normalized.startsWith(`..${sep}`) ||
    normalized.includes(`${sep}..${sep}`) ||
    isAbsolute(normalized) ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    return null;
  }
  const candidate = resolve(distDir, normalized);
  const canonicalDist = safeRealpath(distDir);
  const canonicalFile = safeRealpath(candidate);
  if (!canonicalDist || !canonicalFile) return null;
  const rel = relative(canonicalDist, canonicalFile);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  if (resolve(canonicalDist, rel) !== canonicalFile) return null;
  try {
    if (!statSync(canonicalFile).isFile()) return null;
  } catch {
    return null;
  }
  return canonicalFile;
}

export interface RozeniteHost {
  readonly plugins: DiscoveredRozenitePlugin[];
  readonly officialMiddlewareLoaded: boolean;
  /** Returns true if the request was handled under `/rozenite` (or `/agent` when official middleware is active). */
  handleRequest(req: IncomingMessage, res: ServerResponse, pathname: string): boolean;
  dispose(): Promise<void>;
}

/**
 * Creates a Rozenite HTTP host for BakeNative's dev server.
 * Uses official `@rozenite/middleware` when installed in the user's app; otherwise serves
 * BakeNative's built-in zero-dependency Rozenite plugin host & DevTools shell.
 */
export async function createRozeniteHost(
  projectRoot: string,
  options: RozeniteOptions = {},
): Promise<RozeniteHost> {
  const plugins = discoverRozenitePlugins(projectRoot, options);
  const destroyOnDetachPlugins = [...(options.destroyOnDetachPlugins ?? [])];
  const pluginDisplay = options.pluginDisplay ?? 'sidebar';

  // Optional interop: if the user installed `@rozenite/middleware`, mount it directly
  // in non-RN (`lynx`) mode so `@rozenite/app` + `@rozenite/agent` work natively too.
  let officialInstance: { middleware: any; dispose: () => Promise<void> } | null = null;
  if (options.enabled !== false) {
    try {
      const req = createRequire(join(projectRoot, 'package.json'));
      const middlewareEntry = req.resolve('@rozenite/middleware', { paths: [projectRoot] });
      const mod = await import(pathToFileURL(middlewareEntry).href);
      if (typeof mod?.initializeRozenite === 'function') {
        officialInstance = await mod.initializeRozenite(
          {
            projectRoot,
            integration: 'lynx',
            ...(options.include ? { include: [...options.include] } : {}),
            ...(options.exclude ? { exclude: [...options.exclude] } : {}),
            destroyOnDetachPlugins,
            pluginDisplay,
            logLevel: 'warn',
          },
          COMPAT.runtime.version,
        );
      }
    } catch {
      officialInstance = null;
    }
  }

  const pluginBySlug = new Map(plugins.map((p) => [p.slug, p]));

  return {
    plugins,
    officialMiddlewareLoaded: officialInstance !== null,
    handleRequest(req, res, pathname) {
      if (officialInstance && (pathname === '/rozenite' || pathname.startsWith('/rozenite/') || pathname === '/agent' || pathname.startsWith('/agent/'))) {
        officialInstance.middleware(req, res, () => {
          if (!res.writableEnded) res.writeHead(404).end('Not found');
        });
        return true;
      }

      if (pathname !== '/rozenite' && !pathname.startsWith('/rozenite/')) {
        return false;
      }

      const sub = pathname === '/rozenite' ? '/app' : pathname.slice('/rozenite'.length);

      if (sub === '/app/config') {
        const body = JSON.stringify({
          installedPlugins: plugins.map((p) => p.name),
          destroyOnDetachPlugins,
          runtimeVersion: COMPAT.runtime.version,
          hostIntegration: 'lynx',
          pluginDisplay,
          plugins: plugins.map((p) => ({
            name: p.name,
            slug: p.slug,
            panels: p.manifest.panels.map((panel) => ({
              name: panel.name,
              source: panel.source,
              url: `/rozenite/plugins/${p.slug}/${panel.source.replace(/^\.?\//, '')}`,
            })),
          })),
        });
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(body);
        return true;
      }

      if (sub === '' || sub === '/' || sub === '/app' || sub === '/app/' || sub === '/app/index.html') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(renderBuiltInRozeniteShellHtml(pluginDisplay));
        return true;
      }

      if (sub.startsWith('/plugins/')) {
        const rest = sub.slice('/plugins/'.length);
        const slash = rest.indexOf('/');
        if (slash <= 0) {
          res.writeHead(404).end('Plugin not found');
          return true;
        }
        const slug = rest.slice(0, slash);
        const assetRel = rest.slice(slash + 1);
        const plugin = pluginBySlug.get(slug);
        if (!plugin) {
          res.writeHead(404).end('Plugin not found');
          return true;
        }
        const assetPath = resolvePluginAssetPath(plugin.distDir, assetRel);
        if (!assetPath) {
          res.writeHead(403).end('Forbidden');
          return true;
        }
        const ext = extname(assetPath).toLowerCase();
        res.writeHead(200, {
          'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        res.end(readFileSync(assetPath));
        return true;
      }

      res.writeHead(404).end('Not found');
      return true;
    },
    async dispose() {
      await officialInstance?.dispose().catch(() => {});
    },
  };
}

/**
 * Built-in zero-dependency Rozenite DevTools Shell & BakeNative Inspector UI.
 * Connects over the CDP WebSocket (`?ws=...`), mounts all discovered `rozenite.json`
 * plugin panels in iframes with bidirectional Rozenite `postMessage` ↔ CDP
 * (`Runtime.bindingCalled` / `Runtime.evaluate`) bridging, and includes built-in Console,
 * Source-Mapped Errors, Network, and Chrome DevTools launch panels.
 */
export function renderBuiltInRozeniteShellHtml(pluginDisplay: 'sidebar' | 'tabs'): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BakeNative DevTools · Rozenite</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: #0d0d11; color: #e4e4e7;
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    display: flex; flex-direction: column; height: 100vh; overflow: hidden;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 10px 16px; background: #141419; border-bottom: 1px solid #27272a;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 14px; }
  .pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #1e293b; color: #93c5fd; font-weight: 600; }
  .pill.ok { background: #14532d; color: #86efac; }
  .pill.err { background: #450a0a; color: #fca5a5; }
  .controls { display: flex; align-items: center; gap: 8px; }
  select, button, input {
    background: #1f1f26; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px;
    padding: 5px 10px; font-size: 12px; font-family: inherit;
  }
  button { cursor: pointer; }
  button:hover { background: #2d2d36; }
  .workspace { display: flex; flex: 1; min-height: 0; flex-direction: ${pluginDisplay === 'tabs' ? 'column' : 'row'}; }
  .nav {
    ${pluginDisplay === 'tabs' ? 'display: flex; flex-direction: row; border-bottom: 1px solid #27272a; padding: 6px 12px; gap: 6px; overflow-x: auto;' : 'width: 220px; border-right: 1px solid #27272a; padding: 10px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto;'}
    background: #111116; flex-shrink: 0;
  }
  .nav-group { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #71717a; padding: 8px 8px 4px; }
  .nav-btn {
    text-align: left; background: transparent; border: 1px solid transparent; padding: 7px 10px;
    border-radius: 6px; color: #d4d4d8; font-size: 12.5px; white-space: nowrap;
  }
  .nav-btn.active { background: #27272a; border-color: #3f3f46; color: #ffffff; font-weight: 600; }
  .main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .panel { display: none; flex: 1; flex-direction: column; min-height: 0; }
  .panel.active { display: flex; }
  .log-list { flex: 1; overflow-y: auto; padding: 12px 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .log-row { padding: 5px 8px; border-bottom: 1px solid #1e1e24; white-space: pre-wrap; word-break: break-word; }
  .log-row.error { color: #fca5a5; background: rgba(239, 68, 68, 0.08); }
  .log-row.warn { color: #fde68a; background: rgba(245, 158, 11, 0.08); }
  .eval-bar { display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid #27272a; background: #141419; }
  .eval-bar input { flex: 1; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  iframe.plugin-frame { border: 0; width: 100%; height: 100%; flex: 1; background: #0d0d11; }
  .empty { padding: 24px; color: #a1a1aa; font-size: 13px; line-height: 1.6; }
  code { background: #1f1f26; padding: 2px 6px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
</style>
</head>
<body>
  <div class="topbar">
    <div class="brand">
      <span>BakeNative DevTools</span>
      <span class="pill">Rozenite</span>
      <span id="status" class="pill">Connecting…</span>
    </div>
    <div class="controls">
      <select id="targetSelect" aria-label="Target"></select>
      <button id="reloadBtn">Reload App (r)</button>
      <button id="copyCdpBtn">Copy Chrome DevTools URL</button>
    </div>
  </div>
  <div class="workspace">
    <nav id="nav" class="nav"></nav>
    <main id="main" class="main"></main>
  </div>
<script>
(async function () {
  const navEl = document.getElementById('nav');
  const mainEl = document.getElementById('main');
  const statusEl = document.getElementById('status');
  const targetSelect = document.getElementById('targetSelect');
  const reloadBtn = document.getElementById('reloadBtn');
  const copyCdpBtn = document.getElementById('copyCdpBtn');

  let ws = null;
  let nextCdpId = 1;
  let currentTarget = null;
  const consoleEvalIds = new Set();
  const pluginFrames = new Map();
  const panels = new Map();
  let activePanel = 'console';

  function addPanel(id, label, group, builder) {
    const btn = document.createElement('button');
    btn.className = 'nav-btn';
    btn.textContent = label;
    btn.dataset.panelId = id;
    btn.onclick = () => selectPanel(id);
    navEl.appendChild(btn);

    const container = document.createElement('section');
    container.className = 'panel';
    container.dataset.panelId = id;
    builder(container);
    mainEl.appendChild(container);
    panels.set(id, { btn, container, group });
  }

  function selectPanel(id) {
    activePanel = id;
    for (const [key, item] of panels) {
      const on = key === id;
      item.btn.classList.toggle('active', on);
      item.container.classList.toggle('active', on);
    }
  }

  // Built-in panels
  let consoleList, errorList, netList;
  const navGroup1 = document.createElement('div');
  navGroup1.className = 'nav-group';
  navGroup1.textContent = 'Inspector';
  navEl.appendChild(navGroup1);

  addPanel('console', 'Console', 'builtin', (el) => {
    consoleList = document.createElement('div');
    consoleList.className = 'log-list';
    const bar = document.createElement('form');
    bar.className = 'eval-bar';
    const input = document.createElement('input');
    input.placeholder = 'Evaluate JS expression in live app runtime…';
    const run = document.createElement('button');
    run.type = 'submit';
    run.textContent = 'Run';
    bar.append(input, run);
    bar.onsubmit = (ev) => {
      ev.preventDefault();
      const expr = input.value.trim();
      if (!expr || !ws || ws.readyState !== 1) return;
      appendLog(consoleList, '> ' + expr, 'info');
      const evalId = sendCdp('Runtime.evaluate', { expression: expr });
      if (evalId) consoleEvalIds.add(evalId);
      input.value = '';
    };
    el.append(consoleList, bar);
  });

  addPanel('errors', 'Errors (Source-Mapped)', 'builtin', (el) => {
    errorList = document.createElement('div');
    errorList.className = 'log-list';
    el.appendChild(errorList);
  });

  addPanel('network', 'Network', 'builtin', (el) => {
    netList = document.createElement('div');
    netList.className = 'log-list';
    el.appendChild(netList);
  });

  function appendLog(list, text, cls) {
    const row = document.createElement('div');
    row.className = 'log-row' + (cls ? ' ' + cls : '');
    row.textContent = text;
    list.appendChild(row);
    list.scrollTop = list.scrollHeight;
  }

  function sendCdp(method, params) {
    if (!ws || ws.readyState !== 1) return 0;
    const id = nextCdpId++;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return id;
  }

  // Load Rozenite config & discovered plugins
  try {
    const cfgRes = await fetch('/rozenite/app/config');
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const navGroup2 = document.createElement('div');
      navGroup2.className = 'nav-group';
      navGroup2.textContent = 'Rozenite Plugins (' + (cfg.plugins ? cfg.plugins.length : 0) + ')';
      navEl.appendChild(navGroup2);
      if (cfg.plugins && cfg.plugins.length) {
        for (const plugin of cfg.plugins) {
          for (const panel of plugin.panels || []) {
            const panelId = 'rozenite:' + plugin.slug + ':' + panel.name;
            addPanel(panelId, panel.name, 'rozenite', (el) => {
              const iframe = document.createElement('iframe');
              iframe.className = 'plugin-frame';
              iframe.src = panel.url;
              el.appendChild(iframe);
              pluginFrames.set(panelId, { plugin: plugin.name, iframe });
            });
          }
        }
      } else {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'No Rozenite plugins detected. Install any @rozenite/* plugin (containing dist/rozenite.json) to auto-mount its DevTools panel here.';
        navEl.appendChild(empty);
      }
    }
  } catch {}

  // Bridge Rozenite plugin iframe postMessage -> CDP Runtime.evaluate.
  // @rozenite/plugin-bridge panel channel posts { type: 'rozenite-message', payload: { pluginId, type, payload } }.
  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    let inner = null;
    if (data.type === 'rozenite-message' && data.payload && typeof data.payload === 'object') {
      inner = data.payload;
    } else if (data.type === 'rozenite:message' || data.domain === 'rozenite') {
      inner = data.message ?? data.payload ?? data;
    } else if (typeof data.pluginId === 'string' && 'type' in data) {
      inner = data;
    }
    if (!inner) return;
    const serialized = JSON.stringify(inner);
    const expr = 'globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ && globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__.sendMessage("rozenite", ' + JSON.stringify(serialized) + ')';
    sendCdp('Runtime.evaluate', { expression: expr });
  });

  function connectTarget(target) {
    currentTarget = target;
    if (ws) try { ws.close(); } catch {}
    if (!target) {
      statusEl.textContent = 'Waiting for target…';
      statusEl.className = 'pill';
      return;
    }
    const wsUrl = target.webSocketDebuggerUrl;
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      statusEl.textContent = 'Connected · ' + target.title;
      statusEl.className = 'pill ok';
      sendCdp('Runtime.enable');
      sendCdp('Debugger.enable');
      sendCdp('Network.enable');
      sendCdp('Log.enable');
      sendCdp('Runtime.addBinding', { name: '__CHROME_DEVTOOLS_FRONTEND_BINDING__' });
      sendCdp('Runtime.evaluate', {
        expression: 'globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ && globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__.initializeDomain("rozenite")',
      });
    };
    ws.onclose = () => {
      statusEl.textContent = 'Disconnected';
      statusEl.className = 'pill err';
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && consoleEvalIds.has(msg.id)) {
        consoleEvalIds.delete(msg.id);
        if (msg.result && msg.result.result) {
          const r = msg.result.result;
          appendLog(consoleList, '< ' + (r.description ?? JSON.stringify(r.value ?? r.type)), 'info');
        } else if (msg.result && msg.result.exceptionDetails) {
          appendLog(consoleList, '✖ ' + msg.result.exceptionDetails.text, 'error');
        }
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.description ?? String(a.value ?? a.type)).join(' ');
        appendLog(consoleList, '[' + msg.params.type + '] ' + text, msg.params.type === 'error' ? 'error' : msg.params.type === 'warning' ? 'warn' : '');
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails || {};
        const frames = (d.stackTrace && d.stackTrace.callFrames || []).map((f) => '  at ' + (f.functionName || '<anonymous>') + ' (' + f.url + ':' + (f.lineNumber + 1) + ':' + (f.columnNumber + 1) + ')');
        appendLog(errorList, [d.text || 'Exception', ...frames].join('\\n'), 'error');
      } else if (msg.method === 'Network.requestWillBeSent') {
        appendLog(netList, '→ ' + msg.params.request.method + ' ' + msg.params.request.url, '');
      } else if (msg.method === 'Network.responseReceived') {
        appendLog(netList, '← ' + msg.params.response.status + ' ' + msg.params.response.url, msg.params.response.status >= 400 ? 'error' : '');
      } else if (msg.method === 'Runtime.bindingCalled' && msg.params.name === '__CHROME_DEVTOOLS_FRONTEND_BINDING__') {
        let parsed;
        try { parsed = JSON.parse(msg.params.payload); } catch { return; }
        if (!parsed || parsed.domain !== 'rozenite') return;
        for (const { iframe } of pluginFrames.values()) {
          try { iframe.contentWindow?.postMessage(parsed.message, location.origin); } catch {}
        }
      }
    };
  }

  async function refreshTargets() {
    try {
      const res = await fetch('/json/list');
      const list = await res.json();
      targetSelect.textContent = '';
      for (const t of list) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.title + ' (' + t.id + ')';
        targetSelect.appendChild(opt);
      }
      const params = new URLSearchParams(location.search);
      const requestedWs = params.get('ws');
      const existing = currentTarget && list.find((t) => t.id === currentTarget.id);
      const chosen = existing || (requestedWs && list.find((t) => t.webSocketDebuggerUrl === requestedWs)) || list[0] || null;
      if (chosen) targetSelect.value = chosen.id;
      if (chosen && (!currentTarget || currentTarget.id !== chosen.id)) {
        connectTarget(chosen);
      }
      targetSelect.onchange = () => {
        const next = list.find((t) => t.id === targetSelect.value);
        if (next) connectTarget(next);
      };
    } catch {}
  }

  reloadBtn.onclick = () => { fetch('/__bake/reload', { method: 'POST' }).catch(() => {}); };
  copyCdpBtn.onclick = () => {
    if (!currentTarget) return;
    navigator.clipboard?.writeText(currentTarget.devtoolsFrontendUrl).then(() => {
      copyCdpBtn.textContent = 'Copied!';
      setTimeout(() => { copyCdpBtn.textContent = 'Copy Chrome DevTools URL'; }, 1200);
    }).catch(() => {});
  };

  selectPanel('console');
  await refreshTargets();
  setInterval(refreshTargets, 3000);
})();
</script>
</body>
</html>`;
}
