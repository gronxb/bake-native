import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANDROID_MIN_SDK, appCustomViewUnits, appModuleSources, targetFiles, targetNativeDeps } from './native-link.ts';
import { implementationIssues } from './native-impl-check.ts';
import { parseModuleSpec } from './native-specs.ts';
import { usedViews, viewIssues } from './native-views.ts';
import { appModules, LOCK_FILE, readLock, verifyModules } from './registry.ts';
import { lowerCss, withoutSourceMarks } from './css-lower.ts';
import { splitNativeChunks } from './native-chunks.ts';
import { linkNativeImports } from './native-bundle.ts';
import {
  failClosed,
  throwErrors,
  type CssSource,
  swiftUiTarget,
  LOWERED_CSS,
  loweredLocations,
  intlLint,
  lintCSS,
  moduleSupport,
  nativeRegistryChunks,
  prepareBundleCheck,
  finishBundleCheck,
} from './build-checks.ts';
import { bundleNative, type BuildTools, bakeExcluded } from './build-bundle.ts';
import { cssSources, fontAssets, fontFaceBlocks, fontsAsWritten } from './build-css.ts';
import { DEV_ONLY_MODULE, devModules } from './build-hmr.ts';
import { withDepsFindings, viewUnits } from './build-modules.ts';

export type NativeSources = Awaited<ReturnType<typeof buildNativeSources>>;

/** Bundle and validate all sources before evaluating any app code. */
export async function buildNativeSources(opts: Record<string, any>, gen: string, target: string, tools: BuildTools) {
  const { parseAst, postcss } = tools;
  // The app's modules (native/<name>, bake-modules.json): a deleted locked file, a lock that does
  // not parse or an unresolved bake upgrade conflict fails the build (docs/design/bake-add.md).
  const moduleCheck = verifyModules(opts.root);
  throwErrors(
    moduleCheck.errors.map((message: string) => ({ file: LOCK_FILE, line: 1, column: 1, id: 'app-module', message })),
    target,
  );
  const styles = cssSources(opts.root);
  const fonts = fontAssets(opts.root);
  const bundle = await bundleNative(opts, gen, target, tools, styles.plugins, fonts);
  const { outputs, errors, jsx, viewList, swiftImports } = bundle;
  const chunks = outputs.filter((o: any) => o.type === 'chunk');
  const dev = opts.hmr ? devModules(chunks, opts.root) : null;
  const resumable = !dev && Boolean(opts.resumable) && Boolean(opts.bake && !bakeExcluded(opts));
  const resumableIdleMs =
    resumable && typeof opts.resumableIdleMs === 'number' && opts.resumableIdleMs > 0 ? opts.resumableIdleMs : null;
  const split = dev ? null : splitNativeChunks(chunks, { resumable, idleMs: resumableIdleMs, root: opts.root });
  // Hermes records the script URL in bytecode for stack traces. Give it the stable OTA
  // file name so two staged builds of identical code have the same HBC and frame cache key.
  const js = dev ? dev.js : split!.js;
  const marked = outputs
    .filter((o: any) => o.type === 'asset' && o.fileName.endsWith('.css'))
    .map((o: any) => (typeof o.source === 'string' ? o.source : Buffer.from(o.source).toString('utf8')))
    .join('\n');
  let css = withoutSourceMarks(marked);
  // Fail closed: every check runs, then every finding is reported at once.
  // A component <style> is registered by JS at runtime, after the host registered fonts.
  for (const s of styles.sources) {
    if (/\.tsrx$/.test(s.file) && /@font-face/i.test(s.css)) {
      errors.push({
        file: s.file,
        line: s.line,
        column: 1,
        id: 'css-font-face-scoped',
        message:
          "@font-face in a component <style> is not supported on native targets: hosts register fonts from the app's .css files before the first frame. Instead: declare it in a .css file the app imports (css-font-face-scoped).",
      });
    }
  }
  // A stylesheet reached through a CSS @import is inlined by the bundler, its font files as data:
  // URLs no host registers (and the lint only sees the importing file as written).
  const dataFace = (text: string) => fontFaceBlocks(text).some((b) => /url\(\s*['"]?data:/i.test(b.text));
  if (dataFace(css) && !styles.sources.some((s) => dataFace(s.css))) {
    const importer = styles.sources.find((s) => /\.css$/.test(s.file) && /@import\b/i.test(s.css));
    const before = importer ? importer.css.slice(0, importer.css.search(/@import\b/i)) : '';
    errors.push({
      file: importer?.file ?? 'src/styles.css',
      line: before.split('\n').length,
      column: 1,
      id: 'css-font-face-import',
      message:
        '@font-face in a stylesheet loaded with a CSS @import is not supported on native targets: the bundler inlines its font file as a data: URL, which hosts do not register. Instead: declare the font in bake.config.ts or import the local @font-face stylesheet from JS (css-font-face-import).',
    });
  }
  const inline: CssSource[] = [...(jsx?.styles ?? [])];
  const events = new Set<string>(jsx?.events);
  const viewTags = new Set<string>(jsx?.views);
  const installed = appModules(opts.root);
  const appCatalog = installed.filter((m) => m.kind !== 'view');
  const calls: any[] = [];
  const registryChunks = nativeRegistryChunks(chunks);
  const sourceWarnings: string[] = [];
  const moduleNames = appCatalog.map((m: any) => m.module);
  const prepared = chunks
    .filter((chunk: any) => !(dev && DEV_ONLY_MODULE.test(dev.idOf.get(chunk.fileName)!)))
    .map((chunk: any) =>
      prepareBundleCheck(chunk, opts.root, target, parseAst, opts.renderer, dev ? true : 'cjs', registryChunks),
    );
  linkNativeImports(prepared);
  for (const p of prepared) {
    const r = finishBundleCheck(p, moduleNames);
    errors.push(...intlLint(p, target, !!bundle.intl));
    calls.push(...r.nativeUses);
    sourceWarnings.push(...r.warnings);
    errors.push(...swiftUiTarget(r.errors, r.swiftUses, swiftImports, target));
    inline.push(...r.styles);
    for (const e of r.events as Iterable<string>) events.add(e);
    for (const t of r.views as Iterable<string>) viewTags.add(t);
  }
  // The app's modules the bundle calls: each needs an implementation on this target (module-<name>).
  const support = moduleSupport(appCatalog, calls, target, readLock(opts.root).modules);
  const ownModules = support.available;
  for (const m of ownModules) {
    if (m.platforms.includes(target)) {
      // The implementation against the spec, before the platform compiler (module-spec-<name>).
      const specFile = m.files.find((f: any) => f.path.endsWith('.native.ts'));
      let spec: any = null;
      try {
        spec = specFile && parseModuleSpec(readFileSync(join(m.dir, specFile.path), 'utf8'), specFile.path);
      } catch {
        /* spec errors are reported where specs are generated */
      }
      const files = spec
        ? targetFiles(m.files, target).map((f: any) => ({
            path: f.path,
            text: readFileSync(join(m.dir, f.path), 'utf8'),
          }))
        : [];
      for (const issue of spec ? implementationIssues(spec, files, target) : []) {
        errors.push({
          file: `native/${m.name}/${issue.file}`,
          line: issue.line,
          column: 1,
          id: `module-spec-${m.name}`,
          message: `${issue.message}. The implementation must match native/${m.name}/${specFile.path} (module-spec-${m.name}).`,
        });
      }
    }
  }
  // Native views (docs/design/native-views.md): each one the bundle keeps must have an
  // implementation on this target (view-<name>).
  const views = usedViews(viewTags, viewList);
  for (const issue of viewIssues(views, viewList, target)) {
    errors.push({ ...issue, ...jsx?.viewLocations?.get(issue.subject) });
  }
  const seen = new Set<string>();
  const unique = [...styles.sources, ...inline].filter((s) => {
    const k = `${s.file}:${s.line}:${s.css}`;
    return !seen.has(k) && seen.add(k);
  });
  // Android: the app's minSdk (bake.config.ts android.minSdk) lifts the rules of older API levels.
  const lintTarget =
    target === 'android' ? { target, androidMinSdk: opts.androidMinSdk ?? ANDROID_MIN_SDK } : { target };
  // A stylesheet written for current browsers (cascade layers, registered properties, CSS Color 4:
  // Tailwind v4) is lowered to what the engine reads, and the result is what the check reads.
  // Any other stylesheet is checked as its sources are written.
  const outside = unique.filter((s) => !/\.css$/.test(s.file));
  // The check reads an app font as the app wrote it, a relative URL, not the bundler's placeholder;
  // what it reports is moved back to its place in `text`.
  const lintLowered = (text: string) => {
    const read = fontsAsWritten(text);
    return lintCSS({ sources: [{ file: LOWERED_CSS, line: 1, css: read.css }, ...outside], ...lintTarget }).map(
      (d: any) => (d.file === LOWERED_CSS ? { ...d, column: read.column(d.line, d.column) } : d),
    );
  };
  const lowering = lowerCss(postcss, marked, {
    baseline: styles.baseline,
    webOnly: opts.css?.webOnly,
    lint: (text: string) => lintLowered(text).filter((d: any) => d.file === LOWERED_CSS),
  });
  if (lowering.lowered) {
    css = lowering.css;
    const where = loweredLocations(styles, chunks, opts.root);
    errors.push(...lowering.findings.map(where), ...lintLowered(css).filter((d: any) => d.file !== LOWERED_CSS));
  } else {
    errors.push(...lintCSS({ sources: unique, ...lintTarget }));
  }
  throwErrors([...support.errors, ...failClosed(errors, opts.root)], target);
  // The native dependencies of the app modules and views the bundle uses (<Name>.native.json): a
  // problem fails the build at its key (native-deps), bake check included.
  const { linkedViews, nativeDeps } = withDepsFindings(target, () => {
    const linked = viewUnits(opts.root, viewList, views, target);
    return {
      linkedViews: linked,
      nativeDeps: targetNativeDeps(target, [
        ...appModuleSources(ownModules, opts.root, target),
        ...appCustomViewUnits(target, appModuleSources(installed.filter(m => m.kind === 'view'), opts.root, target)),
      ], linked as any),
    };
  });

  return {
    bundle,
    chunks,
    dev,
    js,
    split,
    resumable,
    resumableIdleMs,
    css,
    fonts,
    inline,
    lowering,
    lintTarget,
    events,
    support,
    calls,
    linkedViews,
    views,
    nativeDeps,
    moduleCheck,
    sourceWarnings,
  };
}
