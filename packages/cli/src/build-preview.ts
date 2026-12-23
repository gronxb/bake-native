import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { firstScreenErrors, rootPropErrors, stackFrames } from './first-screen-report.ts';
import { findImportChain, pageListIssues, rootPropParams } from '@bake-native/compiler';
import type { BuildTools } from './build-bundle.ts';
import { devOnlyRead, sourceLookups } from './build-hmr.ts';
import type { NativeSources } from './build-sources.ts';
import { createContext, runInContext } from 'node:vm';
import { createMockHost, encodeBaked } from '@bake-native/core/host';
import { type BuildFinding, failClosed, throwErrors, firstScreenBakeError, lintCSS } from './build-checks.ts';
import { bakePreludeSource } from './build-hermes.ts';
import { compareSamples, type OpenRead, type Sample } from './first-screen-samples.ts';

export interface CaughtRenderError {
  message: string;
  stack: string;
  componentStack?: string;
  boundary?: string;
}

// Evaluate the initial native bundle in Node VM with the Signal Engine mock host (`__bn`),
// capturing the exact first-screen node tree + scoped CSS stylesheets for the binary `frame.baked`.
export function previewCommit(
  code: string,
  file: string,
  css: string,
  target: string,
  baking: boolean,
  viewport: number[] = [393, 852],
  screenName?: string,
  strong = false,
  lazyChunkCode?: Map<string, string>,
  captureCaughtErrors = true,
  sample: Sample = {},
) {
  const context = createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });
  const mockBn = createMockHost({
    platform: target,
    evalChunk: lazyChunkCode
      ? (chunkId: string) => {
          const chunkSrc = lazyChunkCode.get(chunkId);
          if (chunkSrc === undefined) {
            throw new Error(`chunk not found: ${chunkId}`);
          }
          runInContext(chunkSrc, context, { timeout: 5000, filename: chunkId });
        }
      : undefined,
  });
  context.__bn = mockBn;
  context.__bnPlatform = target;
  // Web screen discovery runs mount effects too. Only the per-screen probe records requests.
  if (target === 'web') {
    mockBn.fetchStart = () => new Promise(() => {});
    context.__bakeRecordPrefetchProbe = () => {};
  }
  context.__bnViewport = { width: viewport[0], height: viewport[1] };
  context.__bakeAppCss = css || '';
  if (captureCaughtErrors) context.__bakeCaptureCaughtErrors = true;
  if (screenName !== undefined) context.__bnScreen = screenName;
  if (baking) {
    context.__bakeBakePreview = true;
    // The bake's traps (bake-prelude.js): every value the first render reads that a baked first
    // screen cannot know (time, randomness, Intl, dialogs, the host's props) is recorded, and the
    // render fails with all of them (FirstScreenReads), those of module initialization included.
    context.__bakeBaking = true;
    if (strong) context.__bakeStrictBake = true;
    context.__bakeSample = sample;
  }
  runInContext(
    `
    const posts = [];
    globalThis.console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
    globalThis.performance = { now: () => 0, mark() {} };
    globalThis.setTimeout = () => 0;
    globalThis.clearTimeout = () => {};
    globalThis.setInterval = () => 0;
    globalThis.clearInterval = () => {};
    globalThis.requestAnimationFrame = () => 0;
    globalThis.cancelAnimationFrame = () => {};
    globalThis.queueMicrotask = (callback) => {
      if (typeof callback !== 'function') throw new TypeError('expected a microtask callback');
      Promise.resolve().then(callback).catch(() => {});
    };
    globalThis.__host = { post(channel, json) {
      if (channel === 'batch' || channel === 'styles' || channel === 'firstScreenProps' || channel === 'caughtError') posts.push([String(channel), String(json)]);
    } };
  `,
    context,
  );
  if (baking) runInContext(readFileSync(bakePreludeSource, 'utf8'), context, { filename: 'bake-prelude.js' });
  let loadError: string | undefined, stack: string | undefined, hostErrors: BuildFinding[] | undefined;
  let reads: { what: string; stack: string; load?: boolean }[] | undefined;
  /** The error the render threw after its reads (FirstScreenReads' cause). */
  let cause: ReturnType<typeof evaluationError> | undefined;
  try {
    runInContext(code, context, { timeout: 5000, filename: 'app.js' });
  } catch (error: any) {
    ({ loadError, stack } = evaluationError(error));
    try {
      hostErrors = JSON.parse(JSON.stringify(error?.bakeHostErrors ?? null))?.map(hostError);
    } catch {}
    try {
      if (error?.name === 'FirstScreenReads') {
        reads = JSON.parse(JSON.stringify(error.reads ?? []));
        if (error.cause !== undefined) cause = evaluationError(error.cause);
      }
    } catch {}
  }
  const posts: [string, string][] = JSON.parse(runInContext('JSON.stringify(posts)', context, { timeout: 5000 }));
  const registeredScreens: {
    names: string[];
    defaultScreen: string;
    files?: Record<string, string>;
    defaultGroup?: string;
    groups?: Record<string, { default: string }>;
    screenGroups?: Record<string, string>;
    hasNotFound?: boolean;
    unbaked?: string[];
    params?: Record<string, string[]>;
    search?: Record<string, string[]>;
  } | null = JSON.parse(
    runInContext('JSON.stringify(globalThis.__bnRegisteredScreens ?? null)', context, { timeout: 5000 }),
  );
  return {
    file,
    css,
    target,
    posts,
    mockBn,
    registeredScreens,
    hasCommit: mockBn._stats.commits > 0 || mockBn._root.children.length > 0 || posts.some(([ch]) => ch === 'batch'),
    loadError,
    stack,
    hostErrors,
    reads,
    cause,
    /** Reads that are refused only when their value is on the screen (first-screen-samples.ts). */
    openReads: (baking
      ? JSON.parse(runInContext('JSON.stringify(globalThis.__bakeBake.openReads)', context, { timeout: 5000 }))
      : []) as OpenRead[],
    // The root's prop reads in the first render (bake-prelude.js bakeProps), checked against its
    // parameter defaults.
    propReads: posts
      .filter(([channel]) => channel === 'firstScreenProps')
      .flatMap(([, json]) => JSON.parse(json) as { key: string; stack: string }[]),
    // Render errors caught by ErrorBoundaries (React getDerivedStateFromError / componentDidCatch,
    // Octane @try/@catch) during the first-frame render.
    caughtErrors: posts
      .filter(([channel]) => channel === 'caughtError')
      .map(([, json]) => JSON.parse(json) as CaughtRenderError),
  };
}

/** What an evaluation prepared, as text two evaluations can be compared by: the bytes of its first
 *  screen, and the screens and errors that decide whether there is one. */
function preparedScreen(p: ReturnType<typeof previewCommit>): string {
  let bytes: string;
  try {
    bytes = Buffer.from(
      encodeBaked(p.mockBn._root, {
        cssSource: [p.css, ...p.mockBn._stats.stylesheets].join('\n'),
        hbcIdentity: '0',
        refWidth: 1,
        refHeight: 1,
      }),
    ).toString('base64');
  } catch (error) {
    bytes = String(error);
  }
  const caught = p.caughtErrors.map((e) => e.message);
  return JSON.stringify([bytes, p.registeredScreens, p.loadError, p.cause?.loadError, caught, p.propReads]);
}

/** An error the bundle's evaluation threw (from the VM's realm: read defensively). */
function evaluationError(error: any) {
  let reason = '';
  let stack: string | undefined;
  try {
    reason = String(error?.message ?? error).split('\n')[0];
    stack = String(error?.stack ?? '');
  } catch {}
  return {
    loadError: `could not evaluate the initial native bundle for the layout check${reason ? `: ${reason}` : ''}`,
    stack,
  };
}

function hostError({ at, id, message }: { at: unknown; id: unknown; message: unknown }): BuildFinding {
  const place = /^(.*):(\d+):(\d+)$/.exec(String(at));
  return {
    id: String(id),
    file: place?.[1] ?? String(at),
    line: Number(place?.[2] ?? 1),
    column: Number(place?.[3] ?? 1),
    message: String(message),
  };
}

const isAppFrame = (file: string): boolean =>
  !/(^|\/)(node_modules|\.bake|packages\/(?:core|octane|react))\//.test(file) && file !== 'app.js';

export function formatCaughtError(
  err: CaughtRenderError,
  entry: string,
  label: string,
  where?: (line: number, column: number) => { file: string; line: number; column: number } | null | undefined,
): string {
  const mapped = where
    ? stackFrames(err.stack)
        .map((f) => where(f.line, f.column))
        .filter((pos): pos is { file: string; line: number; column: number } => Boolean(pos))
    : [];
  const at = mapped.find((pos) => pos.file.startsWith('src/')) ?? mapped.find((pos) => isAppFrame(pos.file));
  const prefix = label === '__notFound' ? 'notFound screen: ' : label ? `screen "${label}": ` : '';
  const boundary = err.boundary ? `ErrorBoundary "${err.boundary}"` : 'An error boundary';
  return `${prefix}${at?.file ?? entry}:${at?.line ?? 1}:${at?.column ?? 1}: ${boundary} caught a render error during first-frame baking: ${err.message}`;
}

interface PreviewOptions {
  root: string;
  locale?: string;
  baked: boolean;
  excluded?: boolean;
  verifyAdoption?: boolean;
  strictPreview?: boolean;
  viewport?: string;
  screens?: {
    names: string[];
    defaultScreen: string;
    entries: { name: string; entry?: string; default: boolean; bake?: boolean }[];
    allHaveEntries: boolean;
  };
}

export type NativePreviews = ReturnType<typeof previewScreens>;

export function previewScreens(
  opts: PreviewOptions,
  target: string,
  { react, parseAst, postcss }: BuildTools,
  { js, css, split, chunks, dev, lintTarget, bundle }: NativeSources,
) {
  const lazyChunkCode = split?.lazyChunkCode;
  // Keep the static findings so failClosed can suppress duplicate first-commit findings.
  const errors = [...bundle.errors];
  const warnings: string[] = [];
  // The first commit (cascade, user-agent styles, live markup): once the sources are clean.
  // An app the build bakes is previewed as the bake renders it: prepared, no refs or effects.
  const { baked, excluded } = opts;
  const captureCaught = !excluded;
  const source = react ? 'src/App.tsx' : 'src/App.tsrx';
  const vpParts = String(opts.viewport || '800x600')
    .split('x')
    .map(Number);
  const vp = [vpParts[0] || 800, vpParts[1] || 600];
  let declaredScreens = opts.screens?.entries?.length ? opts.screens : null;
  const screenPreviews = new Map<string, ReturnType<typeof previewCommit>>();
  let notFoundPreview: ReturnType<typeof previewCommit> | null = null;
  let preview: ReturnType<typeof previewCommit>;
  // Strong (compiler.strong, verifyAdoption, strictPreview) also traps local calendar reads and the
  // presence or enumeration of the host's props.
  const strong = opts.strictPreview === true || opts.verifyAdoption === true;
  let lookups: ReturnType<typeof sourceLookups> | undefined;
  /** A baked preview's failures, in order: host errors, the values its first render read that a
   *  baked first screen cannot know (one error per place, first-screen-report.ts), then a render
   *  that failed or committed nothing. `label`: the screen, or '' for the app's one. */
  const checkBake = (p: ReturnType<typeof previewCommit>, entry: string, label: string) => {
    if (p.hasCommit) errors.push(...pageListIssues(p, postcss));
    if (!baked) {
      if (!excluded && p.caughtErrors.length) {
        const rootFile = relative(opts.root, resolve(opts.root, entry)).replaceAll('\\', '/');
        lookups = dev
          ? sourceLookups(chunks, opts.root, dev, rootFile)
          : (lookups ??= sourceLookups(chunks, opts.root));
        for (const err of p.caughtErrors) {
          warnings.push(`warning: ${formatCaughtError(err, entry, label, lookups.where)} (skipping baked first frame)`);
        }
      }
      return;
    }
    if (p.hostErrors?.length) throwErrors(p.hostErrors, target);
    // The root component is the screen's own entry module (screens: { name: { entry } }), else
    // src/App.tsx / src/App.tsrx.
    const rootFile = relative(opts.root, resolve(opts.root, entry)).replaceAll('\\', '/');
    lookups = dev ? sourceLookups(chunks, opts.root, dev, rootFile) : (lookups ??= sourceLookups(chunks, opts.root));
    // A bake dev bundle has React's development build, which reads the clock (its profiler) and
    // freezes the props of every element. Those are not the app's reads: no build that ships has them.
    const reads = dev ? p.reads?.filter((r) => !devOnlyRead(r.stack, lookups!)) : p.reads;
    // Only such reads: the render failed on its own error (their cause), or did not fail.
    const { loadError, stack } = p.reads && !reads!.length ? (p.cause ?? {}) : p;
    const params = react
      ? existsSync(join(opts.root, rootFile))
        ? react.reactRootParams(join(opts.root, rootFile), rootFile)
        : null
      : lookups.chunk
        ? rootPropParams(parseAst(lookups.chunk.code), (start: number) => lookups!.at(start)?.file === rootFile)
        : null;
    const locale = opts.locale ?? null;
    // Values of the build machine that the screen may show without a refused read: kept while a
    // module loads, or local time. Evaluated again only when there are any.
    const open = dev ? p.openReads.filter((r) => !devOnlyRead(r.stack, lookups!)) : p.openReads;
    const compared = compareSamples(open, open.length ? preparedScreen(p) : '', (sample) =>
      preparedScreen(
        previewCommit(
          js,
          entry,
          css,
          target,
          true,
          vp,
          label || undefined,
          strong,
          lazyChunkCode,
          captureCaught,
          sample,
        ),
      ),
    );
    const refused = [...(reads ?? []), ...(compared.screen === 'differs' ? compared.reads : [])];
    throwErrors(
      [
        ...rootPropErrors(
          react ? params?.params : params,
          [{ locale, reads: p.propReads }],
          react && params?.at ? { ...lookups, at: params.at } : lookups,
          strong,
        ),
        ...firstScreenErrors(
          refused.length ? [{ locale, text: `FirstScreenReads: ${JSON.stringify(refused)}` }] : [],
          lookups.where,
          lookups.lineOf,
          strong,
          react ? params?.location : undefined,
          (file) => findImportChain(file, bundle.getImportersOf?.() ?? new Map()),
        ),
      ],
      target,
    );
    if (compared.screen === 'unstable') {
      const names = [...new Set(open.map((r) => r.what))].join(', ');
      throw firstScreenBakeError(
        target,
        `${label ? `screen "${label}": ` : ''}${entry}:1:1: two evaluations with the same values prepared different first screens, so the build cannot tell whether a value of this machine is on it (read: ${names}).`,
      );
    }
    if (p.caughtErrors.length) {
      throw firstScreenBakeError(
        target,
        p.caughtErrors.map((err) => formatCaughtError(err, entry, label, lookups!.where)).join('\n'),
      );
    }
    if (loadError || !p.hasCommit) {
      const at = stackFrames(stack)
        .map((f: any) => lookups!.where(f.line, f.column))
        .find((pos: any) => pos?.file.startsWith('src/'));
      const what = label === '__notFound' ? 'The notFound screen' : label ? 'The screen' : 'The app';
      throw firstScreenBakeError(
        target,
        `${label === '__notFound' ? 'notFound screen: ' : label ? `screen "${label}": ` : ''}${at?.file ?? entry}:${at?.line ?? 1}:${at?.column ?? 1}: ${loadError ?? `${what} produced no first commit.`}`,
      );
    }
  };
  if (declaredScreens) {
    for (const s of declaredScreens.entries) {
      if (s.bake === false) continue;
      const entrySource = s.entry ?? source;
      const p = previewCommit(js, entrySource, css, target, baked, vp, s.name, strong, lazyChunkCode, captureCaught);
      checkBake(p, entrySource, s.name);
      errors.push(...lintCSS({ sources: [], ...lintTarget, preview: p }));
      screenPreviews.set(s.name, p);
    }
    preview =
      screenPreviews.get(declaredScreens.defaultScreen) ??
      [...screenPreviews.values()][0] ??
      previewCommit(js, source, css, target, false, vp, undefined, false, lazyChunkCode, false);
  } else {
    preview = previewCommit(js, source, css, target, baked, vp, undefined, strong, lazyChunkCode, captureCaught);
    const defaultUnbaked = Boolean(
      preview.registeredScreens?.unbaked?.includes(preview.registeredScreens.defaultScreen),
    );
    if (!defaultUnbaked) {
      checkBake(preview, source, '');
      errors.push(...lintCSS({ sources: [], ...lintTarget, preview }));
    }
    if (preview.registeredScreens?.names?.length) {
      const reg = preview.registeredScreens;
      const unbakedSet = new Set(reg.unbaked ?? []);
      declaredScreens = {
        names: reg.names,
        defaultScreen: reg.defaultScreen,
        entries: reg.names.map((name) => ({
          name,
          default: name === reg.defaultScreen,
          ...(unbakedSet.has(name) ? { bake: false } : {}),
        })),
        allHaveEntries: false,
      };
      for (const s of declaredScreens.entries) {
        if (s.bake === false) continue;
        if (s.name === declaredScreens.defaultScreen) {
          screenPreviews.set(s.name, preview);
          continue;
        }
        const p = previewCommit(js, source, css, target, baked, vp, s.name, strong, lazyChunkCode, captureCaught);
        checkBake(p, source, s.name);
        errors.push(...lintCSS({ sources: [], ...lintTarget, preview: p }));
        screenPreviews.set(s.name, p);
      }
      if (reg.hasNotFound) {
        const nfp = previewCommit(
          js,
          source,
          css,
          target,
          baked,
          vp,
          '__notFound',
          strong,
          lazyChunkCode,
          captureCaught,
        );
        checkBake(nfp, source, '__notFound');
        errors.push(...lintCSS({ sources: [], ...lintTarget, preview: nfp }));
        notFoundPreview = nfp;
      }
    }
  }
  throwErrors(failClosed(errors, opts.root), target);
  return { preview, declaredScreens, screenPreviews, notFoundPreview, vp, warnings };
}
