import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createWebDevServerConfig, createWebDevSession, type WebDevServerSession } from '@bake-native/bundler-vite';
import { decodeMappings, lineStartsOf, originalPosition } from '@bake-native/compiler';
import type { DevOptions } from '../../cli/dev.js';
import {
  type BuildFinding,
  defines,
  failClosed,
  type Preflight,
  throwErrors,
  webAppFindings,
  webPlugins,
} from '../build.ts';
import { forgetRealpaths } from '../build-checks.ts';
import { errorLines, failureResult } from '../build-errors.ts';
import type { DevTiming, EmitFn } from '../dev-native-session.ts';
import {
  buildErrorPayload,
  type DevErrorPayload,
  formatSymbolicatedError,
  symbolicateError,
  type WebFrameResolver,
} from '../dev-symbolicate.ts';
import { svgTextWatchSource } from '../dev-svg-text.ts';
import { createWebDevClientSource } from '../dev-web-client.ts';
import { renderWebWaitingPage } from '../dev-web-waiting.ts';
import type { DevToolsServer } from '../devtools/cdp-server.ts';
import { openFileInEditor } from '../devtools/open-editor.ts';
import { isAllowedDevToolsOrigin } from '../devtools/ws-server.ts';
import { cliRoot, coreRoot } from '../package-root.ts';
import { DEV_FAVICON_URL, withFavicon } from '../web-favicon.ts';
import { publicFolder } from '../web-public-folder.ts';
import type { PendingChange, RoundResult, WebRunner } from './types.ts';
import { filesToCompile, isProjectConfig } from './web-changes.ts';
import {
  buildWebFsAllowList,
  DEV_CLIENT,
  DEV_CLIENT_ID,
  DEV_CLIENT_URL,
  isAllowedOpenEditorRequest,
  normalizeWebBuildErrors,
  normalizeWebSymbolicateRequest,
  openBrowser,
  REACT_REFRESH,
  readLimitedJsonBody,
  realPathOrSelf,
  renderWebDevIndexHtml,
  toProjectRelativePath,
  WEB_ENTRY,
  WEB_MIME_TYPES,
} from './web-helpers.ts';

/**
 * The page's side: React's refresh hook before React loads, then the report of each drawn build.
 * A hot update is drawn once the bundler's client applied every update of the round (React
 * refreshes on a short timer after the last one) and two frames passed.
 */
function devClient(react: boolean, webDevPreamble?: string): string {
  return createWebDevClientSource({ react, reactRefreshUrl: REACT_REFRESH, webDevPreamble }) + svgTextWatchSource();
}

export async function createWebRunner(
  opts: DevOptions,
  emit: EmitFn,
  devtools: DevToolsServer | null = null,
  onError?: (payload: DevErrorPayload) => void,
): Promise<WebRunner> {
  let build = 0; // the last round that passed
  let failure: string[] = []; // the last round's errors, when it failed
  let failurePayload: DevErrorPayload | null = null;
  let failureSeq = 0;
  let devSession: WebDevServerSession | null = null;
  let renderer: string | undefined;
  let plugins: ReturnType<typeof webPlugins> | null = null;
  /** The files saved since the page last got a round (a failed round keeps them). */
  const held = new Set<string>();
  /** Every module is compiled again and the page loads again. */
  let structural = false;
  /** A file came or went, and the imports are not asked again yet. */
  let cameOrWent = false;
  /** One resolver per file change handed to the dev server, settled when it has sent the update. */
  const handled: (() => void)[] = [];
  const waiting = new Map<number, { timing: DevTiming; resolve: (ok: boolean) => void }>();
  const pendingWebEval = new Map<number, { resolve: (r: any) => void; timer: ReturnType<typeof setTimeout> }>();
  let nextWebEvalId = 1;
  let opened = false;
  let noRefreshNotice = false;
  /** The generated entry the page last got. */
  let entry: string | null = null;

  /** Resolve a browser stack frame URL (`src/App.tsx`) through the bundler's module transform source map. */
  const resolveWebFrame: WebFrameResolver = async (urlPath, line, column) => {
    if (!devSession || !urlPath) return null;
    try {
      const mod = await devSession.getModuleByUrl(urlPath);
      const tr = mod?.transformResult;
      const map = tr?.map;
      if (map && typeof map.mappings === 'string' && Array.isArray(map.sources) && typeof tr.code === 'string') {
        const starts = lineStartsOf(tr.code);
        if (line >= 1 && line <= starts.length) {
          const decoded = decodeMappings(map);
          const pos = originalPosition(map, decoded, starts, starts[line - 1] + Math.max(0, column - 1));
          if (pos) {
            const rawSource = pos.source;
            const abs = isAbsolute(rawSource)
              ? rawSource
              : mod.file
                ? resolve(dirname(mod.file), rawSource)
                : resolve(opts.root, rawSource);
            const rel = relative(realPathOrSelf(opts.root), realPathOrSelf(abs)).replaceAll('\\', '/');
            const file = rel.startsWith('..') || isAbsolute(rel) ? rawSource : rel;
            return { file, line: pos.line, column: pos.column + 1, abs };
          }
        }
      }
      if (mod?.file) {
        const rel = relative(realPathOrSelf(opts.root), realPathOrSelf(mod.file)).replaceAll('\\', '/');
        if (!rel.startsWith('..') && !isAbsolute(rel)) {
          return { file: rel, line, column, abs: mod.file };
        }
      }
    } catch {}
    return null;
  };

  devtools?.registerTarget({
    id: 'web',
    title: 'BakeNative (web)',
    description: 'BakeNative web target',
    platform: 'web',
    evaluate(expression) {
      if (!devSession) return Promise.resolve({ exceptionDetails: { text: 'Web dev server is not ready yet' } });
      const id = nextWebEvalId++;
      return new Promise((resolveEval) => {
        const timer = setTimeout(() => {
          pendingWebEval.delete(id);
          resolveEval({ exceptionDetails: { text: 'Evaluation timed out on web page' } });
        }, 5000);
        pendingWebEval.set(id, { resolve: resolveEval, timer });
        devSession!.sendHot('bake:cdp-eval', { id, expression });
      });
    },
  });

  const favicon = opts.webIcon ? DEV_FAVICON_URL : undefined;
  const assetOf = (name: string) => {
    for (const e of plugins?.images.assets.values() ?? []) if (e.file === name) return e;
    return null;
  };

  let port = 0;
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname === '/__bake/build') {
      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ build, failureSeq }));
      return;
    }
    if (url.pathname === '/__bake/open-editor' && req.method === 'POST') {
      if (
        !isAllowedOpenEditorRequest({
          contentType: String(req.headers['content-type'] ?? ''),
          fetchSite: String(req.headers['sec-fetch-site'] ?? ''),
          origin: req.headers.origin,
          port,
        })
      ) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      readLimitedJsonBody(req, res, 16 * 1024, (msg) => {
        if (typeof msg?.file !== 'string' || !msg.file) {
          res.writeHead(400).end();
          return;
        }
        const openedResult = openFileInEditor(
          msg.file,
          typeof msg.line === 'number' ? msg.line : 1,
          typeof msg.column === 'number' ? msg.column : 1,
          opts.root,
        );
        res
          .writeHead(openedResult.ok ? 200 : 400, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          .end(JSON.stringify(openedResult));
      });
      return;
    }
    if (url.pathname === '/__bake/symbolicate' && req.method === 'POST') {
      if (!isAllowedDevToolsOrigin(req.headers.origin)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      readLimitedJsonBody(req, res, 256 * 1024, (msg) => {
        void symbolicateError(normalizeWebSymbolicateRequest(msg, build), null, {
          root: opts.root,
          webResolver: resolveWebFrame,
        })
          .then((payload) => {
            // `hmr`: the page repeats an error of the dev server, which the round's `build` event already has.
            if (payload.kind !== 'hmr')
              emit({
                event: 'error',
                target: 'web',
                kind: payload.kind,
                title: payload.title,
                formatted: formatSymbolicatedError(payload),
                payload,
              });
            devtools?.emitException('web', payload);
            onError?.(payload);
            if (!res.writableEnded) {
              res
                .writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
                .end(JSON.stringify(payload));
            }
          })
          .catch(() => {
            if (!res.writableEnded) res.writeHead(500).end();
          });
      });
      return;
    }
    if (url.pathname === '/__bake/shown' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(204).end();
        let msg;
        try {
          msg = JSON.parse(body);
        } catch {
          return;
        }
        const w = waiting.get(msg.build);
        if (!w) return;
        waiting.delete(msg.build);
        emit({
          event: 'shown',
          target: 'web',
          build: msg.build,
          ms: performance.now() - w.timing.saveAt,
          buildMs: w.timing.buildMs,
          reason: w.timing.reason,
          text: msg.text,
          hmr: msg.hmr === true,
          page: msg.page,
        });
        w.resolve(true);
      });
      return;
    }
    const path = decodeURIComponent(url.pathname);
    // The app icon its pages link (web-favicon.ts); /favicon.ico for a browser that asks anyway,
    // unless the app has that file.
    if (path === DEV_FAVICON_URL || (path === '/favicon.ico' && !(devSession && hasPublicFile('favicon.ico')))) {
      if (!opts.webIcon) return void res.writeHead(204, { 'cache-control': 'no-store' }).end();
      res.writeHead(200, { 'content-type': WEB_MIME_TYPES['.png'], 'cache-control': 'no-store' });
      createReadStream(opts.webIcon)
        .on('error', () => res.destroy())
        .pipe(res);
      return;
    }
    // The images the app's modules name (assets.ts): `bake build` copies them next to the page.
    if (path.startsWith('/assets/')) {
      const asset = assetOf(path.slice('/assets/'.length));
      if (asset) {
        res.writeHead(200, {
          'content-type': WEB_MIME_TYPES[extname(asset.abs).toLowerCase()] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        createReadStream(asset.abs).pipe(res);
        return;
      }
    }
    if (path === '/' || path === '/index.html') {
      const headers = { 'content-type': WEB_MIME_TYPES['.html'], 'cache-control': 'no-store' };
      // Before the first round that passes: a page that loads again once there is one.
      if (!devSession || !build) {
        res
          .writeHead(200, headers)
          .end(withFavicon(renderWebWaitingPage(failurePayload, failure, failureSeq), favicon));
        return;
      }
      const html = renderWebDevIndexHtml(build, favicon, opts.viewportFit);
      devSession.transformIndexHtml('/', html).then(
        (page: string) => res.writeHead(200, headers).end(page),
        (e: any) => res.writeHead(500, { 'content-type': 'text/plain' }).end(String(e?.message ?? e)),
      );
      return;
    }
    if (!devSession) {
      res.writeHead(503).end();
      return;
    }
    devSession.handleMiddleware(req, res, () => res.writeHead(404).end());
  };

  const hasPublicFile = (name: string) => {
    const dir = publicFolder(opts);
    return dir !== false && existsSync(join(dir, name));
  };
  const server = createServer(handle);
  let fellBack = false;
  port = await new Promise<number>((done, fail) => {
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE' || opts.port === 0 || opts.portExplicit) return fail(e);
      fellBack = true;
      server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
    });
    server.listen(opts.port, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });
  const url = `http://localhost:${port}/`;
  if (fellBack) emit({ event: 'notice', message: `web      port ${opts.port} is in use; serving on ${url}` });
  emit({ event: 'serve', target: 'web', url, port });
  if (opts.once && !opts.open)
    emit({ event: 'notice', message: `web      waiting for a browser to open ${url} (or pass --open)` });

  /** The dev server of the app's bundler for `pre`'s renderer (made on the first round). */
  async function devServer(pre: Preflight) {
    if (devSession && renderer === pre.opts.renderer) return;
    if (devSession) await devSession.close();
    devSession = null;
    renderer = pre.opts.renderer;
    const tools = pre.tools;
    const react = Boolean(tools.react);
    if (!tools.createServer) throw new Error("the app's bundler has no dev server (vite.createServer)");
    const web = (plugins = webPlugins({ ...opts, renderer }, pre.gen, tools, 'dev'));
    const refresh = react ? tools.reactRefreshWrapperPlugin : undefined;
    if (react && !refresh && !noRefreshNotice) {
      noRefreshNotice = true;
      emit({
        event: 'notice',
        message:
          "web      React Fast Refresh needs the bundler's refresh wrapper (vite/internal), which this vite does not have: a saved change loads the page again",
      });
    }
    const fsAllow = buildWebFsAllowList(opts.root, [coreRoot, cliRoot, tools.adapter], opts.styles);
    const rawServer = await tools.createServer(
      createWebDevServerConfig({
        root: realPathOrSelf(opts.root),
        publicDir: publicFolder({ ...opts, root: realPathOrSelf(opts.root) }),
        projectRoot: opts.root,
        cacheDir: join(opts.root, '.bake/vite'),
        isReact: react,
        define: defines('web', { ...opts, renderer }),
        plugins: [
          {
            name: 'bake-dev-client',
            resolveId: (id: string) =>
              id === DEV_CLIENT || id === DEV_CLIENT_ID
                ? DEV_CLIENT_ID
                : react && id === REACT_REFRESH
                  ? id
                  : undefined,
            load: (id: string) =>
              id === DEV_CLIENT_ID
                ? devClient(react, devtools?.webDevPreamble())
                : react && id === REACT_REFRESH
                  ? readFileSync(tools.refreshRuntime!, 'utf8')
                  : undefined,
          },
          ...web.plugins,
        ],
        refreshPluginFactory: refresh,
        httpServer: server,
        fsAllow,
        onHotUpdateHandled: () => {
          handled.shift()?.();
        },
      }),
    );
    devSession = createWebDevSession(rawServer);
    devSession.onHot('bake:page', (data: any, client: any) => {
      if (Number(data?.build) < build) client.send({ type: 'full-reload', path: '*' });
    });
    devSession.onHot('bake:cdp-binding', (data: any) => {
      if (typeof data?.name === 'string' && typeof data?.payload === 'string') {
        devtools?.emitBindingCalled('web', data.name, data.payload);
      }
    });
    devSession.onHot('bake:cdp-eval-result', (data: any) => {
      const pending = pendingWebEval.get(Number(data?.id));
      if (!pending) return;
      pendingWebEval.delete(Number(data.id));
      clearTimeout(pending.timer);
      if (data.ok) {
        pending.resolve({
          result: { type: data.type ?? 'undefined', value: data.value, description: data.description },
        });
      } else {
        pending.resolve({ exceptionDetails: { text: String(data.error ?? 'Error'), stack: data.stack } });
      }
    });
  }

  /** Transforms every module the page loads, from its entry. Returns the errors and the modules' ids. */
  async function walk() {
    return devSession!.walkModules([DEV_CLIENT_URL, WEB_ENTRY]);
  }

  function hold(change: PendingChange): void {
    const root = realPathOrSelf(opts.root);
    for (const f of change.files) held.add(resolve(root, f).replaceAll('\\', '/'));
    if (change.structural) cameOrWent = true;
    if (change.reason === 'reload') structural = true;
  }

  const inProject = (file: unknown): string | undefined => toProjectRelativePath(file, realPathOrSelf(opts.root));

  return {
    url,
    isImported(file) {
      return devSession?.isImported(resolve(realPathOrSelf(opts.root), file)) ?? false;
    },
    hold,
    async build(n, change, pre) {
      const t0 = performance.now();
      const rootReal = realPathOrSelf(opts.root);
      hold(change);
      const fail = (lines: string[], errors?: any[]): RoundResult => {
        failure = lines;
        // Send BakeNative's structured source-mapped error payload so <bake-error-overlay>
        // displays the code frame and stack modal without tearing down the page state.
        const payload = buildErrorPayload({
          target: 'web',
          build: n,
          diagnostics: lines,
          errors,
          root: opts.root,
        });
        failurePayload = payload;
        failureSeq++;
        devSession?.sendHot('bake:error', payload);
        return { ok: false, ms: performance.now() - t0, diagnostics: lines, ...(errors?.length ? { errors } : {}) };
      };
      const findings = (found: BuildFinding[]): RoundResult => {
        try {
          throwErrors(found, 'web');
        } catch (e: any) {
          const failed = failureResult(e, 0);
          return fail(failed.diagnostics!, failed.errors);
        }
        return fail([]);
      };
      try {
        const refused = webAppFindings(opts);
        if (refused.length) return findings(refused);
        await devServer(pre);
        const web = plugins!;
        // Files may have come or gone since the last round.
        web.platform.forget();
        forgetRealpaths();
        if ([...held].some((f) => isProjectConfig(inProject(f)))) {
          structural = true;
          web.tsconfig.reload();
        }
        // The generated entry is no watched file: a round that wrote another one (the app gained
        // src/styles.css, a native module's web side) is one the page loads again for.
        const generated = readFileSync(join(pre.gen, 'web-entry.js'), 'utf8');
        if (entry !== null && entry !== generated) structural = true;
        entry = generated;
        for (const file of held) {
          // No module names a public file: the page loads again to show it.
          if (devSession!.updatePublicFile(file)) structural = true;
          // A changed image is another asset (its name has its hash): the modules that name it load again.
          const abs = [...web.images.assets.keys()].find(
            (a) => realPathOrSelf(a).replaceAll('\\', '/') === realPathOrSelf(file).replaceAll('\\', '/'),
          );
          if (abs) {
            web.images.assets.delete(abs);
            structural = true;
          }
          devSession!.onFileChange(file);
          web.imports!.forget(file);
        }
        if (structural) {
          devSession!.invalidateAll();
          web.imports!.forget();
        } else if (cameOrWent) {
          const app = { root: rootReal, imports: web.imports, ledger: web.ledger };
          for (const file of await filesToCompile(devSession!, app, [...held])) {
            devSession!.onFileChange(file);
            held.add(file);
          }
        }
        cameOrWent = false;
        let { errors, ids } = await walk();
        // The default stylesheets are in their layer while one of the app has a layer of its own.
        const baseline = web.baseline!;
        baseline.keep(ids);
        if (!errors.length) {
          const again = baseline
            .stale()
            .map((id) => devSession!.invalidateModuleById(id))
            .filter((inv) => inv.invalidated);
          for (const inv of again) if (inv.file) held.add(inv.file);
          if (again.length) ({ errors, ids } = await walk());
        }
        const found = failClosed(web.ledger!.of(ids), opts.root);
        // A finding says more than the error the bundler stopped at (an import that did not resolve).
        if (found.length) return findings(found);
        if (errors.length) {
          const normalizedErrors = normalizeWebBuildErrors(errors, inProject);
          return fail(errorLines({ errors: normalizedErrors }), normalizedErrors);
        }
      } catch (e: any) {
        return fail(errorLines(e));
      }
      failure = [];
      failurePayload = null;
      return { ok: true, ms: performance.now() - t0 };
    },
    show(timing) {
      build = timing.build;
      for (const [b, w] of waiting) {
        waiting.delete(b);
        w.resolve(false);
      } // a newer build replaced it
      const shown = new Promise<boolean>((done) => waiting.set(build, { timing, resolve: done }));
      return { shown, given: release() };
    },
    reload() {
      devSession?.reload();
    },
    async close() {
      for (const [, p] of pendingWebEval) {
        clearTimeout(p.timer);
        p.resolve({ exceptionDetails: { text: 'Web dev server closed' } });
      }
      pendingWebEval.clear();
      devtools?.unregisterTarget('web');
      for (const [, w] of waiting) w.resolve(false);
      waiting.clear();
      await devSession?.close().catch(() => {});
      server.closeAllConnections?.();
      await new Promise<unknown>((done) => server.close(done));
    },
  };

  /** Hands the files saved since the last round that passed to the dev server, and so to the page. */
  async function release() {
    const session = devSession!;
    session.sendHot('bake:build', { build });
    session.resetHotStats();
    const files = [...held];
    held.clear();
    const all = structural;
    structural = false;
    // The dev server reads its own copy of the project's configuration again when it hears of it. A deleted file that
    // no module imports any more would load the page again.
    const told = files.filter((f) => (all ? isProjectConfig(inProject(f)) : existsSync(f) || session.isImported(f)));
    if (told.length) {
      // The dev server takes each file as its own watcher would have reported it.
      const updates = told.map(
        (file) =>
          new Promise<void>((done) => {
            const timer = setTimeout(done, 5000);
            handled.push(() => {
              clearTimeout(timer);
              done();
            });
            session.emitFileChange(file);
          }),
      );
      await Promise.all(updates);
      handled.length = 0;
    }
    if (all) session.reload();
    const sent = session.getHotStats();
    session.sendHot('bake:released', { build, updates: sent.updates, reload: sent.reload });
    if (opts.open && !opened) {
      opened = true;
      openBrowser(url);
    }
  }
}
