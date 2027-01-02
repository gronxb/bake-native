import { appSourcePath, refuseInto } from './app-source.ts';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildWebBundle, createFindingLedger, createImportLedger, normalizeBuildOutputs } from '@bake-native/bundler-vite';
import { imageAssets } from './assets.ts';
import { htmlSourceIssues, markSource, markupIssues, parseSync, refineLine, webIntl } from '@bake-native/compiler';
import { LOCK_FILE, verifyModules } from '@bake-native/codegen';
import { platformFiles, withPlatformFindings } from './platform-files.ts';
import { sourcePosition, failClosed, throwErrors, throwFindings, type BuildFinding, webChecks } from './build-checks.ts';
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
import { checkStyles } from './css-check.ts';
import { nativePlan } from './toolchain.js';
import { cssSources, baselineLayer, devBaselineLayer, webPlans } from './build-css.ts';
import { noticeSources, writeBundleNotices } from './build-notices.ts';
import { injectWebPrefetch } from './build-web-prefetch.ts';
import { toBundlerPlugins } from './plugin.ts';
import { realPathOrSelf } from './dev/web-helpers.ts';
import { isWebModule, webModules } from './web-modules.ts';
import { publicFolder, publicFolderFindings } from './web-public-folder.ts';

const placeOf = ({ id, file, line, column }: BuildFinding) => `${id} ${file}:${line}:${column}`;

/** Check shared sources before the renderers introduce their own browser markup. */
function sharedHtml(root: string, errors: BuildFinding[], templates: Map<string, string>, intrinsic?: (opening: any) => string | undefined) {
  return {
    name: 'bake-shared-html',
    enforce: 'pre',
    transform: {
      order: 'pre',
      filter: { id: /\.(?:[jt]sx|tsrx)$/ },
      handler(code: string, id: string) {
        const file = appSourcePath(root, id);
        if (!file) return;
        if (file.endsWith('.tsrx')) templates.set(id, code);
        errors.push(...htmlSourceIssues(file, code, intrinsic));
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
  { octane, parseAst, react, compiler: rendererCompiler, adapter, adapterStyles = [], postcss, compile }: BuildTools,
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
  const refused: BuildFinding[] | undefined = dev ? undefined : [];
  const styles = cssSources(opts.root, adapterStyles, true, refused);
  const templates = new Map<string, string>();
  const native = compile && nativePlan(compile);
  const page = compile && ((code: string, id: string) => compile(code, id, { mode: 'client', hmr: false }));
  const support = {
    name: 'bake-web-support',
    generateBundle: {
      order: 'post',
      handler(this: { getFileName(ref: string): string }, _: unknown, bundle: Record<string, any>) {
        if (!checks) return;
        const chunks = Object.values(bundle).filter((o) => o.type === 'chunk');
        const inline = [...(jsx?.styles ?? [])];
        // DOM output has lost the host plans. Recompile the app's live Octane modules for
        // analysis only, using the same universal plans and support table as native. It refuses the members
        // of a `View` ref, which the web transform leaves alone, and again each tag that the transform refused.
        for (const id of new Set<string>(chunks.flatMap((chunk) => chunk.moduleIds))) {
          const source = templates.get(id);
          if (!source || !native) continue;
          const found: BuildFinding[] = [];
          const refuse = refuseInto(found, opts.root);
          const plans = webPlans((ignoreStyles) => {
            const compile = (code: string) => native(code, id);
            const authoring = { refuse: ignoreStyles ? refuse : () => {}, ignoreStyles, compile };
            const lowered = rendererCompiler?.lowerViews?.(source, id, 'native', false, authoring)?.code ?? source;
            const plan = compile(lowered);
            const { program, errors } = parseSync(id + '.ts', plan.code);
            if (errors.length) throw new Error(errors[0].message);
            return { ...plan, program };
          });
          const known = new Set(refused!.map(placeOf));
          refused!.push(...found.filter((error) => !known.has(placeOf(error))));
          if (source.includes('<style')) styles.collectScoped(plans.sheets.program, id, source);
          const { plan } = plans;
          const where = sourcePosition(plan, opts.root, dirname(id));
          const markup = markupIssues(plan.program, 'web', { code: plan.code, postcss });
          for (const issue of markup.issues) {
            const pos = where(issue.start);
            checks.errors.push({ ...pos, ...issue, line: refineLine(source, pos.line, issue) });
          }
          for (const st of markup.styles) inline.push({ ...where(st.start), css: st.css });
        }
        // Vite's intermediate asset references have no extension. Lint the resolved
        // relative URLs, leaving the actual web output to Vite.
        for (const sheet of styles.sheets.values())
          sheet.css = sheet.css.replace(/__VITE_ASSET__([\w$]+?)__/g, (_, ref) => './' + this.getFileName(ref));
        const marked = [...styles.sheets.values()].map((sheet) => markSource(sheet.name, sheet.css)).join('\n');
        if (process.env.BAKE_WEB_SKIP_CSS_LINT !== '1') {
          checkStyles(opts, 'web', postcss, styles, inline, marked, chunks, checks.errors);
        }
      },
    },
  };
  // Screen.web.tsx before Screen.tsx (platform-files.ts).
  const platform = platformFiles(opts.root, 'web');
  const baseline = dev ? devBaselineLayer(postcss, adapterStyles) : null;
  const ledger = dev ? createFindingLedger<BuildFinding>([platform, removed, moved, ui, images]) : null;
  const imports = dev ? createImportLedger(realPathOrSelf(opts.root)) : null;
  const tsconfig = tsconfigPathsPlugin(opts.root);
  const own = <T extends Record<string, any> | null | undefined | false>(plugin: T): T =>
    ledger ? ledger.wrap(plugin) : plugin;
  const plugins = [
    ...(imports ? [imports.plugin] : []),
    ...(ledger ? [ledger.reset] : []),
    tsconfig,
    own(platform.plugin),
    ...(checks ? [sharedHtml(opts.root, checks.errors, templates, jsx?.intrinsicComponent ?? rendererCompiler?.intrinsicComponent)] : []),
    nativeSpecModules(opts.root, { dev }),
    own(removed.plugin),
    own(moved.plugin),
    own(ui.plugin),
    own(images.plugin),
    pureModules(adapter),
    ...(dev ? [styles.check] : [...styles.plugins, support]),
    ...(baseline ? [baseline.plugin] : baselineLayer(postcss, adapterStyles)),
    builtInViews('web', jsx?.lowerViews ?? rendererCompiler?.lowerViews, opts, !!react, refused, page),
    react?.hostCalls?.(false),
    compiler,
    ...(opts.locales?.length ? [webIntl(opts.locales, parseAst, opts.root)] : []),
    // Its findings come from the built chunks (generateBundle): `bake build` reports them.
    jsx?.plugin,
    checks?.plugin,
    ...(dev ? [] : [sources.plugin]),
    ...(Array.isArray(opts.plugins) && opts.plugins.length ? toBundlerPlugins(opts.plugins) : []),
  ];
  return { plugins, images, checks, refused, moved, ui, removed, jsx, sources, platform, baseline, ledger, imports, tsconfig };
}

/**
 * What `bake build` and `bake dev` refuse before they load the web app: a deleted locked file or an
 * unresolved conflict of an app module, and a public file at the address of an output file.
 */
export function webAppFindings(opts: Record<string, any>): BuildFinding[] {
  const modules = verifyModules(opts.root).errors.map((message: string) => ({
    file: LOCK_FILE,
    line: 1,
    column: 1,
    id: 'app-module',
    message,
  }));
  return [...modules, ...publicFolderFindings(opts)];
}

export async function buildWeb(opts: Record<string, any>, gen: string, tools: BuildTools) {
  const { build, react } = tools;
  const outDir = join(opts.out, 'web');
  throwErrors(webAppFindings(opts), 'web');
  rmSync(outDir, { recursive: true, force: true });
  const { plugins, images, moved, ui, removed, jsx, sources, platform, refused, ...web } = webPlugins(opts, gen, tools, 'build');
  const checks = web.checks!;
  const first = webModules(opts.root);
  const written = await withPlatformFindings(
    platform,
    (found, cause) => throwFindings(found, cause, platform.explains, opts.root, 'web'),
    () =>
      ui.guard('web', () =>
        buildWebBundle(build, {
          root: gen,
          publicDir: publicFolder(opts),
          outDir,
          isReact: Boolean(react),
          // Always hidden: the checks position findings through the maps (`sourcemap: false` drops them).
          sourcemap: 'hidden',
          plugins,
          loadFirst: first.length ? isWebModule(first, gen) : undefined,
          define: defines('web', opts),
        }),
      ),
    refused,
  );
  // The names the bundler gave its files, with their hashes, are known only now.
  const outputs = [
    ...normalizeBuildOutputs(written).map((o) => o.fileName),
    ...[...images.assets.values()].map((a) => `assets/${a.file}`),
  ];
  const failed = [
    ...publicFolderFindings(opts, outputs),
    ...checks.moduleErrors,
    ...failClosed(
      [
        ...refused!,
        ...platform.errors,
        ...removed.errors,
        ...moved.errors,
        ...ui.errors,
        ...checks.errors,
        ...(jsx?.errors ?? []),
      ],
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
