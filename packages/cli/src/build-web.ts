import { rmSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { buildWebBundle, createFindingLedger } from '@bake-native/bundler-vite';
import { imageAssets } from './assets.ts';
import { htmlSourceIssues, webIntl } from '@bake-native/compiler';
import { LOCK_FILE, verifyModules } from '@bake-native/codegen';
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
import { injectWebPrefetch } from './build-web-prefetch.ts';
import { toBundlerPlugins } from './plugin.ts';

/** Run only for bake check, before the renderers introduce their own browser markup. */
function sharedHtml(root: string, errors: BuildFinding[], intrinsic?: (opening: any) => string | undefined) {
  return {
    name: 'bake-shared-html',
    enforce: 'pre',
    transform: {
      order: 'pre',
      filter: { id: /\.(?:[jt]sx|tsrx)$/ },
      handler(code: string, id: string) {
        if (id.startsWith('\0')) return;
        const file = relative(root, id).replaceAll('\\', '/');
        if (isAbsolute(file) || /^(?:\.\.\/|\.bake\/)|(?:^|\/)node_modules\//.test(file)) return;
        errors.push(...htmlSourceIssues(file, code, file.endsWith('.tsrx') ? intrinsic : undefined));
      },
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
  const checks = dev ? null : webChecks(opts.root, join(opts.out, 'web'), parseAst, opts.sourcemap !== false);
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
  const ledger = dev ? createFindingLedger<BuildFinding>([platform, removed, moved, ui, images]) : null;
  const own = <T extends Record<string, any> | null | undefined | false>(plugin: T): T =>
    ledger ? ledger.wrap(plugin) : plugin;
  const plugins = [
    ...(ledger ? [ledger.reset] : []),
    tsconfigPathsPlugin(opts.root),
    own(platform.plugin),
    ...(opts.checkOnly && checks ? [sharedHtml(opts.root, checks.errors, rendererCompiler?.intrinsicComponent)] : []),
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
    ...(Array.isArray(opts.plugins) && opts.plugins.length ? toBundlerPlugins(opts.plugins) : []),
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
        buildWebBundle(build, {
          root: gen,
          outDir,
          isReact: Boolean(react),
          // Always hidden: the checks position findings through the maps (`sourcemap: false` drops them).
          sourcemap: 'hidden',
          plugins,
          define: defines('web', opts),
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
  const webPrefetch = await injectWebPrefetch(opts, gen, tools, outDir);
  // The third-party notices of what the build put into outDir (written after every check passed:
  // a failed build removes outDir).
  const notices = writeBundleNotices(
    opts,
    outDir,
    'web build',
    sources.chunks.join(', ') || 'the JavaScript bundle',
    sources.ids,
  );
  const allWarnings = [...(notices.warnings ?? []), ...webPrefetch.warnings];
  return {
    dir: outDir,
    entry: join(outDir, 'index.html'),
    ...(allWarnings.length ? { warnings: allWarnings } : {}),
  };
}
