import { existsSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import type { InlineConfig } from 'vite';
import type { DevModuleWalkResult, HotSendStats, WebDevServerParams, WebDevServerSession } from './types.ts';

const REACT_PREBUNDLE_DEPS = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'];

/** Normalizes a Vite dev server module URL (unwrapping `/@id/` virtual prefixes). */
export function normalizeDevModuleUrl(requested: string): string {
  return requested.startsWith('/@id/') ? requested.slice('/@id/'.length).replace('__x00__', '\0') : requested;
}

/**
 * Whether the page loads `edge`, an imported module of the module with this transformed `code`.
 * A plugin's watch file (`addWatchFile`) is an imported module to Vite too, such as the
 * `package.json` a compiler read for a source file. Nothing requests it, and it can lie where
 * the server may not read. Vite writes the URL of every real import into the code.
 */
export function isLoadedEdge(code: string, edge: { type?: string; url: string }): boolean {
  if (edge.type === 'asset') return false;
  const virtual = !edge.url.startsWith('/') || edge.url.startsWith('/@id/');
  return virtual || code.includes(edge.url.split('?', 1)[0]!);
}

/** Pure Vite configuration builder for BakeNative's middleware-mode web dev server. */
export function createWebDevServerConfig(params: WebDevServerParams): InlineConfig {
  const hasRefresh = Boolean(params.isReact && params.refreshPluginFactory);
  const refreshPlugins =
    params.isReact && params.refreshPluginFactory
      ? [
          params.refreshPluginFactory({
            cwd: params.projectRoot,
            include: [/\.[tj]sx?(?:$|\?)/],
            exclude: [/\/node_modules\//],
            jsxImportSource: 'react',
            reactRefreshHost: '',
          }),
        ]
      : [];

  return {
    root: params.root,
    publicDir: params.publicDir,
    base: '/',
    configFile: false,
    envDir: false,
    appType: 'custom',
    mode: 'development',
    cacheDir: params.cacheDir,
    logLevel: 'silent',
    clearScreen: false,
    resolve: { dedupe: params.isReact ? ['react', 'react-dom'] : ['octane'] },
    define: { ...params.define, 'process.env.NODE_ENV': '"development"' },
    ...(params.isReact && {
      oxc: {
        jsx: { runtime: 'automatic', development: true, refresh: hasRefresh },
        jsxRefreshInclude: [/\.[tj]sx?$/],
        jsxRefreshExclude: [/\/node_modules\//],
      },
    }),
    plugins: [...params.plugins, ...refreshPlugins],
    optimizeDeps: {
      entries: ['.bake/web-entry.js'],
      include: params.isReact ? [...REACT_PREBUNDLE_DEPS] : [],
      rolldownOptions: { transform: { define: { 'process.env.NODE_ENV': '"development"' } } },
    },
    server: {
      middlewareMode: true,
      // `bake dev` watches the project itself and hands the dev server only rounds that pass.
      watch: null,
      hmr: { server: params.httpServer },
      fs: {
        allow: params.fsAllow,
      },
      hotUpdateEnvironments: async (devServer: any, hmr: (environment: any) => Promise<void>) => {
        try {
          await hmr(devServer.environments.client);
        } finally {
          params.onHotUpdateHandled();
        }
      },
    },
  };
}

/**
 * Wraps a raw Vite dev server instance in a bundler-oriented session API so the CLI
 * does not reach into `vite.environments.client` or `vite.watcher` internals directly.
 */
export function createWebDevSession(server: any): WebDevServerSession {
  let stats: HotSendStats = { updates: 0, reload: false };
  const clientEnv = () => server.environments.client;
  const hot = clientEnv().hot;
  const rawSend = hot.send.bind(hot);

  hot.send = (...args: any[]) => {
    const payload = args[0];
    if (payload?.type === 'update') stats.updates++;
    else if (payload?.type === 'full-reload') stats.reload = true;
    return rawSend(...args);
  };

  return {
    transformIndexHtml(url, html) {
      return server.transformIndexHtml(url, html);
    },
    handleMiddleware(req, res, next) {
      server.middlewares(req, res, next);
    },
    transformModule(url) {
      return clientEnv().transformRequest(url);
    },
    getModuleByUrl(url) {
      return clientEnv().moduleGraph.getModuleByUrl(url);
    },
    async walkModules(entryUrls): Promise<DevModuleWalkResult> {
      const env = clientEnv();
      const seen = new Map<string, { id: string | null; loads: string[] }>();
      const errors: any[] = [];
      const visit = async (requested: string): Promise<void> => {
        const moduleUrl = normalizeDevModuleUrl(requested);
        if (seen.has(moduleUrl)) return;
        const node = { id: null as string | null, loads: [] as string[] };
        seen.set(moduleUrl, node);
        let code: string;
        try {
          code = (await env.transformRequest(moduleUrl))?.code ?? '';
        } catch (e) {
          errors.push(e);
          return;
        }
        const mod = await env.moduleGraph.getModuleByUrl(moduleUrl);
        if (!mod) return;
        node.id = mod.id;
        const loaded = [...mod.importedModules].filter((m: any) => isLoadedEdge(code, m));
        node.loads = loaded.map((m: any) => normalizeDevModuleUrl(m.url));
        await Promise.all(node.loads.map(visit));
      };
      for (const entryUrl of entryUrls) {
        await visit(entryUrl);
      }
      // A module runs after the ones it imports: the order its stylesheets come in.
      const ids = new Set<string>();
      const done = new Set<string>();
      const list = (moduleUrl: string): void => {
        const node = seen.get(moduleUrl);
        if (!node || done.has(moduleUrl)) return;
        done.add(moduleUrl);
        node.loads.forEach(list);
        if (node.id) ids.add(node.id);
      };
      for (const entryUrl of entryUrls) list(normalizeDevModuleUrl(entryUrl));
      return { errors, ids };
    },
    onFileChange(file) {
      clientEnv().moduleGraph.onFileChange(file);
    },
    invalidateAll() {
      clientEnv().moduleGraph.invalidateAll();
    },
    invalidateModuleById(id) {
      const env = clientEnv();
      const mod = env.moduleGraph.getModuleById(id);
      if (!mod) return { invalidated: false };
      env.moduleGraph.invalidateModule(mod);
      return { invalidated: true, ...(mod.file ? { file: mod.file } : {}) };
    },
    sendHot(eventOrPayload, data) {
      if (data === undefined) clientEnv().hot.send(eventOrPayload);
      else clientEnv().hot.send(eventOrPayload, data);
    },
    onHot(event, listener) {
      clientEnv().hot.on(event, listener);
    },
    resetHotStats() {
      stats = { updates: 0, reload: false };
    },
    getHotStats() {
      return { ...stats };
    },
    emitFileChange(file) {
      server.watcher.emit('change', file);
    },
    updatePublicFile(file) {
      const { publicDir } = server.config;
      if (!publicDir || !normalize(file).startsWith(join(publicDir, sep))) return false;
      server.watcher.emit(existsSync(file) ? 'add' : 'unlink', file);
      return true;
    },
    reload() {
      const env = clientEnv();
      env.moduleGraph.invalidateAll();
      env.hot.send({ type: 'full-reload', path: '*' });
    },
    async close() {
      await server.close();
    },
  };
}
