import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from 'unconfig';
import { COMPAT } from '../../src/compat.js';
import type { BakeConfig, BakeRegistry, BakeTarget } from '../../src/config.js';
import { type BakePlugin, type BakePluginLogger, type BakePluginOption, resolvePlugins } from '../../src/plugin.ts';
import { displayPath } from './source.ts';
import {
  type CompilerOptions,
  CONFIG_EXTENSIONS,
  CONFIG_FILES,
  CONFIG_NAMES,
  ConfigError,
  type LoadedConfig,
} from './types.ts';
import { validateConfig } from './validate.ts';

/** Node's notes about loading the config itself (type stripping is experimental; a .ts file under a
 *  package.json without "type" is reparsed as ESM): noise in bake's output, about bake's own loading. */
const QUIET = /stripTypeScriptTypes|Type Stripping|MODULE_TYPELESS_PACKAGE_JSON|Reparsing as ES module/;

export async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : `${warning.name} ${warning.message}`;
    const first = rest[0] as { code?: unknown } | undefined;
    const code = typeof first === 'object' && first !== null ? first.code : rest[1];
    if (!QUIET.test(text) && !QUIET.test(String(code ?? ''))) {
      (emit as (...args: unknown[]) => void).call(process, warning, ...rest);
    }
  }) as typeof process.emitWarning;
  try {
    return await run();
  } finally {
    process.emitWarning = emit;
  }
}

/** `import()` a config file; TypeScript without Node's type stripping goes through a stripped copy. */
export async function importConfig(file: string): Promise<unknown> {
  const ts = /\.[cm]?ts$/.exec(file)?.[0];
  if (!ts || process.features.typescript) return quietly(async () => (await import(pathToFileURL(file).href)).default);
  const { stripTypeScriptTypes } = await import('node:module');
  const code = await quietly(async () => stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' }));
  const ext = ts === '.cts' ? '.cjs' : ts === '.mts' ? '.mjs' : '.js';
  const tmp = join(dirname(file), `.${basename(file, ts)}.${process.pid}.tmp${ext}`);
  writeFileSync(tmp, code);
  try {
    return await quietly(async () => (await import(pathToFileURL(tmp).href)).default);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Validate with Octane's own resolver before passing the policy to its Vite plugin. */
export async function validateCompiler(
  compiler: BakeConfig['compiler'],
  file: string,
): Promise<CompilerOptions | undefined> {
  if (compiler === undefined) return undefined;
  try {
    const adapter = createRequire(file).resolve('@bake-native/octane/compiler');
    const { resolveOctaneConfig } = await import(pathToFileURL(adapter).href);
    const {
      compiler: { strong, strongDependencies },
    } = resolveOctaneConfig({ compiler });
    for (const key of Object.keys(compiler)) {
      if (key !== 'strong' && key !== 'strongDependencies')
        throw new Error(`compiler.${key} is unsupported by bake; use compiler.strong or compiler.strongDependencies`);
    }
    return { strong, strongDependencies };
  } catch (cause) {
    throw new ConfigError(`${displayPath(file)}: ${(cause as Error).message}`, { cause });
  }
}

/** Resolve local registry directory paths relative to `dir`, leaving http(s)/file URLs untouched. */
export function normalizeRegistries(
  raw: Record<string, string | BakeRegistry> | undefined,
  dir: string,
): Record<string, string | BakeRegistry> {
  const local = (v: string) => (/^(https?|file):\/\//.test(v) ? v : resolve(dir, v));
  return Object.fromEntries(
    Object.entries(raw ?? {}).map(([k, v]) => [k, typeof v === 'string' ? local(v) : { ...v, url: local(v.url) }]),
  );
}

/** The app's bake.config.* at `root` (only there), validated; null when it has none. */
export async function loadBakeConfig(
  root: string,
  options?: { command?: 'dev' | 'build' },
): Promise<LoadedConfig | null> {
  const command = options?.command ?? 'build';
  const dir = resolve(root);
  const present = CONFIG_FILES.filter((f) => existsSync(join(dir, f)));
  if (present.length > 1)
    throw new ConfigError(
      `two config files, ${present.map((f) => displayPath(join(dir, f))).join(' and ')}: keep one (bake reads only one)`,
    );
  let loaded;
  try {
    loaded = await loadConfig<unknown>({
      cwd: dir,
      // unconfig stops before `stopAt`: the parent keeps the search at the root itself.
      stopAt: dirname(dir) === dir ? undefined : dirname(dir),
      merge: false,
      sources: [
        {
          files: CONFIG_NAMES,
          extensions: [...CONFIG_EXTENSIONS],
          // A missing default export is an error (unconfig skips a file whose parser returns nothing).
          parser: async (file: string) => (await importConfig(file)) ?? { [Symbol.for('bake.missing')]: true },
        },
      ],
    });
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    const file = CONFIG_FILES.map((f) => join(dir, f)).find((f) => existsSync(f)) ?? join(dir, 'bake.config.ts');
    throw new ConfigError(`${displayPath(file)}: cannot load it: ${(e as Error).message}`, { cause: e });
  }
  const file = loaded.sources[0];
  if (!file) return null;
  const value = loaded.config as Record<symbol, unknown> | undefined;
  if (value && typeof value === 'object' && value[Symbol.for('bake.missing')])
    throw new ConfigError(
      `${displayPath(file)}: no default export; write export default defineConfig({ targets: [...] })`,
    );
  // Run BakePlugin.config() hooks before schema validation so plugins can contribute declarative settings.
  let rawConfig: unknown = loaded.config;
  if (rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)) {
    const rawObj = rawConfig as Record<string, unknown>;
    if (Array.isArray(rawObj.plugins) && rawObj.plugins.length > 0) {
      let prePlugins: BakePlugin[];
      try {
        prePlugins = resolvePlugins(rawObj.plugins as BakePluginOption[]);
      } catch (e) {
        throw new ConfigError(`${displayPath(file)}: plugins: ${(e as Error).message}`, { cause: e });
      }
      const { plugins: rawPlugins, ...rest } = rawObj;
      let draft: Record<string, unknown> = { ...rest };
      for (const plugin of prePlugins) {
        if (typeof plugin.apply === 'string' && plugin.apply !== command) continue;
        if (typeof plugin.config !== 'function') continue;
        try {
          const patch = await plugin.config(draft as Omit<BakeConfig, 'plugins'>, { root: dir, command });
          if (patch && typeof patch === 'object') {
            draft = { ...draft, ...(patch as Record<string, unknown>) };
          }
        } catch (e) {
          throw new ConfigError(
            `${displayPath(file)}: plugin "${plugin.name}" config() failed: ${(e as Error).message}`,
            { cause: e },
          );
        }
      }
      rawConfig = { ...draft, plugins: rawPlugins };
    }
  }
  const {
    config,
    targets,
    desktopPackages,
    iosTarget,
    androidTarget,
    permissions,
    androidMinSdk,
    screens,
    prefetchConfig,
    resumable,
    direct,
    css,
    fontSettings,
    notices,
    sourcemap,
    devtools,
    plugins: allPlugins,
    app,
  } = validateConfig(rawConfig, file);
  const plugins = resolvePlugins(allPlugins, { command, targets });
  if (plugins.length > 0) {
    const logger: BakePluginLogger = {
      debug: () => {},
      info: (msg) => console.log(msg),
      warn: (msg) => console.warn(msg),
      error: (msg) => console.error(msg),
    };
    const { plugins: _ignoredPlugins, ...resolvedBase } = config;
    const frozenConfig = Object.freeze({ ...resolvedBase });
    const ctx = {
      root: dir,
      command,
      targets: [...targets] as readonly BakeTarget[],
      runtimeVersion: COMPAT.runtime.version,
      logger,
    };
    for (const plugin of plugins) {
      if (typeof plugin.configResolved !== 'function') continue;
      try {
        await plugin.configResolved(frozenConfig, ctx);
      } catch (e) {
        throw new ConfigError(
          `${displayPath(file)}: plugin "${plugin.name}" configResolved() failed: ${(e as Error).message}`,
          { cause: e },
        );
      }
    }
  }
  const compiler = await validateCompiler(config.compiler, file);
  if (!basename(file).startsWith('bake.config.'))
    console.error(`${displayPath(file)}: rename to ${basename(file).replace(/^(?:octane|oct)\./, 'bake.')}`); // bake-legacy-name
  const registries = normalizeRegistries(config.registries, dir);
  return {
    file,
    name: basename(file),
    targets,
    desktopPackages,
    iosTarget,
    androidTarget,
    permissions,
    androidMinSdk,
    locales: config.locales ?? [],
    intl: config.intl ?? [],
    screens,
    bake: config.bake ?? true,
    prefetch: prefetchConfig.enabled,
    ...(prefetchConfig.tokenRefresh ? { prefetchTokenRefresh: prefetchConfig.tokenRefresh } : {}),
    resumable,
    registries,
    direct,
    css,
    fontSettings,
    notices,
    sourcemap,
    devtools,
    plugins,
    config,
    compiler,
    app,
  };
}
