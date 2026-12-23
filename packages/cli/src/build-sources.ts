import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ANDROID_MIN_SDK,
  LOCK_FILE,
  appCustomViewUnits,
  appModuleSources,
  appModules,
  appViewImplementation,
  appViewIssue,
  appViewSignatures,
  drawnByBakeNative,
  implementationIssues,
  parseModuleSpec,
  readLock,
  targetFiles,
  targetNativeDeps,
  usedViews,
  verifyModules,
  viewIssues,
  viewRequires,
} from '@bake-native/codegen';
import {
  annotateVendorFindings,
  builtinViewIssues,
  isVendorPath,
  lowerCss,
  viewUses,
  withoutSourceMarks,
} from '@bake-native/compiler';
import { splitNativeChunks, type ResumableWake } from './native-chunks.ts';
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
  realpathOr,
} from './build-checks.ts';
import { bundleNative, type BuildTools, bakeExcluded } from './build-bundle.ts';
import { cssSources, fontAssets, fontFaceBlocks, fontsAsWritten } from './build-css.ts';
import { DEV_ONLY_MODULE, devModules } from './build-hmr.ts';
import { withDepsFindings, viewUnits } from './build-modules.ts';
import {
  cachedProbeLines,
  chunkCheckCache,
  chunkCheckCacheKey,
  cssLintCache,
  cssLoweringCache,
  cssLoweringCacheKey,
} from './dev-cache.ts';
import { sha256 } from './native-chunks.ts';
import { buildFindings, reaching, swiftUiSuspects, withBuildSwiftUiFindings } from './swift-ui-dev.ts';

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
  const dev = opts.hmr ? devModules(chunks, opts.root, { devPreamble: opts.devPreamble }) : null;
  const resumable = !dev && Boolean(opts.resumable) && Boolean(opts.bake && !bakeExcluded(opts));
  const resumableWake: ResumableWake = opts.resumableWake ?? 'frame';
  const split = dev ? null : splitNativeChunks(chunks, { resumable, wake: resumableWake, root: opts.root });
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
  const extraDevOnlyPatterns: readonly RegExp[] = Array.isArray(opts.devOnlyModulePatterns)
    ? opts.devOnlyModulePatterns
    : [];
  const isDevOnlyModule = (id: string) =>
    DEV_ONLY_MODULE.test(id) || extraDevOnlyPatterns.some((pattern) => pattern.test(id));
  const checkableChunks = chunks.filter((chunk: any) => !(dev && isDevOnlyModule(dev.idOf.get(chunk.fileName)!)));
  const isPureVendorChunk = (chunk: any): boolean => {
    const facade = typeof chunk.facadeModuleId === 'string' ? chunk.facadeModuleId.replaceAll('\\', '/') : '';
    if (!facade.includes('/node_modules/') || facade.includes('/@bake-native/') || facade.includes('/octane/'))
      return false;
    // Only cache leaf vendor chunks so transitive native-module re-export linking is never skipped.
    if ((chunk.imports?.length ?? 0) > 0) return false;
    if (
      chunk.code.includes('NativeModuleRegistry') ||
      chunk.code.includes('hasNative') ||
      chunk.code.includes('invoke') ||
      chunk.code.includes('universalFor') ||
      /\bnative\b/.test(chunk.code)
    )
      return false;
    return true;
  };
  const uncachedChunks: { chunk: any; cacheKey?: string; pureVendor: boolean }[] = [];
  for (const chunk of checkableChunks) {
    const pureVendor = isPureVendorChunk(chunk);
    if (pureVendor) {
      const cacheKey = chunkCheckCacheKey({
        code: chunk.code,
        mappings: chunk.map?.mappings ?? '',
        sources: chunk.map?.sources ?? [],
        fileName: chunk.fileName,
        root: opts.root,
        target,
        renderer: opts.renderer,
        factory: dev ? true : 'cjs',
        intl: Boolean(bundle.intl),
        isRegistryChunk: registryChunks.has(chunk.fileName),
      });
      const hit = chunkCheckCache.get(cacheKey);
      if (hit && hit.noNativeRefs) {
        errors.push(...hit.errors, ...hit.intlErrors);
        sourceWarnings.push(...hit.warnings);
        inline.push(...hit.styles);
        for (const e of hit.events) events.add(e);
        for (const t of hit.views) viewTags.add(t);
        continue;
      }
      uncachedChunks.push({ chunk, cacheKey, pureVendor });
    } else {
      uncachedChunks.push({ chunk, pureVendor: false });
    }
  }
  const prepared = uncachedChunks.map(({ chunk }) =>
    prepareBundleCheck(
      chunk,
      opts.root,
      target,
      parseAst,
      opts.renderer,
      dev ? true : 'cjs',
      registryChunks,
      undefined,
      bundle.parsedPrograms?.get(chunk.fileName),
      postcss,
    ),
  );
  linkNativeImports(prepared);
  // WebView and CameraView where the host has none. Unused components are only gone after
  // tree-shaking, so `bake dev` leaves this to the same error at the first render.
  const locked = readLock(opts.root).modules;
  const appViewList = installed.filter((m) => m.kind === 'view' && !drawnByBakeNative(m, target, m.name in locked));
  const ownViews = new Set(appViewList.map((m) => m.module));
  const linkedChunks = prepared.map((p, i) => ({
    file: p.file.replaceAll('\\', '/'),
    code: uncachedChunks[i].chunk.code as string,
    program: p.program,
    where: p.where,
    sourceOf: (offset: number) => p.where(offset).file,
  }));
  for (const { chunk, start, ...issue } of dev ? [] : builtinViewIssues(linkedChunks, target, ownViews)) {
    errors.push({ ...chunk.where(start), ...issue });
  }
  // The app's own views the bundle shows: each needs an implementation on this target, and the
  // manifest names it for the host (requires.views).
  const shownViews = new Set<(typeof appViewList)[number]>();
  for (const { view, chunk, start } of dev ? [] : viewUses(linkedChunks, ownViews)) {
    const own = appViewList.find((m) => m.module === view)!;
    const drawn = appViewImplementation(own, target);
    if (drawn === 'native') shownViews.add(own);
    else if (!drawn) errors.push({ ...chunk.where(start), ...appViewIssue(own, target) });
  }
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const meta = uncachedChunks[i];
    const r = finishBundleCheck(p, moduleNames);
    const intlErrors = intlLint(p, target, !!bundle.intl);
    const swiftErrors = swiftUiTarget(r.errors, r.swiftUses, swiftImports, target);
    errors.push(...intlErrors, ...swiftErrors);
    calls.push(...r.nativeUses);
    sourceWarnings.push(...r.warnings);
    inline.push(...r.styles);
    for (const e of r.events as Iterable<string>) events.add(e);
    for (const t of r.views as Iterable<string>) viewTags.add(t);
    if (
      meta.pureVendor &&
      meta.cacheKey &&
      r.nativeUses.length === 0 &&
      r.swiftUses.length === 0 &&
      p.bindings.size === 0 &&
      !p.bindings.namespaces?.size &&
      !p.bindings.requireExports?.size &&
      !p.bindings.specCandidates?.length
    ) {
      chunkCheckCache.set(meta.cacheKey, {
        errors: swiftErrors,
        warnings: r.warnings,
        events: [...(r.events as Iterable<string>)],
        views: [...(r.views as Iterable<string>)],
        swiftUses: [],
        styles: r.styles,
        intlErrors,
        noNativeRefs: true,
      });
    }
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
  const { lowering, lintTarget } = checkStyles(opts, target, postcss, styles, inline, marked, chunks, errors);
  if (lowering.lowered) css = lowering.css;
  // bake dev: SwiftUI left on a target it does not draw on is what `bake build` of the same
  // sources finds (swift-ui-dev.ts). A hot patch to a module that reaches it rebuilds in full.
  let swiftUiReach: string[] = [];
  const suspects = dev ? swiftUiSuspects(target, errors, swiftImports) : [];
  if (suspects.length) {
    const build = await buildFindings(() => buildNativeSources({ ...opts, hmr: undefined }, gen, target, tools));
    errors.splice(0, errors.length, ...withBuildSwiftUiFindings(errors, build));
    const files = suspects.map((f) => realpathOr(resolve(opts.root, f)).replaceAll('\\', '/'));
    swiftUiReach = [...reaching(bundle.moduleImports, files)];
  }
  const hasVendorFinding = errors.some((e) => e.file && (isVendorPath(e.file) || e.file.startsWith('..')));
  const annotated = hasVendorFinding ? annotateVendorFindings(errors, bundle.getImportersOf?.()) : errors;
  throwErrors([...support.errors, ...failClosed(annotated, opts.root)], target);
  // The native dependencies of the app modules and views the bundle uses (<Name>.native.json): a
  // problem fails the build at its key (native-deps), bake check included.
  const { linkedViews, nativeDeps } = withDepsFindings(target, () => {
    const linked = viewUnits(opts.root, viewList, views, target);
    return {
      linkedViews: linked,
      nativeDeps: targetNativeDeps(
        target,
        [
          ...appModuleSources(ownModules, opts.root, target),
          ...appCustomViewUnits(
            target,
            appModuleSources(
              installed.filter((m) => m.kind === 'view'),
              opts.root,
              target,
            ),
          ),
        ],
        linked as any,
      ),
    };
  });

  return {
    bundle,
    chunks,
    dev,
    js,
    split,
    resumable,
    resumableWake,
    css,
    markedCss: marked,
    swiftUiReach,
    stylesSources: styles.sources,
    fonts,
    inline,
    lowering,
    lintTarget,
    events,
    support,
    calls,
    linkedViews,
    views,
    requiredViews: { ...viewRequires(views, viewList), ...appViewSignatures([...shownViews]) },
    viewTags,
    nativeDeps,
    moduleCheck,
    sourceWarnings,
  };
}

/** Web checks the same CSS inputs without replacing the browser's stylesheet. */
export function checkStyles(
  opts: Record<string, any>,
  target: string,
  postcss: () => any,
  styles: ReturnType<typeof cssSources>,
  inline: CssSource[],
  marked: string,
  chunks: any[],
  errors: any[],
) {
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
    return lintCSS({ sources: [{ file: LOWERED_CSS, line: 1, css: read.css }], ...lintTarget }).map((d: any) =>
      d.file === LOWERED_CSS ? { ...d, column: read.column(d.line, d.column) } : d,
    );
  };
  const probeTargetKey = `${target}:${lintTarget.androidMinSdk ?? ''}`;
  const lowerKey = cssLoweringCacheKey({
    marked,
    baseline: styles.baseline,
    webOnly: opts.css?.webOnly,
    target,
    androidMinSdk: lintTarget.androidMinSdk,
  });
  let lowering: any = cssLoweringCache.get(lowerKey);
  if (!lowering) {
    const computed = lowerCss(postcss, marked, {
      baseline: styles.baseline,
      webOnly: opts.css?.webOnly,
      lint: (text: string) => lintLowered(text).filter((d: any) => d.file === LOWERED_CSS),
      probe: (lines: string[]) =>
        cachedProbeLines(probeTargetKey, lines, (text) => lintLowered(text).filter((d: any) => d.file === LOWERED_CSS)),
    });
    lowering = computed.lowered ? computed : { css: computed.css, lowered: false as const, findings: [] };
    cssLoweringCache.set(lowerKey, lowering);
  }
  if (lowering.lowered) {
    const css = lowering.css;
    const where = loweredLocations(styles, chunks, opts.root);
    let loweredFindings = lowering.findings;
    let outsideErrors: any[] = [];
    if (outside.length) {
      // Lint `LOWERED_CSS` and `outside` together so `bake-css-lint` collects CSS custom properties
      // (`--*`) across both sources before validating `var(--...)` references in either direction.
      const read = fontsAsWritten(css);
      const outsideHasVarDefs = outside.some((s) => /--[a-zA-Z0-9_-]+\s*:/.test(s.css));
      const outKey = sha256(JSON.stringify([lintTarget, sha256(read.css), outside]));
      let combined = cssLintCache.get(outKey);
      if (!combined) {
        combined = lintCSS({
          sources: [{ file: LOWERED_CSS, line: 1, css: read.css }, ...outside],
          ...lintTarget,
        }).map((d: any) => (d.file === LOWERED_CSS ? { ...d, column: read.column(d.line, d.column) } : d));
        cssLintCache.set(outKey, combined);
      }
      if (outsideHasVarDefs) {
        loweredFindings = combined.filter((d: any) => d.file === LOWERED_CSS);
      }
      outsideErrors = combined.filter((d: any) => d.file !== LOWERED_CSS);
    }
    errors.push(...loweredFindings.map(where), ...outsideErrors);
  } else {
    const plainKey = sha256(JSON.stringify([lintTarget, unique]));
    let plainErrors = cssLintCache.get(plainKey);
    if (!plainErrors) {
      plainErrors = lintCSS({ sources: unique, ...lintTarget });
      cssLintCache.set(plainKey, plainErrors);
    }
    errors.push(...plainErrors);
  }
  return { lowering, lintTarget };
}
