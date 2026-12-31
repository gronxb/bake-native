import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { BAKED_FLAG_LIGHT_ONLY, encodeBaked } from '@bake-native/core/host';
import { firstScreenBakeError } from './build-checks.ts';
import type { CaughtRenderError, NativePreviews } from './build-preview.ts';
import type { NativePrefetchMap, PrefetchSpec } from './build-prefetch.ts';
import { sha256 } from './native-chunks.ts';

interface Frame {
  file: string;
  format: 'baked';
  hbcFnv: string;
  target: string;
  width: number;
  height: number;
  nodes: number;
  bytes: number;
  prefetch?: PrefetchSpec[];
}

interface FrameSet {
  frame: Frame | null;
  notFound?: Frame;
  defaultGroup?: string;
  groups?: Record<string, { default: string }>;
  screens?: Record<
    string,
    (Frame | { baked: false }) & { group?: string; params?: string[]; search?: string[]; prefetch?: PrefetchSpec[] }
  >;
}

const routeFrameFile = (routeKey: string): string => {
  const trimmed = routeKey.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return 'frames/__index.baked';
  const segs = trimmed.split('/');
  if (segs.length === 1 && !segs[0].startsWith('$')) return `frames/${segs[0]}.baked`;
  return `frames/${segs.map((seg) => (seg.startsWith('$') ? `param_${seg.slice(1)}` : seg)).join('__')}.baked`;
};

const hasCaughtErrors = (p?: { caughtErrors?: readonly CaughtRenderError[] } | null): boolean =>
  Boolean(p?.caughtErrors?.length);

function caughtFrameWarning(err: CaughtRenderError, label: string): string {
  const prefix = label === '__notFound' ? 'notFound screen: ' : label ? `screen "${label}": ` : '';
  const boundary = err.boundary ? `ErrorBoundary "${err.boundary}"` : 'An error boundary';
  return `warning: ${prefix}${boundary} caught a render error during first-frame baking: ${err.message} (skipping baked first frame)`;
}

export function framePlan(
  { preview, declaredScreens, screenPreviews, notFoundPreview }: NativePreviews,
  locales: string[],
) {
  const registeredHasNotFound = Boolean(preview.registeredScreens?.hasNotFound);
  const registeredFiles = preview.registeredScreens?.files ?? {};
  const defaultScreenIsBaked = Boolean(
    declaredScreens &&
    declaredScreens.entries.find((e) => e.name === declaredScreens.defaultScreen)?.bake !== false &&
    !hasCaughtErrors(screenPreviews?.get(declaredScreens.defaultScreen) ?? preview),
  );
  const singleScreenIsBaked = !declaredScreens && !hasCaughtErrors(preview);
  const notFoundIsBaked = Boolean(declaredScreens && registeredHasNotFound && !hasCaughtErrors(notFoundPreview));
  const fileFor = (name: string) => registeredFiles[name] ?? routeFrameFile(name);
  const frameFiles = [
    ...(singleScreenIsBaked || defaultScreenIsBaked ? ['frame.baked'] : []),
    ...(declaredScreens?.entries
      .filter((e) => e.bake !== false && !hasCaughtErrors(screenPreviews?.get(e.name)))
      .map((e) => fileFor(e.name)) ?? []),
    ...(notFoundIsBaked ? ['frames/__notFound.baked'] : []),
  ];
  // One first screen, baked in locales[0]. The core gives a host no first screen in another
  // language, until per-locale baking returns (docs/design/first-screen-locales.md).

  return { frameFiles, fileFor, registeredHasNotFound, declaredScreens, defaultScreenIsBaked, locales };
}

interface FrameInput {
  target: string;
  outDir: string;
  appCss: string;
  hbcFnv: string;
  hbcIdentity: bigint;
  bake: boolean;
  excluded: boolean;
}

/**
 * The stylesheet a baked frame embeds: `app.css`, then the sheets the layout preview registered.
 * The preview registers the app's stylesheet itself (host-runtime.js mountNative), as `previewCss`
 * (its text before `@font-face` URLs are rewritten), so that copy is left out: a second copy after
 * the host's keyed `app.css` would shadow `bake dev`'s CSS-only updates.
 */
export function frameCss(appCss: string, sheets: readonly string[], previewCss = appCss): string {
  const own = sheets.filter((sheet) => sheet !== appCss && sheet !== previewCss);
  return [appCss, ...own].filter(Boolean).join('\n');
}

export function emitFrames(
  { target, outDir, appCss, hbcFnv, hbcIdentity, bake, excluded }: FrameInput,
  { preview, notFoundPreview, screenPreviews, vp }: NativePreviews,
  { declaredScreens, fileFor, registeredHasNotFound }: ReturnType<typeof framePlan>,
  prefetches?: NativePrefetchMap,
) {
  const files: Record<string, string> = {};
  const metadata: FrameSet = { frame: null };
  const warnings: string[] = [];
  const notes: string[] = [];
  if (excluded)
    return { files, metadata, warnings, notes, report: { ms: 0, log: 'not baked: bake.config.ts bake: false' } };
  const hasContent = declaredScreens
    ? [...screenPreviews.values()].some((p) => p.mockBn?._root?.children?.length > 0) ||
      Boolean(notFoundPreview?.mockBn?._root?.children?.length)
    : preview.mockBn?._root?.children?.length > 0;
  if (!bake && !hasContent && !declaredScreens && !hasCaughtErrors(preview))
    return { files, metadata, warnings, notes, report: null };

  const t0 = performance.now();
  const [width, height] = vp;
  const lightOnly: string[] = [];
  function writeFrame(p: NativePreviews['preview'], file: string, isDefault = false): Frame {
    const bytes = encodeBaked(p.mockBn._root, {
      flags: p.mockBn?._stats?.readsColorScheme ? BAKED_FLAG_LIGHT_ONLY : 0,
      cssSource: frameCss(appCss, p.mockBn?._stats?.stylesheets ?? [], p.css),
      hbcIdentity,
      refWidth: width,
      refHeight: height,
    });
    writeFileSync(join(outDir, file), bytes);
    files[file] = sha256(bytes);
    if (p.mockBn?._stats?.readsColorScheme) lightOnly.push(file);
    if (isDefault) {
      writeFileSync(join(outDir, 'frame.baked'), bytes);
      files['frame.baked'] = files[file];
    }
    return {
      file,
      format: 'baked',
      hbcFnv,
      target,
      width,
      height,
      nodes: p.mockBn._stats.nodesCreated,
      bytes: bytes.length,
    };
  }

  let log: string;
  if (declaredScreens) {
    const registered = preview.registeredScreens;
    const screens: NonNullable<FrameSet['screens']> = {};
    const summaries: string[] = [];
    if (
      declaredScreens.entries.some((s) => s.bake !== false && !hasCaughtErrors(screenPreviews.get(s.name))) ||
      (registeredHasNotFound && notFoundPreview && !hasCaughtErrors(notFoundPreview))
    )
      mkdirSync(join(outDir, 'frames'), { recursive: true });
    for (const { name, bake: screenBake } of declaredScreens.entries) {
      const group = registered?.screenGroups?.[name];
      const params = registered?.params?.[name];
      const search = registered?.search?.[name];
      const route = {
        ...(group ? { group } : {}),
        ...(params?.length ? { params } : {}),
        ...(search?.length ? { search } : {}),
      };
      const screenPreview = screenPreviews.get(name);
      if (screenBake === false) {
        screens[name] = { baked: false, ...route };
        summaries.push(`${name}=dynamic(bake:false)`);
        continue;
      }
      if (hasCaughtErrors(screenPreview)) {
        for (const err of screenPreview!.caughtErrors!) warnings.push(caughtFrameWarning(err, name));
        screens[name] = { baked: false, ...route };
        summaries.push(`${name}=skipped(error-boundary)`);
        continue;
      }
      if (!bake && (screenPreview?.mockBn?._root?.children?.length ?? 0) === 0) {
        screens[name] = { baked: false, ...route };
        summaries.push(`${name}=dynamic(bake:false)`);
        continue;
      }
      const isDefault = name === declaredScreens.defaultScreen;
      const frame = writeFrame(screenPreview!, fileFor(name), isDefault);
      const screenPrefetch = prefetches?.byScreen.get(name);
      const withPrefetch = screenPrefetch?.length ? { prefetch: screenPrefetch } : {};
      screens[name] = { ...frame, ...route, ...withPrefetch };
      if (isDefault) metadata.frame = { ...frame, ...route, ...withPrefetch, file: 'frame.baked' };
      summaries.push(
        `${name}=${frame.bytes} B (${frame.nodes} nodes${screenPrefetch?.length ? `, ${screenPrefetch.length} prefetch` : ''})`,
      );
    }
    if (registeredHasNotFound && notFoundPreview) {
      if (hasCaughtErrors(notFoundPreview)) {
        for (const err of notFoundPreview.caughtErrors!) warnings.push(caughtFrameWarning(err, '__notFound'));
        summaries.push('__notFound=skipped(error-boundary)');
      } else {
        const frame = writeFrame(notFoundPreview, 'frames/__notFound.baked');
        metadata.notFound = frame;
        summaries.push(`__notFound=${frame.bytes} B (${frame.nodes} nodes)`);
      }
    }
    if (registered?.groups && Object.keys(registered.groups).length > 0) {
      metadata.defaultGroup = registered.defaultGroup ?? Object.keys(registered.groups)[0];
      metadata.groups = registered.groups;
    }
    metadata.screens = screens;
    log = `Signal Engine first-screen snapshots (${declaredScreens.names.length} screens${registeredHasNotFound ? ' + notFound' : ''}, default=${declaredScreens.defaultScreen}): ${summaries.join(', ')}`;
  } else if (hasCaughtErrors(preview)) {
    for (const err of preview.caughtErrors!) warnings.push(caughtFrameWarning(err, ''));
    log = 'not baked: ErrorBoundary caught a render error during first-frame preview';
  } else {
    const frame = writeFrame(preview, 'frame.baked');
    metadata.frame = prefetches?.single?.length ? { ...frame, prefetch: prefetches.single } : frame;
    log = `Signal Engine frame.baked: ${frame.bytes} B (${frame.nodes} nodes${prefetches?.single?.length ? `, ${prefetches.single.length} prefetch` : ''})`;
  }
  if (lightOnly.length) notes.push(lightOnlyNote(lightOnly));
  return { files, metadata, warnings, notes, report: { ms: performance.now() - t0, log } };
}

/** What a first render that asked for the color scheme costs, and how to keep the fast first screen. */
function lightOnlyNote(files: string[]): string {
  return `note: light mode only: ${files.join(', ')}. The first render reads the color scheme (useColorScheme() or matchMedia()), so in dark mode this screen starts without its baked first screen. Use CSS (@media (prefers-color-scheme: dark)) to keep it in both.`;
}

export function verifyFrames(
  { target, outDir, hbcFnv }: Pick<FrameInput, 'target' | 'outDir' | 'hbcFnv'>,
  {
    declaredScreens,
    fileFor,
    frameFiles,
    registeredHasNotFound,
    defaultScreenIsBaked,
    locales,
  }: ReturnType<typeof framePlan>,
) {
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'));
  if (declaredScreens) {
    if (manifest.defaultScreen !== declaredScreens.defaultScreen) {
      throw firstScreenBakeError(
        target,
        `The manifest defaultScreen (${JSON.stringify(manifest.defaultScreen)}) does not match ${JSON.stringify(declaredScreens.defaultScreen)}.`,
      );
    }
    if (defaultScreenIsBaked) {
      if (
        manifest.frame?.file !== 'frame.baked' ||
        manifest.frame.hbcFnv !== hbcFnv ||
        manifest.frame.target !== target ||
        manifest.files?.['frame.baked'] !== sha256(readFileSync(join(outDir, 'frame.baked')))
      ) {
        throw firstScreenBakeError(target, `The manifest does not pair frame.baked with this bundle.`);
      }
    } else if (manifest.frame !== null || existsSync(join(outDir, 'frame.baked'))) {
      throw firstScreenBakeError(
        target,
        `Bundles whose default screen sets bake: false must leave manifest.frame = null and omit root frame.baked.`,
      );
    }
    if (registeredHasNotFound) {
      const nfRel = 'frames/__notFound.baked';
      const nfEntry = manifest.notFound;
      if (
        nfEntry?.file !== nfRel ||
        nfEntry.hbcFnv !== hbcFnv ||
        nfEntry.target !== target ||
        manifest.files?.[nfRel] !== sha256(readFileSync(join(outDir, nfRel)))
      ) {
        throw firstScreenBakeError(target, `The manifest does not pair ${nfRel} with this bundle.`);
      }
    }
    for (const s of declaredScreens.entries) {
      const entry = manifest.screens?.[s.name];
      if (s.bake === false) {
        if (entry?.baked !== false || entry?.file !== undefined) {
          throw firstScreenBakeError(
            target,
            `Screen "${s.name}" opted out (bake: false) and must record { baked: false } without a baked file.`,
          );
        }
        continue;
      }
      const relFile = fileFor(s.name);
      if (
        entry?.file !== relFile ||
        entry.hbcFnv !== hbcFnv ||
        entry.target !== target ||
        manifest.files?.[relFile] !== sha256(readFileSync(join(outDir, relFile)))
      ) {
        throw firstScreenBakeError(
          target,
          `The manifest does not pair ${relFile} with this bundle for screen "${s.name}".`,
        );
      }
    }
  } else {
    const entry = manifest.frame;
    if (
      entry?.file !== 'frame.baked' ||
      entry.hbcFnv !== hbcFnv ||
      entry.target !== target ||
      manifest.files?.['frame.baked'] !== sha256(readFileSync(join(outDir, 'frame.baked')))
    ) {
      throw firstScreenBakeError(target, `The manifest does not pair frame.baked with this bundle.`);
    }
  }
}
