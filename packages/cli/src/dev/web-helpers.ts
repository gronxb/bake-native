import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { withFavicon } from '../web-favicon.ts';
import { WEB_PAGE_STYLE } from '../web-page-style.ts';

export const WEB_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
};

export const WEB_ENTRY = '/.bake/web-entry.js';
/** The page's side of bake dev, a module of the dev server. */
export const DEV_CLIENT = 'bake:dev-client';
export const DEV_CLIENT_ID = '\0' + DEV_CLIENT;
export const DEV_CLIENT_URL = '/@id/__x00__' + DEV_CLIENT;
/** Where the bundler's React refresh wrapper imports the refresh runtime from. */
export const REACT_REFRESH = '/@react-refresh';

export interface OpenBrowserDeps {
  platform?: NodeJS.Platform;
  spawnProcess?: (cmd: string, args: string[]) => void;
}

export function realPathOrSelf(path: string, realpath: (p: string) => string = realpathSync.native): string {
  try {
    return realpath(path);
  } catch {
    return path;
  }
}

/** Converts an absolute file path inside the project root into a `/` relative path; leaves external or relative paths intact. */
export function toProjectRelativePath(
  file: unknown,
  rootReal: string,
  resolveReal: (path: string) => string = realPathOrSelf,
): string | undefined {
  if (typeof file !== 'string' || !file) return undefined;
  const clean = file.split('?')[0];
  if (!isAbsolute(clean)) return clean;
  const rel = relative(rootReal, resolveReal(clean));
  return rel.startsWith('..') || isAbsolute(rel) ? clean : rel.replaceAll('\\', '/');
}

/**
 * Guards `/__bake/open-editor` against CSRF: requires `application/json`, rejects `cross-site` fetches,
 * and restricts `Origin` strictly to this dev server's own loopback origins and port.
 */
export function isAllowedOpenEditorRequest(input: {
  contentType: string;
  fetchSite: string;
  origin: string | undefined;
  port: number;
}): boolean {
  const contentType = input.contentType.toLowerCase();
  const fetchSite = input.fetchSite.toLowerCase();
  const ownOrigins = new Set([
    `http://localhost:${input.port}`,
    `http://127.0.0.1:${input.port}`,
    `http://[::1]:${input.port}`,
  ]);
  return (
    contentType.startsWith('application/json') &&
    fetchSite !== 'cross-site' &&
    (input.origin === undefined || ownOrigins.has(input.origin))
  );
}

/** Normalizes an incoming `/__bake/symbolicate` JSON body into `symbolicateError` input. */
export function normalizeWebSymbolicateRequest(
  msg: any,
  fallbackBuild: number,
): {
  kind: 'hmr' | 'unhandledRejection' | 'build' | 'runtime';
  name?: string;
  message: string;
  stack: string;
  target: 'web';
  build?: number;
} {
  return {
    kind: msg?.kind === 'hmr' || msg?.kind === 'unhandledRejection' || msg?.kind === 'build' ? msg.kind : 'runtime',
    name: typeof msg?.name === 'string' ? msg.name : undefined,
    message: String(msg?.message ?? 'Unknown error'),
    stack: typeof msg?.stack === 'string' ? msg.stack : '',
    target: 'web',
    build: typeof msg?.build === 'number' ? msg.build : fallbackBuild || undefined,
  };
}

/** Normalizes bundler transform errors so file paths are project-relative. */
export function normalizeWebBuildErrors(errors: readonly any[], inProject: (file: unknown) => string | undefined) {
  return errors.map((e) => ({
    message: String(e?.message ?? e),
    name: typeof e?.name === 'string' ? e.name : undefined,
    code: typeof e?.code === 'string' ? e.code : undefined,
    pluginCode: typeof e?.pluginCode === 'string' ? e.pluginCode : undefined,
    help: typeof e?.help === 'string' ? e.help : undefined,
    hint: typeof e?.hint === 'string' ? e.hint : undefined,
    id: inProject(e?.id ?? e?.loc?.file),
    loc: e?.loc && { ...e.loc, file: inProject(e.loc.file) },
  }));
}

/** Builds the deduplicated `server.fs.allow` list including realpaths for symlinks/worktrees. */
export function buildWebFsAllowList(
  root: string,
  packageDirs: readonly (string | null | undefined)[],
  styles: readonly string[] | undefined,
  resolveReal: (path: string) => string = realPathOrSelf,
): string[] {
  const packages = packageDirs.filter((p): p is string => Boolean(p));
  return [
    ...new Set(
      [
        root,
        join(root, 'node_modules'),
        ...packages,
        ...(styles ?? []).filter((s) => isAbsolute(s)).map((s) => dirname(s)),
      ].flatMap((p) => [p, resolveReal(p)]),
    ),
  ];
}

/** Renders the HTML shell for a passing web dev build. */
export function renderWebDevIndexHtml(build: number, favicon: string | undefined): string {
  return withFavicon(
    `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${WEB_PAGE_STYLE}<script>window.__bakeBuild = ${build};</script><script type="module" src="${DEV_CLIENT_URL}"></script></head>
<body><div id="root"></div><script type="module" src="${WEB_ENTRY}"></script></body></html>
`,
    favicon,
  );
}

/** Computes the OS command and arguments to open `url` in the default browser. */
export function openBrowserCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'win32') return ['cmd', ['/c', 'start', '""', url]];
  if (platform === 'darwin') return ['open', [url]];
  return ['xdg-open', [url]];
}

export function openBrowser(url: string, deps: OpenBrowserDeps = {}): void {
  const [cmd, args] = openBrowserCommand(url, deps.platform);
  if (deps.spawnProcess) {
    deps.spawnProcess(cmd, args);
    return;
  }
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
}

/** Reads a size-bounded JSON request body, responding with 413 on overflow and 400 on malformed JSON. */
export function readLimitedJsonBody(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes: number,
  onParsed: (msg: any) => void,
): void {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let tooLarge = false;
  req.on('data', (c: Buffer | string) => {
    if (tooLarge) return;
    const buf = typeof c === 'string' ? Buffer.from(c, 'utf8') : c;
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      tooLarge = true;
      res.writeHead(413).end('Payload Too Large');
      req.destroy();
      return;
    }
    chunks.push(buf);
  });
  req.on('end', () => {
    if (tooLarge) return;
    let msg: any;
    try {
      msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400).end();
      return;
    }
    onParsed(msg);
  });
}
