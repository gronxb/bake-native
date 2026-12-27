import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { NOTICES, NOTICES_JSON, placedAt, readNoticesJson } from './notices.ts';
import { emitProductionSymbols, type BundleSourceMapInput } from './symbolication/compose.ts';
import { BATCH_DIGEST } from '@bake-native/core/host';
import { intlBootstrap } from '@bake-native/compiler';
import { intlSdk } from '@bake-native/compiler';
import { androidNdk, featureIntl, intlNotices, unnamedIntl } from './android-intl-library.ts';
import {
  buildMultiScreenResumableQrlBundle,
  buildResumableQrlBootShell,
  extractOctaneResumablePlan,
  extractRouteChunkMap,
} from '@bake-native/compiler';
import {
  FIRST_PARTY_MODULES,
  RUNTIME_MODULES,
  bundleRequires,
  cssProperties,
  hostEmitIssues,
} from '@bake-native/compiler';
import {
  FAMILY,
  NativeDepsError,
  appModuleSpecs,
  calledSpecs,
  missingPermissions,
  nativeDepComponents,
  packageDepIssues,
  unpinnedPackages,
  viewRequires,
} from '@bake-native/codegen';
import { NATIVE_RENDERER } from './toolchain.js';
import { packageConfig } from './package.js';
import { COMPAT, toolchainFor } from './compat.js';
import { rangeAccepts } from './third-party.js';
import { LAZY_CHUNK_RUNTIME, sha256, type NativeExtraChunk } from './native-chunks.ts';
import { throwErrors, webOnlyReport } from './build-checks.ts';
import { appName } from './app-name.ts';
import { manifestViewportFit } from './viewport-fit.ts';
import { type BuildTools, bakeExcluded } from './build-bundle.ts';
import { buildNativeSources, type NativeSources } from './build-sources.ts';
import { previewScreens, type NativePreviews } from './build-preview.ts';
import { framePlan, emitFrames, verifyFrames } from './build-frames.ts';
import { probeNativePrefetches } from './build-prefetch.ts';
import { hasInteractiveNode, hasWheelNode, interactionWakeError, interactionWheelWarning } from '@bake-native/compiler';
import { writeBundleNotices } from './build-notices.ts';
import { type NativeDevState, devAppModule, devPatch } from './build-hmr.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from './native-hmr-incremental.ts';
import { prebuiltHostWarning } from './desktop-installed.ts';
import { installedPermissionProblems, specPermissions } from './installed-permissions.ts';
import { hermescCompile, compileNative } from './build-hermes.ts';
import {
  PACKAGED_TARGETS,
  bakeNativeCheckout,
  withDepsFindings,
  linkModules,
  viewModulePermissions,
  appSources,
  packageNative,
  appNative,
} from './build-modules.ts';

function prepareBootShell(
  { js, split, resumable, resumableWake }: NativeSources,
  { declaredScreens, preview, screenPreviews }: NativePreviews,
  { react, parseAst }: BuildTools,
) {
  let qrlChunkCount = 0;
  if (resumable && !react && split?.rewrittenEntryCode && split.chunkMap) {
    const chunkByLogical = new Map(split.extraChunks.map((c) => [c.logicalId, c]));
    const chunkMap = split.chunkMap;
    const prepareScreen = (chunk: (typeof split.extraChunks)[number], root: any, chunkPrefix?: string) => {
      const plan = extractOctaneResumablePlan(chunk.code, parseAst, root, { chunkPrefix });
      if (!plan) return null;
      const base = `chunks/${chunk.logicalId}-${sha256(plan.resumeCode).slice(0, 8)}`;
      split.lazyChunkCode?.delete(chunk.hbcRel);
      chunk.code = plan.resumeCode;
      chunk.jsRel = base + '.js';
      chunk.hbcRel = base + '.hbc';
      chunkMap[chunk.logicalId] = chunk.hbcRel;
      split.lazyChunkCode?.set(chunk.hbcRel, chunk.code);
      return plan;
    };
    if (!declaredScreens && preview?.mockBn?._root && !preview.caughtErrors?.length) {
      const qrlPlan = prepareScreen(chunkByLogical.get('app-main')!, preview.mockBn._root);
      if (qrlPlan) {
        const qc = qrlPlan.chunk;
        split.chunkMap[qc.logicalId] = qc.hbcRel;
        split.extraChunks.push({ logicalId: qc.logicalId, jsRel: qc.jsRel, hbcRel: qc.hbcRel, code: qc.code });
        split.lazyChunkCode?.set(qc.hbcRel, qc.code);
        split.extraChunks.sort((a, b) => (a.hbcRel < b.hbcRel ? -1 : a.hbcRel > b.hbcRel ? 1 : 0));
        js = buildResumableQrlBootShell(
          LAZY_CHUNK_RUNTIME,
          qrlPlan,
          split.chunkMap,
          'app-main',
          resumableWake === 'frame',
        );
        qrlChunkCount = qrlPlan.handlers.length;
      }
    } else if (declaredScreens && screenPreviews.size > 0) {
      const routeChunkMap = extractRouteChunkMap(split.rewrittenEntryCode, parseAst);
      const screenPlans = new Map<string, ReturnType<typeof extractOctaneResumablePlan> & object>();
      for (const s of declaredScreens.entries) {
        if (s.bake === false) continue;
        const logicalId = routeChunkMap.get(s.name);
        const screenChunk = logicalId ? chunkByLogical.get(logicalId) : undefined;
        const sp = screenPreviews.get(s.name);
        if (!screenChunk || !sp?.mockBn?._root || sp.caughtErrors?.length) continue;
        const slug = s.name.replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'index';
        const plan = prepareScreen(screenChunk, sp.mockBn._root, slug);
        if (plan) screenPlans.set(s.name, plan);
      }
      if (screenPlans.size > 0) {
        const multi = buildMultiScreenResumableQrlBundle(
          LAZY_CHUNK_RUNTIME,
          screenPlans,
          declaredScreens.defaultScreen,
          split.chunkMap,
          'app-main',
          resumableWake === 'frame',
        );
        for (const c of multi.extraChunks) {
          split.extraChunks.push(c);
          split.lazyChunkCode?.set(c.hbcRel, c.code);
        }
        split.extraChunks.sort((a, b) => (a.hbcRel < b.hbcRel ? -1 : a.hbcRel > b.hbcRel ? 1 : 0));
        js = multi.bootJs;
        qrlChunkCount = multi.handlerCount;
      }
    }
  }
  return { js, qrlChunkCount, extraChunks: split?.extraChunks ?? [] };
}

export async function buildNative(opts: Record<string, any>, gen: string, target: string, tools: BuildTools) {
  const { version, react } = tools;
  const packageJson = join(opts.root, 'package.json');
  const app = appName(existsSync(packageJson) ? readFileSync(packageJson, 'utf8') : null, opts.locales);
  const outDir = join(opts.out, target);
  // `bake dev`: the bundle is one factory per module behind hmr-runtime.js (buildNativeDev), built
  // for development, so a saved change reaches the running app as a patch. `hmr.prev` is what
  // that app runs now.
  const hmr: { prev?: NativeDevState } | undefined = opts.hmr;
  // A bundle directory is the OTA unit: never leave files from an earlier build next to new ones
  // (e.g. last release's frame.baked beside a new app.hbc). bake check writes nothing.
  if (!opts.checkOnly) {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
  }
  if (!opts.hermesc && !opts.checkOnly) {
    const pkg = toolchainFor()?.package;
    throw new Error(
      `hermesc not found: a ${target} bundle needs app.hbc. ` +
        (pkg
          ? `Install bake-native with its optional dependencies (${pkg} brings hermesc; --no-optional skips it), or set`
          : `No toolchain package exists for ${process.platform}-${process.arch}; set`) +
        ` BAKE_HERMESC or --hermesc to a hermesc built from Hermes ${COMPAT.hermes.commit.slice(0, 12)}.`,
    );
  }
  // Fast incremental single-module HMR path: when editing app source files without CSS/dep/capability changes,
  // compile ONLY the changed app file(s) (~20-50ms) instead of rebuilding the entire bundle.
  if (hmr?.prev?.incremental && !opts.checkOnly) {
    const incrementalResult = await tryIncrementalNativeHmr(opts, target, tools, hmr.prev);
    if (incrementalResult) return incrementalResult;
  }
  const inputs = await buildNativeSources(opts, gen, target, tools);
  const {
    bundle,
    chunks,
    dev,
    resumable,
    resumableWake,
    css,
    stylesSources,
    fonts,
    inline,
    lowering,
    events,
    support,
    calls,
    linkedViews,
    views,
    viewTags,
    nativeDeps,
    moduleCheck,
    sourceWarnings,
    intlUses,
  } = inputs;
  const {
    images,
    viewList,
    intl: bundleIntl,
    webFetch,
    elementApi,
    media,
    viewRef,
    webCrypto,
    webSocket,
    dialogs,
    matchMedia,
    visibility,
    customProperties,
  } = bundle;
  const intl = featureIntl(bundleIntl, target, opts.appPackages);
  const ownModules = support.installed;
  // A Swift package declared `from` a version: the generated package's Package.resolved pins it.
  // In a BakeNative checkout the build writes that package (below), even when this fails, so
  // `swift package resolve` has one to resolve; elsewhere `bake native link` writes and checks it.
  const registrationDir = `.bake/native/${target}`;
  const unpinned =
    (FAMILY as Record<string, string>)[target] === 'apple' && bakeNativeCheckout()
      ? unpinnedPackages(join(opts.root, registrationDir), (nativeDeps.all as any).apple, registrationDir)
      : [];
  const failUnpinned = () =>
    withDepsFindings(target, () => {
      if (unpinned.length) throw new NativeDepsError(unpinned);
    });
  // bake check: the last fail-closed check is a packaged app's own native calls against its
  // modules (as below); then no bundle, bytecode or registration.
  const pkg = PACKAGED_TARGETS.includes(target) ? packageConfig(opts.root, support.absent) : null;
  const unnamed = unnamedIntl(intl, { target, command: opts.command, packaged: !!pkg });
  if (unnamed) sourceWarnings.push(unnamed);
  // A packaged app's native dependencies come from the host: each one is a shared thirdParty entry.
  if (pkg)
    withDepsFindings(target, () => {
      const issues = packageDepIssues(nativeDeps.libraries, pkg.thirdParty, rangeAccepts);
      if (issues.length) throw new NativeDepsError(issues);
    });
  const specs = appModuleSpecs(opts.root);
  const ownModuleNames = new Set(ownModules.map((m: any) => m.module));
  const runtimeModules = support.linked.filter((m) => FIRST_PARTY_MODULES.includes(m) && !ownModuleNames.has(m));
  const activeCalls = calls.filter((u: any) => !u.probe && !support.absent.has(u.module));
  const provided = new Set((pkg?.schema?.modules ?? []).map((m: any) => m.name));
  const appNames = support.linked.filter((m) => !provided.has(m) && (!RUNTIME_MODULES.includes(m) || specs.has(m)));
  // A host can supply a module directly. Keep its calls visible to the manifest and OTA
  // fingerprint, but never generate a contract or claim to validate a signature for it.
  const runtimeCalls = Object.fromEntries(
    appNames
      .filter((name) => !specs.has(name))
      .map((name) => [
        name,
        [...new Set(activeCalls.filter((u) => u.module === name).map((u) => u.member ?? '*'))].sort(),
      ]),
  );
  const moduleRequirements = {
    nativeModules: appNames.filter((m) => support.required.has(m)),
    optionalNativeModules: appNames.filter((m) => !support.required.has(m)),
    ...(Object.keys(runtimeCalls).length ? { runtimeCalls } : {}),
  };
  const appCalls = {
    required: moduleRequirements.nativeModules.filter((name) => specs.has(name)),
    optional: moduleRequirements.optionalNativeModules.filter((name) => specs.has(name)),
  };
  // Collect permissions required by rendered native views (@permission) and called module specs (@permission).
  const requiredPerms = new Set<string>();
  for (const v of linkedViews.filter((v) => views.includes(v.name))) {
    for (const p of v.permissions) requiredPerms.add(p);
  }
  for (const call of activeCalls) {
    const spec = specs.get(call.module);
    if (!spec) continue;
    for (const p of spec.permissions ?? []) requiredPerms.add(p);
    if (call.member) {
      const m = spec.members.find((x) => x.name === call.member);
      for (const p of m?.permissions ?? []) requiredPerms.add(p);
    } else {
      for (const m of spec.members) for (const p of m.permissions ?? []) requiredPerms.add(p);
    }
  }
  const requiredPermissions = [...requiredPerms].sort();
  if ((target === 'ios' || target === 'android') && requiredPermissions.length) {
    const missing = missingPermissions(requiredPermissions, opts.permissions?.declared ?? []);
    if (missing.length) {
      throwErrors(
        missing.map((perm) => ({
          id: 'permission-missing',
          file: 'bake.config.ts',
          line: 1,
          column: 1,
          subject: perm,
          message:
            `permission "${perm}" is required by the ${target} bundle, but bake.config.ts does not declare it. ` +
            `Add \`permissions: { ${perm}: 'Explain why the app needs ${perm}.' }\` to bake.config.ts (or inside targets for ${target}).`,
        })),
        target,
      );
    }
  }
  const open = installedPermissionProblems(
    target,
    [
      ...ownModules
        .filter((m: any) => m.platforms.includes(target) && specs.has(m.module))
        .map((m: any) => ({ label: `native.${m.module}`, permissions: specPermissions(specs.get(m.module)!) })),
      ...viewModulePermissions(opts.root, target),
      ...linkedViews.map((v) => ({ label: `the view ${v.name}`, permissions: v.permissions })),
    ],
    requiredPermissions,
    opts.permissions,
  );
  if (target === 'ios' && open.length)
    throwErrors(
      open.map(({ permission, message }) => ({
        id: 'permission-missing',
        file: 'bake.config.ts',
        line: 1,
        column: 1,
        subject: permission,
        message,
      })),
      target,
    );
  sourceWarnings.push(...open.map((problem) => problem.message));
  const prebuilt =
    (target === 'mac' || target === 'windows') && !bakeNativeCheckout() ? prebuiltHostWarning(opts.root, target) : null;
  if (prebuilt) sourceWarnings.push(prebuilt);
  const nativeSigs = () => (pkg ? packageNative(pkg, activeCalls, target) : appNative(specs, activeCalls, target));
  const sources = appSources(chunks, opts.root);
  const sourceTexts = sources.map((abs) => ({ abs, text: readFileSync(abs, 'utf8') }));
  // `host.emit` is gone: JS -> native goes through a module the screen registers.
  // Run BEFORE any dev early-patch return so neither incremental nor fallback patches can bypass it.
  throwErrors(
    sourceTexts.flatMap(({ abs, text }) =>
      hostEmitIssues(text).map((i: any) => ({ ...i, file: relative(opts.root, abs) })),
    ),
    target,
  );
  // Production builds emit composed TS/TSX -> HBC sourcemaps into `dist/symbols/<target>/` by default.
  const emitSymbols = !dev && opts.sourcemap !== false;
  const hermes = { hermesc: opts.hermesc, hermescFlags: opts.hermescFlags, sourceMap: emitSymbols };
  let appCss = '';
  let fontFaces: any[] = [];
  let fontFiles: Record<string, string> = {};
  let fontSources: string[] = [];
  let fontsFinished = false;
  let devState: NativeDevState | undefined;
  if (!opts.checkOnly && dev) {
    // The fonts native registers, in <bundle>/fonts (hashed), listed in the manifest.
    // Keep Hermes inline debug info in dev bundles (passing `-output-source-map` strips the
    // bytecode Debug source table, degrading in-app Error.stack frames to opaque bytecode offsets).
    ({ css: appCss, fonts: fontFaces, files: fontFiles, sources: fontSources } = fonts.finish(css, outDir));
    fontsFinished = true;
    // bake dev: check whether a hot CSS/JS patch suffices BEFORE spinning up the Node VM preview.
    const incremental = createNativeHmrGraph({
      opts,
      target,
      dev,
      stylesSources,
      markedCss: inputs.markedCss,
      hasCascadeLayers: Boolean(lowering.lowered),
      capabilities: bundle.capabilities,
      direct: bundle.direct,
      nativeModuleNames: support.linked,
      viewTags,
      customViewWrappers: bundle.jsx?.wrappers ? [...bundle.jsx.wrappers.keys()] : [],
      swiftUiReach: inputs.swiftUiReach,
      intl: intl?.apis,
      hasWorkers: (bundle.workerChunks?.length ?? 0) > 0,
      assetEntries: images.assets,
      loadedModules: bundle.loadedModules,
      fontFilesHash: sha256(JSON.stringify(fontFiles)),
    });
    devState = {
      target,
      modules: new Map(dev.modules.map((m) => [m.id, m.hash])),
      css: appCss,
      base: sha256(
        JSON.stringify({
          entry: dev.entry,
          intl,
          modules: dev.modules.filter((m) => !devAppModule(m.id)).map((m) => [m.id, m.hash]),
          assets: [...images.assets.values()].map((e: any) => [e.file, e.sha256]).sort(),
          fonts: fontFiles,
          native: nativeSigs() ?? null,
          modulesUsed: [runtimeModules, moduleRequirements],
          modulesLinked: [...ownModuleNames].sort(),
          views: viewRequires(views, viewList),
          permissions: requiredPermissions,
          workers: (bundle.workerChunks ?? []).map((w: any) => [w.hbcRel, sha256(w.code)]).sort(),
        }),
      ),
      dir: outDir,
      capabilities: bundle.capabilities,
      incremental,
    };
    const prev = hmr!.prev;
    if (prev && prev.target === target && prev.base === devState.base) {
      const changed = dev.modules.filter((m) => devAppModule(m.id) && prev.modules.get(m.id) !== m.hash);
      const removed = [...prev.modules.keys()].filter((id) => !devState!.modules.has(id));
      const state = { ...devState, dir: prev.dir };
      const warnings = [...moduleCheck.warnings, ...new Set(sourceWarnings)];
      if (!changed.length && !removed.length) {
        rmSync(outDir, { recursive: true, force: true });
        return { kind: 'css', css: appCss, state, warnings };
      }
      const source = join(outDir, 'patch.js');
      writeFileSync(source, devPatch(changed, removed, dev.entry));
      // Without hermesc the bundle is app.js, and a patch its source: the runtime evaluates both.
      const patchHbcPath = join(outDir, 'patch.hbc');
      const compiled = opts.hermesc
        ? hermescCompile(hermes, target, source, patchHbcPath)
        : { ms: 0, warnings: [] as string[] };
      return {
        kind: 'patch',
        hbc: readFileSync(opts.hermesc ? patchHbcPath : source),
        modules: changed.map((m) => m.id),
        patchModules: changed.map((m) => ({ id: m.id, chunk: m.chunk, code: m.code })),
        ...(prev.css !== appCss ? { css: appCss } : {}),
        state,
        hermescMs: compiled.ms,
        warnings: [...warnings, ...compiled.warnings],
      };
    }
  }
  const excluded = bakeExcluded(opts);
  const previews = previewScreens(
    {
      root: opts.root,
      locale: opts.locales?.[0],
      baked: Boolean(opts.bake && !excluded),
      excluded,
      screens: opts.screens,
      viewport: opts.viewport,
      verifyAdoption: opts.verifyAdoption,
      strictPreview: opts.strictPreview,
    },
    target,
    tools,
    inputs,
  );
  const { declaredScreens } = previews;
  if (resumable && resumableWake === 'interaction' && opts.bake && !excluded) {
    const baked = declaredScreens
      ? declaredScreens.entries
          .filter((e) => e.bake !== false)
          .map((e) => [e.name, previews.screenPreviews.get(e.name)] as const)
      : [['', previews.preview] as const];
    const err = interactionWakeError(
      target,
      baked.filter(([, p]) => p && !hasInteractiveNode(p.mockBn?._root)).map(([name]) => name),
    );
    if (err) throw err;
    const wheel = interactionWheelWarning(
      target,
      baked.filter(([, p]) => p && hasWheelNode(p.mockBn?._root)).map(([name]) => name),
    );
    if (wheel) sourceWarnings.push(wheel);
  }
  const prefetches = await probeNativePrefetches(
    {
      root: opts.root,
      baked: Boolean(opts.bake && !excluded),
      prefetch: opts.prefetch !== false,
      dev: Boolean(dev),
      resumableWake: resumable ? resumableWake : 'none',
    },
    target,
    tools,
    inputs,
    previews,
  );
  if (opts.checkOnly) {
    failUnpinned();
    const native = nativeSigs();
    calledSpecs(specs, appCalls);
    const warnings = [
      ...moduleCheck.warnings,
      ...new Set(sourceWarnings),
      ...previews.warnings,
      ...prefetches.warnings,
    ];
    return {
      checked: true,
      jsBytes: Buffer.byteLength(inputs.js),
      cssBytes: Buffer.byteLength(css),
      // What the bundle would require of the native shell (manifest.json requires): the OTA
      // fingerprint (src/fingerprint.ts) hashes this surface without writing a bundle.
      surface: {
        ...(intl ? { intl } : {}),
        modules: runtimeModules,
        ...moduleRequirements,
        ...(native ? { native } : {}),
        views: viewRequires(views, viewList),
        ...(requiredPermissions.length ? { permissions: requiredPermissions } : {}),
      },
      ...(warnings.length ? { warnings } : {}),
      ...(lowering.dropped?.length && { webOnly: webOnlyReport(lowering.dropped) }),
    };
  }
  if (!fontsFinished) {
    ({ css: appCss, fonts: fontFaces, files: fontFiles, sources: fontSources } = fonts.finish(css, outDir));
  }
  // The compiler of a feature's Intl library: missing, it stops the build here and not after the long part of it.
  if (intl?.library) androidNdk(intl.apis, intlUses);
  const intlLink = intl && (await intlSdk(opts.root, target, intl));
  const { js: shell, qrlChunkCount, extraChunks: splitChunks } = prepareBootShell(inputs, previews, tools);
  const seenWorkerHbc = new Set<string>();
  const uniqueWorkerChunks = (inputs.bundle.workerChunks ?? [])
    .filter((w) => {
      if (seenWorkerHbc.has(w.hbcRel)) return false;
      seenWorkerHbc.add(w.hbcRel);
      return true;
    })
    .map((w) => ({
      logicalId: w.hbcRel.slice('chunks/'.length, -'.hbc'.length),
      jsRel: w.jsRel,
      hbcRel: w.hbcRel,
      code: w.code,
      sourceUrl: w.sourceUrl ?? w.jsRel,
      sourceMap: w.sourceMap ?? null,
      chunkFileName: w.chunkFileName,
      firstLineColShift: 0,
      isWorker: true as const,
    }));
  const extraChunks: NativeExtraChunk[] = [...splitChunks, ...uniqueWorkerChunks];
  const intlPrefix = intlLink ? intlBootstrap(intlLink) : '';
  const js = intlPrefix + shell;
  const intlLineShift = intlPrefix ? intlPrefix.split('\n').length - 1 : 0;
  writeFileSync(join(outDir, 'app.css'), appCss);
  const emitted = images.emit(outDir);
  const {
    files,
    chunks: emittedChunks,
    debugIds,
    frameIdentity,
    ...compiled
  } = compileNative(hermes, target, outDir, js, extraChunks);
  let symbolsDir: string | undefined;
  if (emitSymbols) {
    symbolsDir = join(opts.out, 'symbols', target);
    const defaultMapDir = resolve(opts.root, 'dist');
    const chunkMapDir = (fileName?: string) =>
      fileName ? dirname(resolve(opts.root, 'dist', fileName)) : defaultMapDir;
    const bundleInputs: BundleSourceMapInput[] = [
      {
        hbcRel: 'app.hbc',
        sourceUrl: 'app.js',
        hbcSha256: files['app.hbc'],
        debugId: debugIds['app.hbc'],
        jsMap: inputs.split?.entrySourceMap ?? null,
        jsMapDir: chunkMapDir(inputs.split?.entryChunkFileName),
        lineShift: intlLineShift,
        firstLineColShift: inputs.split?.entryPrefixCols ?? 0,
      },
      ...extraChunks.map((c) => ({
        hbcRel: c.hbcRel,
        sourceUrl: c.sourceUrl ?? c.jsRel,
        hbcSha256: files[c.hbcRel],
        debugId: debugIds[c.hbcRel],
        jsMap: c.sourceMap ?? null,
        jsMapDir: chunkMapDir(c.chunkFileName),
        lineShift: 0,
        firstLineColShift: c.firstLineColShift ?? 0,
      })),
    ];
    emitProductionSymbols({
      root: opts.root,
      target,
      renderer: opts.renderer ?? (react ? 'react' : 'octane'),
      bundleDir: outDir,
      symbolsDir,
      hbcIdentity: compiled.hbcFnv,
      hermesBytecode: compiled.hermesBytecode,
      bundles: bundleInputs,
    });
  } else if (!dev && !opts.checkOnly) {
    rmSync(join(opts.out, 'symbols', target), { recursive: true, force: true });
  }
  const res: Record<string, any> = {
    dir: outDir,
    ...compiled,
    ...(symbolsDir ? { symbols: symbolsDir, debugIds } : {}),
    cssBytes: Buffer.byteLength(appCss),
    hermescWarnings: compiled.warnings.length,
    assets: Object.keys(emitted.manifest).length,
    ...(emittedChunks.length ? { chunks: emittedChunks } : {}),
    webFetch,
    elementApi,
    media,
    viewRef,
    webCrypto,
    fonts: Object.keys(fontFiles),
  };
  // bake.config.ts css.webOnly: what this target's stylesheet leaves out, by entry.
  if (lowering.dropped?.length) res.webOnly = webOnlyReport(lowering.dropped);
  // What the bundle uses, for the runtime and its package to provide (compat.ts): the batch ops
  // its writer sends, the events it listens to, the CSS properties it declares and, in a packaged
  // app, each native.<Module>.<member> it calls (checked here against the package's modules).
  const style = new Set([...cssProperties(css), ...inline.flatMap((s) => [...cssProperties(s.css)])]);
  const native = nativeSigs();
  const requires = bundleRequires({
    events: [...events],
    style: [...style],
    // The runtime globals behind what the bundle installs (compat.ts requires.globals).
    globals: [
      ...(bundle.binaryFetch ? ['binary-fetch'] : []),
      ...(webCrypto ? ['crypto'] : []),
      ...(webSocket ? ['websocket'] : []),
      ...(dialogs ? ['dialogs'] : []),
      ...(matchMedia ? ['match-media'] : []),
      ...(visibility ? ['visibility'] : []),
      ...(customProperties ? ['custom-properties'] : []),
      ...(emittedChunks.length ? ['lazy-chunks'] : []),
      ...(uniqueWorkerChunks.length ? ['worker'] : []),
      ...(qrlChunkCount > 0 ? ['resumable-qrl'] : []),
      // The start call names APIs that the binary may not have. A 0.13 binary has the call and throws for them.
      ...(intlPrefix ? ['intl-apis'] : []),
    ],
    modules: runtimeModules,
    ...moduleRequirements,
    views: viewRequires(views, viewList),
    ...(requiredPermissions.length ? { permissions: requiredPermissions } : {}),
    ...(native ? { native } : {}),
    ...(pkg
      ? {
          packageId: pkg.id,
          nativeBuild: pkg.nativeBuild,
          runtime: pkg.runtimeDeclared ? pkg.runtime : undefined,
        }
      : {}),
  });
  const plan = framePlan(previews, opts.locales ?? []);
  const frameInput = {
    target,
    outDir,
    appCss,
    hbcFnv: compiled.hbcFnv,
    hbcIdentity: frameIdentity,
    bake: opts.bake,
    excluded,
  };
  const {
    metadata: { frame, ...screenMetadata },
    report,
    files: frameFiles,
    warnings: frameWarnings,
    notes: frameNotes,
  } = emitFrames(frameInput, previews, plan, prefetches);
  res.frame = report;
  const hashes = { ...files, 'app.css': sha256(appCss), ...fontFiles, ...emitted.files, ...frameFiles };
  res.requires = requires;
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify(
      {
        target,
        renderer: NATIVE_RENDERER,
        // Host command protocol the native core must understand (OTA gates on it). 3 = template
        // programs (mount-template*) in the BakeBuffer batch stream, 1 = per-host commands only.
        hostProtocol: COMPAT.hostProtocol,
        // The renderer batch stream app.hbc writes (native/rust/schema/batch.oschema), in every
        // batch header; `requires.batch` says which ops (by name and shape) it may contain.
        batchDigest: BATCH_DIGEST,
        // Hermes bytecode version of app.hbc: the native runtime refuses other versions.
        hermesBytecode: compiled.hermesBytecode,
        ...(react ? { react: version } : { octane: version }),
        files: Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        ...(resumable ? { resumable: resumableWake === 'frame' ? true : resumableWake } : {}),
        ...(qrlChunkCount > 0 ? { resumableQrl: qrlChunkCount } : {}),
        ...(emittedChunks.length ? { chunks: emittedChunks.map((c) => c.id).sort() } : {}),
        assets: emitted.manifest,
        // The @font-face faces hosts register (app-scoped) before the first frame, in source
        // order: descriptors, sources (url: a file in this directory) and `css`, the canonical rule
        // body every host parses (bake_css::parse_font_face). See native/rust/schema/README.md.
        fonts: fontFaces,
        // Names the app inside its process: hosts save the choice of setLocale() under it.
        ...(app ? { app } : {}),
        // The first configured locale is the default.
        ...(opts.locales?.length ? { locales: opts.locales } : {}),
        ...(intl ? { intl } : {}),
        // Declared default launch screen (createRouter / registerScreen / bake.config.ts).
        ...(declaredScreens ? { defaultScreen: declaredScreens.defaultScreen } : {}),
        ...(opts.prefetch !== false && opts.prefetchTokenRefresh
          ? { prefetchTokenRefresh: opts.prefetchTokenRefresh }
          : {}),
        ...manifestViewportFit(target, opts.viewportFit),
        frame,
        requires,
        ...screenMetadata,
      },
      null,
      2,
    ),
  );
  if (moduleCheck.warnings.length) res.warnings = [...(res.warnings ?? []), ...moduleCheck.warnings];
  if (sourceWarnings.length) res.warnings = [...(res.warnings ?? []), ...new Set(sourceWarnings)];
  if (prefetches.warnings.length) res.warnings = [...(res.warnings ?? []), ...prefetches.warnings];
  const bakeWarnings = previews.warnings.length ? previews.warnings : frameWarnings;
  if (bakeWarnings.length) res.warnings = [...(res.warnings ?? []), ...bakeWarnings];
  if (frameNotes.length) res.warnings = [...(res.warnings ?? []), ...frameNotes];
  if (opts.verifyAdoption) verifyFrames(frameInput, plan);
  res.registration = linkModules(
    opts.root,
    target,
    requires.modules!,
    linkedViews,
    opts.androidMinSdk,
    ownModules,
    appCalls,
    unpinned.length ? undefined : opts.pendingRegistration,
    opts.iosMinimumOSVersion,
    opts.permissions,
    intlLink,
    opts.appIds,
  );
  failUnpinned();
  // The third-party notices of what the bundle contains (the packages of its modules, the fonts
  // it carries, bake.config.ts notices), next to app.hbc: the host ships them with the bundle.
  const notices = writeBundleNotices(
    opts,
    outDir,
    `${target} bundle`,
    opts.hermesc ? 'app.hbc' : 'app.js',
    [...chunks.flatMap((c: any) => c.moduleIds ?? []), ...fontSources],
    [
      ...nativeDepComponents(nativeDeps.libraries, `the ${target} host (app native modules)`),
      // Everything inside the FormatJS library, and the language data (tools/release/formatjs-notices.ts).
      ...(intlLink ? intlNotices(readNoticesJson(join(intlLink.sdk, NOTICES_JSON)), target, intl!.library) : []),
    ],
  );
  if (notices.warnings.length) res.warnings = [...(res.warnings ?? []), ...notices.warnings];
  if (intlUses.length) res.intlUses = intlUses;
  // What a host ships (--json: tools copy these; the bundle directory is the OTA unit).
  res.artifacts = Object.fromEntries(
    [
      'app.hbc',
      ...(emittedChunks.length ? ['chunks'] : []),
      ...plan.frameFiles,
      ...(declaredScreens ? ['frames'] : []),
      'app.css',
      'manifest.json',
      'assets',
      ...Object.keys(fontFiles),
      NOTICES,
      NOTICES_JSON,
    ]
      .filter((f) => existsSync(join(outDir, f)))
      .map((f) => [f, resolve(outDir, f)]),
  );
  // Android: the APK asset directory the host's BakeNativeBundle.Asset(path) reads (examples/android).
  if (target === 'android') res.assetPath = 'bakenative/app';
  opts.writeNativeApp?.(join(outDir, 'native-app'), target);
  if (devState)
    Object.assign(res, {
      kind: 'full',
      state: devState,
      devModules:
        dev && intlLineShift > 0 ? dev.modules.map((m) => ({ ...m, line: m.line + intlLineShift })) : dev?.modules,
    });
  return res;
}
