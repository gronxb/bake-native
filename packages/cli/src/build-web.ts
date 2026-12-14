import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { imageAssets } from './assets.ts';
import { webIntl } from './formatjs-web.ts';
import { LOCK_FILE, verifyModules } from './registry.ts';
import { platformFiles, withPlatformFindings } from './platform-files.ts';
import { failClosed, throwErrors, type BuildFinding, webChecks } from './build-checks.ts';
import {
  type BuildTools,
  movedModules,
  pureModules,
  uiScope,
  removedModules,
  nativeSpecModules,
  builtInViews,
  defines,
  tsconfigPathsPlugin,
  appViews,
} from './build-bundle.ts';
import { baselineLayer, devBaselineLayer } from './build-css.ts';
import { noticeSources, writeBundleNotices } from './build-notices.ts';

/**
 * `bake dev` on the web: the findings of the fail-closed plugins, by the module they were found
 * in. A build collects them once; a dev server transforms a module again each time it is saved,
 * so a module's findings are dropped when it loads again (and with them the ones a fixed or
 * deleted file had). `of(ids)` is what the modules the page loads have now.
 */
function findingLedger(collectors: { errors: BuildFinding[] }[]) {
  const found = new Map<string, BuildFinding[]>();
  const clean = (id: string) => id.split('?')[0];
  const settle = (key: string) => {
    for (const c of collectors) {
      if (!c.errors.length) continue;
      const list = found.get(key) ?? [];
      list.push(...c.errors.splice(0));
      found.set(key, list);
    }
  };
  /** Runs `hook`; what the collectors gained belongs to the module `key`. */
  const during = (key: string, hook: () => any) => {
    let result;
    try {
      result = hook();
    } catch (e) {
      settle(key);
      throw e;
    }
    if (typeof result?.then !== 'function') {
      settle(key);
      return result;
    }
    return result.finally(() => settle(key));
  };
  return {
    of(ids: Iterable<string>): BuildFinding[] {
      const out: BuildFinding[] = [];
      for (const id of ids) out.push(...(found.get(clean(id)) ?? []));
      return out;
    },
    /** First in the plugin list: a module that loads again starts with no findings. */
    reset: {
      name: 'bake-finding-ledger',
      enforce: 'pre',
      load(id: string) {
        found.delete(clean(id));
        return null;
      },
    },
    /** `plugin` with its resolveId, load and transform hooks attributed (an import's finding to its importer). */
    wrap<T extends Record<string, any> | null | undefined | false>(plugin: T): T {
      if (!plugin) return plugin;
      const out: Record<string, any> = { ...plugin };
      for (const name of ['resolveId', 'load', 'transform'] as const) {
        const hook = plugin[name];
        if (typeof hook === 'function') {
          out[name] = function (this: any, ...args: any[]) {
            const key = clean(name === 'resolveId' ? (args[1] ?? args[0]) : name === 'load' ? args[0] : args[1]);
            return during(key, () => hook.apply(this, args));
          };
        } else if (hook && typeof hook === 'object' && typeof hook.handler === 'function') {
          const fn = hook.handler;
          out[name] = {
            ...hook,
            handler(this: any, ...args: any[]) {
              const key = clean(name === 'resolveId' ? (args[1] ?? args[0]) : name === 'load' ? args[0] : args[1]);
              return during(key, () => fn.apply(this, args));
            },
          };
        }
      }
      return out as T;
    },
  };
}

/**
 * The web target's plugins and what they collect, for `bake build` (`mode: 'build'`) and for the
 * dev server of `bake dev` (`'dev'`: Octane compiles with HMR, the checks that read the built
 * chunks are left to `bake build`, and findings are kept by module, `ledger`).
 */
export function webPlugins(
  opts: Record<string, any>,
  gen: string,
  { octane, parseAst, react, compiler: rendererCompiler, adapter, postcss }: BuildTools,
  mode: 'build' | 'dev',
) {
  const dev = mode === 'dev';
  const images = imageAssets(opts.root, 'web');
  const checks = dev ? null : webChecks(opts.root, join(opts.out, 'web'), parseAst);
  const moved = movedModules(opts.root);
  const ui = uiScope(opts.root);
  const removed = removedModules(opts.root);
  // The generated HTML lives in .bake, but Strong policy applies to the app's own sources.
  const compiler = octane?.({ ...opts.compiler, hmr: dev });
  if (compiler) {
    const configResolved = compiler.configResolved;
    compiler.configResolved = function (this: any, config: any) {
      return configResolved.call(this, { ...config, root: opts.root });
    };
  }
  const jsx = react?.reactChecks(opts.root, 'web', appViews(opts.root));
  const sources = noticeSources(gen);
  // Screen.web.tsx before Screen.tsx (platform-files.ts).
  // Disable FS caches on persistent Vite dev servers so created/deleted platform overrides take effect.
  const platform = platformFiles(opts.root, 'web', { cache: !dev });
  const baseline = dev ? devBaselineLayer(postcss) : null;
  const ledger = dev ? findingLedger([platform, removed, moved, ui, images]) : null;
  const own = <T extends Record<string, any> | null | undefined | false>(plugin: T): T =>
    ledger ? ledger.wrap(plugin) : plugin;
  const plugins = [
    ...(ledger ? [ledger.reset] : []),
    tsconfigPathsPlugin(opts.root),
    own(platform.plugin),
    nativeSpecModules(opts.root, { dev }),
    own(removed.plugin),
    own(moved.plugin),
    own(ui.plugin),
    own(images.plugin),
    pureModules(adapter),
    ...(baseline ? [baseline.plugin] : baselineLayer(postcss)),
    ...(octane && rendererCompiler?.lowerViews ? [builtInViews('web', rendererCompiler.lowerViews)] : []),
    compiler,
    ...(opts.locales?.length ? [webIntl(opts.locales, parseAst, opts.root)] : []),
    // Its findings come from the built chunks (generateBundle): `bake build` reports them.
    jsx?.plugin,
    checks?.plugin,
    ...(dev ? [] : [sources.plugin]),
  ];
  return { plugins, images, checks, moved, ui, removed, jsx, sources, platform, baseline, ledger };
}

/** The app's modules fail closed on the web too (a deleted locked file, an unresolved conflict). */
export function webModuleFindings(root: string): BuildFinding[] {
  return verifyModules(root).errors.map((message: string) => ({
    file: LOCK_FILE,
    line: 1,
    column: 1,
    id: 'app-module',
    message,
  }));
}

export async function buildWeb(opts: Record<string, any>, gen: string, tools: BuildTools) {
  const { build, react } = tools;
  const outDir = join(opts.out, 'web');
  throwErrors(webModuleFindings(opts.root), 'web');
  rmSync(outDir, { recursive: true, force: true });
  const { plugins, images, moved, ui, removed, jsx, sources, platform, ...web } = webPlugins(opts, gen, tools, 'build');
  const checks = web.checks!;
  await withPlatformFindings(
    platform,
    (found: BuildFinding[]) => throwErrors(failClosed(found, opts.root), 'web'),
    () =>
      ui.guard('web', () =>
        build({
          root: gen,
          base: './',
          configFile: false,
          resolve: { dedupe: react ? ['react', 'react-dom'] : ['octane'] },
          ...(react && { oxc: { jsx: { runtime: 'automatic', development: false } } }),
          logLevel: 'silent',
          plugins,
          define: defines('web', opts),
          build: {
            outDir,
            emptyOutDir: true,
            target: 'es2022',
            reportCompressedSize: false,
            sourcemap: opts.sourcemap === false ? false : 'hidden',
            assetsInlineLimit: (file: string) => (/\.(ttf|otf|woff2?)$/i.test(file) ? false : undefined),
          },
        }),
      ),
  );
  const failed = [
    ...checks.moduleErrors,
    ...failClosed(
      [...platform.errors, ...removed.errors, ...moved.errors, ...ui.errors, ...checks.errors, ...(jsx?.errors ?? [])],
      opts.root,
    ),
  ];
  if (failed.length) rmSync(outDir, { recursive: true, force: true });
  throwErrors(failed, 'web');
  throwErrors(images.errors, 'web');
  images.emit(outDir);
  // The third-party notices of what the build put into outDir (written after every check passed:
  // a failed build removes outDir).
  const notices = writeBundleNotices(
    opts,
    outDir,
    'web build',
    sources.chunks.join(', ') || 'the JavaScript bundle',
    sources.ids,
  );
  return {
    dir: outDir,
    entry: join(outDir, 'index.html'),
    ...(notices.warnings.length ? { warnings: notices.warnings } : {}),
  };
}
