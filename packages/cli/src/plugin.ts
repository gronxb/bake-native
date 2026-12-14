// Bundler-agnostic plugin lifecycle & DevTools extension registry for `bake.config.ts`.
// Combines Unplugin's `enforce`/`apply`/module hooks, Rollipop's `config`/`configResolved`,
// and Lynx/Rsbuild's imperative `api` registration model while keeping core & CLI vendor-neutral.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BakeConfig, BakeTarget } from './config.ts';

export type BakePluginApply = 'dev' | 'build';
export type BakePluginOrder = 'pre' | 'post';

/** A single plugin, nested plugin array, or falsy conditional (`cond && pluginFoo()`). */
export type BakePluginOption = BakePlugin | readonly BakePluginOption[] | null | undefined | false;

export interface BakePluginLogger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface BakePluginContext {
  readonly root: string;
  readonly command: 'dev' | 'build';
  readonly targets: readonly BakeTarget[];
  readonly runtimeVersion: string;
  readonly logger: BakePluginLogger;
}

export type BakeDevToolsMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  search: string,
) => boolean;

/** Imperative API exposed to `BakePlugin.configureDevTools(api, ctx)` during `bake dev`. */
export interface BakeDevToolsApi {
  /** Loopback base URL of the DevTools HTTP/CDP server (e.g. `http://127.0.0.1:8097`). */
  readonly baseUrl: string;
  /** Mount path of the Chromium DevTools frontend (default `'/devtools'`). */
  readonly mountPath: string;
  /** Register an HTTP handler on the DevTools server. Return `true` when the request was handled. */
  addMiddleware(handler: BakeDevToolsMiddleware): void;
  /** Register a JS snippet served inside `/devtools/embedder-static/embedderScript.js`. */
  addEmbedderScript(script: string | (() => string)): void;
  /** Register a dev-only JS preamble injected into native dev bundles (never included in `bake build`). */
  addNativeDevPreamble(preamble: string | (() => string)): void;
  /** Register a dev-only JS preamble injected into web dev bundles (never included in `bake build`). */
  addWebDevPreamble(preamble: string | (() => string)): void;
  /** Keep matching dev-only modules out of Fast Refresh / bake traps. */
  addDevOnlyModulePattern(pattern: RegExp): void;
  /** Register a teardown hook invoked when the DevTools server shuts down. */
  onClose(cleanup: () => void | Promise<void>): void;
}

export type BakeHookResult<T> = T | Promise<T>;

/** Bundler-agnostic plugin interface for `bake.config.ts` (`plugins: [...]`). */
export interface BakePlugin {
  /** Unique plugin identifier (e.g. `'bake:plugin-rozenite'`). */
  readonly name: string;
  /** Execution order relative to normal plugins (`'pre'` runs first, `'post'` runs last). */
  readonly enforce?: BakePluginOrder;
  /** Limit plugin execution to `'dev'`, `'build'`, or a predicate on command & targets. */
  readonly apply?:
    | BakePluginApply
    | ((env: { command: 'dev' | 'build'; targets: readonly BakeTarget[] }) => boolean);

  /** Transform or return partial BakeConfig prior to validation. */
  config?(
    config: Omit<BakeConfig, 'plugins'>,
    ctx: Pick<BakePluginContext, 'root' | 'command'>,
  ): BakeHookResult<Omit<BakeConfig, 'plugins'> | null | void>;

  /** Inspect the resolved BakeConfig after validation. */
  configResolved?(config: Readonly<Omit<BakeConfig, 'plugins'>>, ctx: BakePluginContext): BakeHookResult<void>;

  /** Extend the `bake dev` DevTools server, browser frontend, and dev-only runtime preambles. */
  configureDevTools?(api: BakeDevToolsApi, ctx: BakePluginContext): BakeHookResult<void>;

  /** Optional bundler-neutral module resolution hook. */
  resolveId?(
    source: string,
    importer: string | undefined,
  ): BakeHookResult<string | { id: string; external?: boolean } | null | void>;

  /** Optional bundler-neutral module load hook. */
  load?(id: string): BakeHookResult<string | { code: string; map?: any } | null | void>;

  /** Optional bundler-neutral module transform hook. */
  transform?(code: string, id: string): BakeHookResult<string | { code: string; map?: any } | null | void>;
}

/** Flatten nested `BakePluginOption` arrays, drop falsy entries, filter by `apply`, and sort by `enforce`. */
export function resolvePlugins(
  raw: readonly BakePluginOption[] | undefined,
  env?: { command: 'dev' | 'build'; targets: readonly BakeTarget[] },
): BakePlugin[] {
  const flat: BakePlugin[] = [];
  const visit = (item: BakePluginOption) => {
    if (!item) return;
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    const plugin = item as BakePlugin;
    if (typeof plugin !== 'object' || typeof plugin.name !== 'string' || !plugin.name.trim()) {
      throw new Error('Every entry in bake.config.ts `plugins` must be a BakePlugin object with a non-empty `name`.');
    }
    if (env && plugin.apply !== undefined) {
      if (typeof plugin.apply === 'function') {
        if (!plugin.apply(env)) return;
      } else if (plugin.apply !== env.command) {
        return;
      }
    }
    flat.push(plugin);
  };
  if (raw) {
    for (const item of raw) visit(item);
  }
  const pre: BakePlugin[] = [];
  const normal: BakePlugin[] = [];
  const post: BakePlugin[] = [];
  for (const p of flat) {
    if (p.enforce === 'pre') pre.push(p);
    else if (p.enforce === 'post') post.push(p);
    else normal.push(p);
  }
  return [...pre, ...normal, ...post];
}

export interface DevToolsPluginRegistry {
  readonly api: BakeDevToolsApi;
  readonly pluginNames: readonly string[];
  handleRequest(req: IncomingMessage, res: ServerResponse, pathname: string, search: string): boolean;
  renderEmbedderScript(): string;
  renderNativeDevPreamble(): string;
  renderWebDevPreamble(): string;
  devOnlyModulePatterns(): readonly RegExp[];
  dispose(): Promise<void>;
}

/** Create the vendor-neutral registry that collects extensions from `BakePlugin.configureDevTools()`. */
export function createDevToolsPluginRegistry(options: {
  getBaseUrl: () => string;
  mountPath?: string;
}): DevToolsPluginRegistry {
  const mountPath = options.mountPath ?? '/devtools';
  const middlewares: BakeDevToolsMiddleware[] = [];
  const embedderScripts: (string | (() => string))[] = [];
  const nativePreambles: (string | (() => string))[] = [];
  const webPreambles: (string | (() => string))[] = [];
  const devOnlyPatterns: RegExp[] = [];
  const cleanups: (() => void | Promise<void>)[] = [];
  const pluginNames: string[] = [];

  const api: BakeDevToolsApi = {
    get baseUrl() {
      return options.getBaseUrl();
    },
    mountPath,
    addMiddleware(handler) {
      middlewares.push(handler);
    },
    addEmbedderScript(script) {
      embedderScripts.push(script);
    },
    addNativeDevPreamble(preamble) {
      nativePreambles.push(preamble);
    },
    addWebDevPreamble(preamble) {
      webPreambles.push(preamble);
    },
    addDevOnlyModulePattern(pattern) {
      devOnlyPatterns.push(pattern);
    },
    onClose(cleanup) {
      cleanups.push(cleanup);
    },
  };

  const evalScripts = (list: (string | (() => string))[]): string =>
    list
      .map((entry) => (typeof entry === 'function' ? entry() : entry))
      .filter((s) => typeof s === 'string' && s.trim().length > 0)
      .join('\n;\n');

  return {
    api,
    pluginNames,
    handleRequest(req, res, pathname, search) {
      for (const mw of middlewares) {
        if (mw(req, res, pathname, search)) return true;
      }
      return false;
    },
    renderEmbedderScript() {
      return evalScripts(embedderScripts);
    },
    renderNativeDevPreamble() {
      return evalScripts(nativePreambles);
    },
    renderWebDevPreamble() {
      return evalScripts(webPreambles);
    },
    devOnlyModulePatterns() {
      return devOnlyPatterns;
    },
    async dispose() {
      await Promise.allSettled(cleanups.map((fn) => fn()));
    },
  };
}

/** Convert BakePlugin module hooks (`resolveId`/`load`/`transform`) to generic Vite/Rolldown plugins. */
export function toBundlerPlugins(plugins: readonly BakePlugin[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const p of plugins) {
    if (!p.resolveId && !p.load && !p.transform) continue;
    out.push({
      name: p.name,
      ...(p.enforce ? { enforce: p.enforce } : {}),
      ...(p.resolveId ? { resolveId: p.resolveId.bind(p) } : {}),
      ...(p.load ? { load: p.load.bind(p) } : {}),
      ...(p.transform ? { transform: p.transform.bind(p) } : {}),
    });
  }
  return out;
}
