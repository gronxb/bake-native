import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  LOCK_FILE,
  appCustomViewUnits,
  appModuleSources,
  appModules,
  desktopViewDefinition,
  implementationIssues,
  parseModuleSpec,
  readLock,
  targetFiles,
  targetNativeDeps,
  usedViews,
  verifyModules,
  viewIssues,
} from '@bake-native/codegen';
import {
  annotateVendorFindings,
  builtinViewIssues,
  customViewUses,
  isVendorPath,
  withoutSourceMarks,
} from '@bake-native/compiler';
import { splitNativeChunks, type ResumableWake } from './native-chunks.ts';
import { linkNativeImports } from './native-bundle.ts';
import {
  failClosed,
  throwErrors,
  type BuildFinding,
  type CssSource,
  swiftUiTarget,
  intlExtensionUses,
  intlFindings,
  missingIntlUses,
  type IntlUse,
  moduleSupport,
  nativeRegistryChunks,
  prepareBundleCheck,
  finishBundleCheck,
  realpathOr,
} from './build-checks.ts';
import { installedModules } from './module-owners.ts';
import { bundleNative, type BuildTools, bakeExcluded } from './build-bundle.ts';
import { cssSources, fontAssets } from './build-css.ts';
import { plainFileWarning } from './fail-closed-plugins.ts';
import { DEV_ONLY_MODULE, devModules } from './build-hmr.ts';
import { withDepsFindings, viewUnits } from './build-modules.ts';
import { checkStyles } from './css-check.ts';
import { chunkCheckCache, chunkCheckCacheKey } from './dev-cache.ts';
import { buildFindings, reaching, swiftUiSuspects, withBuildSwiftUiFindings } from './swift-ui-dev.ts';

export type NativeSources = Awaited<ReturnType<typeof buildNativeSources>>;

/** Whether an app view brings its own implementation for a desktop target. */
const hasDesktopView = (m: any, target: string): boolean =>
  targetFiles(m.files, target).some(
    (f: any) => f.path.endsWith('.rs') && desktopViewDefinition(readFileSync(join(m.dir, f.path), 'utf8')),
  );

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
  // A hot update stops at the first error.
  const refused: BuildFinding[] | undefined = opts.hmr ? undefined : [];
  const styles = cssSources(opts.root, tools.adapterStyles ?? [], false, refused);
  const fonts = fontAssets(opts.root);
  const bundle = await bundleNative(opts, gen, target, tools, styles.plugins, fonts, refused);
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
  errors.push(...styles.errors);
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
  const inline: CssSource[] = [...(jsx?.styles ?? [])];
  const events = new Set<string>(jsx?.events);
  const viewTags = new Set<string>(jsx?.views);
  const installed = appModules(opts.root);
  const appCatalog = installedModules(opts.root);
  const calls: any[] = [];
  const objectCalls: any[] = [];
  const registryChunks = nativeRegistryChunks(chunks);
  // A package file is chosen by its package.json, so a hot update has nothing new to say.
  const sourceWarnings: string[] = opts.hmr?.prev ? [] : bundle.plainFiles.map(plainFileWarning);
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
  const intlUses: IntlUse[] = [];
  /** Reads of APIs that `intl` does not name. The errors show one list for the whole build. */
  const missingIntl: IntlUse[] = [];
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
        intl: bundle.intl?.apis,
        isRegistryChunk: registryChunks.has(chunk.fileName),
      });
      const hit = chunkCheckCache.get(cacheKey);
      if (hit && hit.noNativeRefs) {
        errors.push(...hit.errors);
        missingIntl.push(...hit.missingIntl);
        intlUses.push(...hit.intlUses);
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
  const ownViews = new Set<string>(
    installed.filter((m) => m.kind === 'view' && hasDesktopView(m, target)).map((m) => m.module),
  );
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
  // The views of `native/<name>` on screen, each with the first place. As above, `bake dev` cannot tell.
  const registryViews = new Set<string>(installed.filter((m) => m.kind === 'view').map((m) => m.module));
  const shownViews = new Map<string, { file?: string; line?: number }>();
  for (const { view, chunk, start } of dev ? [] : customViewUses(linkedChunks, registryViews))
    if (!shownViews.has(view)) shownViews.set(view, chunk.where(start));
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const meta = uncachedChunks[i];
    const r = finishBundleCheck(p, moduleNames);
    const chunkMissingIntl = missingIntlUses(p, target, bundle.intl?.apis);
    missingIntl.push(...chunkMissingIntl);
    const chunkIntlUses = bundle.intl ? intlExtensionUses(p) : [];
    intlUses.push(...chunkIntlUses);
    const swiftErrors = swiftUiTarget(r.errors, r.swiftUses, swiftImports, target);
    errors.push(...swiftErrors);
    calls.push(...r.nativeUses);
    objectCalls.push(...r.objectUses);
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
        missingIntl: chunkMissingIntl,
        intlUses: chunkIntlUses,
        noNativeRefs: true,
      });
    }
  }
  errors.push(...intlFindings(missingIntl, target, bundle.intl?.apis));
  // A module the bundle calls needs an implementation on this target (module-<name>).
  const support = moduleSupport(appCatalog, calls, target, readLock(opts.root).modules);
  const ownModules = support.installed;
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
      const uncalled = support.available.includes(m)
        ? ''
        : ` ${m.module} is installed and not called yet; it is in the app all the same, so that an update can call it.`;
      for (const issue of spec ? implementationIssues(spec, files, target) : []) {
        errors.push({
          file: `native/${m.name}/${issue.file}`,
          line: issue.line,
          column: 1,
          id: `module-spec-${m.name}`,
          message: `${issue.message}. The implementation must match native/${m.name}/${specFile.path}.${uncalled} (module-spec-${m.name}).`,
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
  // The native dependencies of the app's modules and views (<Name>.native.json), used or not: a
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
    objectCalls,
    linkedViews,
    shownViews,
    views,
    viewTags,
    nativeDeps,
    moduleCheck,
    sourceWarnings,
    intlUses,
  };
}
