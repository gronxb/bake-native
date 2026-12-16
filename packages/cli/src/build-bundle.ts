import { dirname, join, resolve } from 'node:path';
import {
  buildNativeBundle,
  DEV_ENTRY,
  DEV_REFRESH,
  devAppSources as bundlerDevAppSources,
  stripJsonc,
  tsconfigPathsPlugin,
} from '@bake-native/bundler-vite';
import { directReport } from '@bake-native/compiler';
import { canvasDependencies } from '@bake-native/compiler';
import { imageAssets } from './assets.ts';
import { markupIssues, scanBundleCapabilities } from '@bake-native/compiler';
import { NATIVE_RENDERER } from './toolchain.js';
import { formatjsEnabled, intlPlan } from '@bake-native/compiler';
import { platformFiles, withPlatformFindings } from './platform-files.ts';
import { DEV_HOT, lazyRouteScreensPlugin } from './native-chunks.ts';
import {
  applyWorkerPlaceholders,
  bundleNativeWorkers,
  checkWorkerChunkGlobals,
  nativeWorkersPlugin,
  validateNativeWorkerCalls,
  type CompiledWorkerChunk,
} from './native-workers.ts';
import { failClosed, throwErrors, type BuildFinding, sourcePosition, realpathOr } from './build-checks.ts';
import { toBundlerPlugins } from './plugin.ts';
import {
  appViews,
  builtInViews,
  directExclude,
  moduleGraphPlugin,
  movedModules,
  nativeSpecModules,
  nodeBuiltinImports,
  octaneRenderer,
  pureModules,
  REMOVED_MODULES,
  removedModules,
  rendererModule,
  uiScope,
} from './build-plugins.ts';

export {
  appViews,
  builtInViews,
  DEV_ENTRY,
  DEV_REFRESH,
  directExclude,
  movedModules,
  nativeSpecModules,
  nodeBuiltinImports,
  octaneRenderer,
  pureModules,
  REMOVED_MODULES,
  removedModules,
  rendererModule,
  stripJsonc,
  tsconfigPathsPlugin,
  uiScope,
};

/** The app's own source files (TypeScript, JSX), as the bundler names them: what React's refresh transform runs on. */
export function devAppSources(root: string): RegExp {
  return bundlerDevAppSources(root, realpathOr);
}

export interface BuildTools {
  build: (config: Record<string, any>) => Promise<any>;
  createServer?: (config: Record<string, any>) => Promise<any>;
  octane?: (opts?: Record<string, any>) => any;
  parseAst: (code: string) => any;
  version?: string;
  react?: any;
  adapter?: string | null;
  postcss: () => any;
  compile?: (...args: any[]) => any;
  adapterStyles?: string[];
  [key: string]: any;
}

/** `locales` of bake.config.ts as the bundle sees them (`locale()` in @bake-native/octane): ['en']
 *  when the config declares none. */
const bundleLocales = (opts: Record<string, any>): string[] => (opts.locales?.length ? opts.locales : ['en']);

/** Whether bake.config.ts says `bake: false`: the app's first screen is not baked, and its first
 *  render gets the host's props. */
export const bakeExcluded = (opts: Record<string, any>): boolean => opts.unbaked === true;

export function defines(target: string, opts: Record<string, any>) {
  return {
    // The app's locales (@bake-native/octane/locale.js): the web resolves the user's languages against
    // them; native hosts hand the resolved one in (globalThis.__bakeAppLocale).
    __BAKE_LOCALES__: JSON.stringify(bundleLocales(opts)),
    // Declared launch screens (@bake-native/core screen.js).
    __BAKE_SCREENS__: JSON.stringify(opts.screens?.names ?? []),
    __BAKE_DEFAULT_SCREEN__: JSON.stringify(opts.screens?.defaultScreen ?? 'default'),
    // An app that is not baked (bake.config.ts bake: false) renders with the host's props from the start.
    __BAKE_FRAME_EXCLUDED__: JSON.stringify(bakeExcluded(opts)),
    __OCTANE_PROFILE_ENABLED__: 'false',
    'process.env.NODE_ENV': '"production"',
    // A `bake dev` bundle: the React adapter checks props and styles on every render there
    // (@bake-native/react checked.js). Any other bundle checks them while the build renders the
    // first screen and not on a device. BAKE_DEV_CHECKS=1 builds a bundle that checks as a
    // `bake dev` bundle does (for a test run against a built app).
    __BAKE_DEV__: JSON.stringify(opts.command === 'dev' || process.env.BAKE_DEV_CHECKS === '1'),
    'import.meta.env.BAKE_TARGET': JSON.stringify(target),
    __BAKE_TARGET__: JSON.stringify(target),
    // Signal Engine uses direct tree mutations (create / append / update / set-text) rather than
    // legacy template programs. Opt-in via BAKE_HOST_TEMPLATES=1 only for legacy unit tests.
    __BAKE_HOST_TEMPLATES__: JSON.stringify(process.env.BAKE_HOST_TEMPLATES === '1'),
    // BAKE_PHASE_TIMINGS=1: the bundle logs its render time per batch (host-runtime.js).
    // Off by default: the code is not in a normal build.
    __BAKE_PHASE_TIMINGS__: JSON.stringify(process.env.BAKE_PHASE_TIMINGS === '1'),
  };
}

export interface NativeCapabilities {
  webFetch: boolean;
  elementApi: boolean;
  canvas: boolean;
  media: boolean;
  pageElements: boolean;
  popover: boolean;
  viewRef: boolean;
  webCrypto: boolean;
  webSocket: boolean;
  dialogs: boolean;
  visibility: boolean;
  visualViewport: boolean;
}

export function nativeDefines(
  target: string,
  opts: Record<string, any>,
  caps: NativeCapabilities,
  direct: boolean,
  hmr: boolean,
): Record<string, string> {
  return {
    ...defines(target, opts),
    __BAKE_WEB_FETCH__: JSON.stringify(caps.webFetch),
    __BAKE_WEB_SOCKET__: JSON.stringify(caps.webSocket),
    __BAKE_ELEMENT_API__: JSON.stringify(caps.elementApi),
    __BAKE_DIRECT__: JSON.stringify(direct),
    __BAKE_CANVAS__: JSON.stringify(caps.canvas),
    ...(caps.canvas && {
      'navigator.gpu': 'globalThis.__bakeGPU',
      GPUBufferUsage: 'globalThis.__bakeBufferUsage',
      GPUTextureUsage: 'globalThis.__bakeTextureUsage',
      GPUShaderStage: 'globalThis.__bakeShaderStage',
      GPUMapMode: 'globalThis.__bakeMapMode',
    }),
    __BAKE_MEDIA__: JSON.stringify(caps.media),
    __BAKE_PAGE_ELEMENTS__: JSON.stringify(caps.pageElements),
    __BAKE_POPOVER__: JSON.stringify(caps.popover),
    __BAKE_VIEW_REF__: JSON.stringify(caps.viewRef),
    __BAKE_WEB_CRYPTO__: JSON.stringify(caps.webCrypto),
    __BAKE_DIALOGS__: JSON.stringify(caps.dialogs),
    __BAKE_VISIBILITY__: JSON.stringify(caps.visibility),
    __BAKE_VISUAL_VIEWPORT__: JSON.stringify(caps.visualViewport),
    'document.activeElement': 'globalThis.__bakeActiveElement()',
    'document.documentElement': 'globalThis.__bakePageHtml',
    'document.body': 'globalThis.__bakePageBody',
    'window.alert': 'globalThis.alert',
    'window.confirm': 'globalThis.confirm',
    'window.prompt': 'globalThis.prompt',
    'window.visualViewport': 'globalThis.visualViewport',
    'document.visibilityState': 'globalThis.__bakeDocument.visibilityState',
    'document.hidden': 'globalThis.__bakeDocument.hidden',
    'document.addEventListener': 'globalThis.__bakeDocument.addEventListener',
    'document.removeEventListener': 'globalThis.__bakeDocument.removeEventListener',
    ...(hmr && {
      'import.meta.hot': DEV_HOT,
      __BAKE_DEV__: 'true',
      'process.env.NODE_ENV': '"development"',
    }),
  };
}

const lastCheckCapsByRoot = new Map<string, NativeCapabilities>();

/** Run the native bundler passes. Only the final pass contributes assets and module findings. */
export async function bundleNative(
  opts: Record<string, any>,
  gen: string,
  target: string,
  { build, octane, parseAst, react, compiler, adapter, refreshRuntime }: BuildTools,
  stylePlugins: unknown[],
  fonts: { plugin: unknown; errors: BuildFinding[] },
) {
  const hmr = opts.hmr;
  const isHmr = Boolean(hmr);
  const ui = uiScope(opts.root, target);
  const removed = removedModules(opts.root);
  const extensions = formatjsEnabled(target, opts.locales);
  // The host runtime's fetch / URL / AbortController (web-fetch.js, ~65 KB of bytecode)
  // goes into the bundle only when the app or a dependency references one of those globals:
  // built without it first, then again with it if the bundle names one (BAKE_WEB_FETCH=1 always
  // includes it, =0 never).
  let images = imageAssets(opts.root, target);
  let modules: ReturnType<typeof movedModules> | null = null;
  let builtins: ReturnType<typeof nodeBuiltinImports> | null = null;
  let moduleGraph: ReturnType<typeof moduleGraphPlugin> | null = null;
  let loadedModules = new Set<string>();
  // bake dev: each loaded module's static and dynamic imports (swift-ui-dev.ts reaching).
  let moduleImports = new Map<string, string[]>();
  // Screen.<platform>.tsx before Screen.tsx (platform-files.ts); fresh for each bundle pass.
  let platform: ReturnType<typeof platformFiles> | null = null;
  let workers = nativeWorkersPlugin(opts.root, parseAst);
  // Direct style bindings (direct-style.js) go into the bundle only when the app binds a signal to
  // an inline transform / opacity (direct-report.ts, the same check `bake aot --direct` prints);
  // bake.config.ts `direct: false` or BAKE_DIRECT=0 leave them out.
  const viewList = appViews(opts.root);
  const jsx = react?.reactChecks(opts.root, target, viewList);
  // React: a built-in view written in JSX is a host element call (@bake-native/react
  // host-calls.ts). BAKE_REACT_HOST_CALLS=0 keeps the components (for comparisons).
  const hostCalls = process.env.BAKE_REACT_HOST_CALLS !== '0' && react?.hostCalls;
  const direct =
    !react &&
    opts.direct?.on !== false &&
    process.env.BAKE_DIRECT !== '0' &&
    directReport(opts.root).sites.some((x: any) => x.kind === 'bound');
  const resumableVendorSplit = Boolean(react && opts.resumable && opts.bake && !bakeExcluded(opts));
  const refreshEntryFile = react && refreshRuntime ? join(dirname(refreshRuntime), 'refresh-native.js') : undefined;

  const bundle = (caps: NativeCapabilities) => {
    modules = movedModules(opts.root);
    builtins = nodeBuiltinImports(opts.root);
    moduleGraph = moduleGraphPlugin(opts.root);
    platform = platformFiles(opts.root, target);
    workers = nativeWorkersPlugin(opts.root, parseAst);
    loadedModules = new Set<string>();
    moduleImports = new Map<string, string[]>();
    return withPlatformFindings(
      platform,
      (found: BuildFinding[]) => throwErrors(failClosed(found, opts.root), target),
      () =>
        ui.guard(target, () =>
          buildNativeBundle(build, {
            root: opts.root,
            entryFile: join(gen, 'native-entry.js'),
            isReact: Boolean(react),
            hmr: isHmr,
            refreshEntryFile,
            resumableVendorSplit,
            realpath: realpathOr,
            plugins: [
              tsconfigPathsPlugin(opts.root),
              platform!.plugin,
              nativeSpecModules(opts.root),
              removed.plugin,
              modules!.plugin,
              rendererModule,
              ui.plugin,
              images.plugin,
              pureModules(adapter),
              ...(caps.canvas ? [canvasDependencies()] : []),
              ...stylePlugins,
              fonts.plugin,
              ...(direct ? directExclude(opts.root, opts.direct) : []),
              ...(octane && compiler?.lowerViews ? [builtInViews(target, compiler.lowerViews)] : []),
              octane?.({
                ...opts.compiler,
                hmr: isHmr ? 'vite' : false,
                renderers: { registry: { native: NATIVE_RENDERER }, default: 'native' },
              }),
              jsx?.plugin,
              react?.schedulerClock,
              workers.plugin,
              ...(isHmr
                ? [
                    {
                      name: 'bake-hmr-loaded-modules',
                      moduleParsed(info: { id?: string; importedIds?: string[]; dynamicallyImportedIds?: string[] }) {
                        if (info.id && !info.id.startsWith('\0')) {
                          const real = (id: string) => realpathOr(id.split('?')[0]).replaceAll('\\', '/');
                          loadedModules.add(real(info.id));
                          moduleImports.set(
                            real(info.id),
                            [...(info.importedIds ?? []), ...(info.dynamicallyImportedIds ?? [])]
                              .filter((id) => !id.startsWith('\0'))
                              .map(real),
                          );
                        }
                      },
                    },
                  ]
                : []),
              ...(!isHmr ? [lazyRouteScreensPlugin(parseAst)] : []),
              ...(hostCalls ? [hostCalls()] : []),
              ...(Array.isArray(opts.plugins) && opts.plugins.length ? toBundlerPlugins(opts.plugins) : []),
              builtins!.plugin,
              moduleGraph!.plugin,
            ],
            define: nativeDefines(target, opts, caps, direct, isHmr),
          }),
        ),
    );
  };

  const forced = process.env.BAKE_WEB_FETCH;
  // In bake dev or checkOnly, seed Pass 1 with the previous round's capabilities so rebuilds and
  // subsequent targets skip a redundant 2nd Rolldown pass. Production `bake build` stays exact.
  const rootKey = realpathOr(opts.root);
  const prevCaps: NativeCapabilities | undefined =
    hmr?.prev?.capabilities ?? (opts.checkOnly ? lastCheckCapsByRoot.get(rootKey) : undefined);
  const startWebFetch = forced === '1' || (forced !== '0' && Boolean(prevCaps?.webFetch));
  const startCaps: NativeCapabilities = {
    webFetch: startWebFetch,
    elementApi: Boolean(prevCaps?.elementApi),
    canvas: Boolean(prevCaps?.canvas),
    media: Boolean(prevCaps?.media),
    pageElements: Boolean(prevCaps?.pageElements),
    popover: Boolean(prevCaps?.popover),
    viewRef: Boolean(prevCaps?.viewRef),
    webCrypto: Boolean(prevCaps?.webCrypto),
    webSocket: Boolean(prevCaps?.webSocket),
    dialogs: Boolean(prevCaps?.dialogs),
    visibility: Boolean(prevCaps?.visibility),
    visualViewport: Boolean(prevCaps?.visualViewport),
  };
  let outputs = await bundle(startCaps);
  let webFetch = startWebFetch;
  // Element handles' APIs (element-api.js, ~8 KB of bytecode) likewise: only when the bundle names
  // one (a handle member such as focus / getBoundingClientRect, getComputedStyle,
  // document.activeElement). Decided on the bundle built without either.
  const initialChunks = outputs.filter((o: any) => o.type === 'chunk');
  const initialOutputs = outputs;
  const programs = initialChunks.map((o: any) => parseAst(o.code));
  // Discover optional element APIs in one pass: React already reports `<canvas>`/`<video>` via `jsx.views`.
  const renderedViews = new Set(jsx?.views);
  if (!react) {
    for (const program of programs) {
      if (renderedViews.has('canvas') && renderedViews.has('video')) break;
      for (const view of markupIssues(program, target).views) renderedViews.add(view);
    }
  }
  const canvas = startCaps.canvas || renderedViews.has('canvas');
  const media = startCaps.media || renderedViews.has('video');
  // Decode a source map only when the renderer asks where a global came from.
  const positions: ReturnType<typeof sourcePosition>[] = [];
  const scanned = scanBundleCapabilities(programs, (ref, i) => {
    if (!react) return true;
    const chunk = initialChunks[i];
    return react.needsWebGlobal(ref, (offset: number) => {
      const locate = (positions[i] ??= sourcePosition(
        chunk,
        opts.root,
        dirname(resolve(opts.root, 'dist', chunk.fileName)),
      ));
      return locate(offset);
    });
  });
  const elementApi = startCaps.elementApi || canvas || scanned.elementApi;
  const pageElements = startCaps.pageElements || scanned.pageElements;
  const popover = startCaps.popover || scanned.popover;
  const viewRef = startCaps.viewRef || scanned.viewRef;
  const usage = scanned.usage;
  const webSocket = startCaps.webSocket || usage.bundles.has('webSocket');
  if (webSocket) webFetch = true; // WebSocket shares URL, DOMException and Blob with fetch.
  else if (forced !== '1' && forced !== '0') webFetch = startWebFetch || usage.bundles.has('webFetch');
  const webCrypto = startCaps.webCrypto || usage.bundles.has('webCrypto');
  const dialogs = startCaps.dialogs || usage.bundles.has('dialogs');
  const visualViewport = startCaps.visualViewport || usage.bundles.has('visualViewport');
  const visibility = startCaps.visibility || scanned.visibility;
  const customProperties = scanned.customProperties;
  const finalCaps: NativeCapabilities = {
    webFetch,
    elementApi,
    canvas,
    media,
    pageElements,
    popover,
    viewRef,
    webCrypto,
    webSocket,
    dialogs,
    visibility,
    visualViewport,
  };
  if (opts.checkOnly) lastCheckCapsByRoot.set(rootKey, finalCaps);
  if (
    webFetch !== startWebFetch ||
    elementApi !== startCaps.elementApi ||
    canvas !== startCaps.canvas ||
    media !== startCaps.media ||
    pageElements !== startCaps.pageElements ||
    popover !== startCaps.popover ||
    viewRef !== startCaps.viewRef ||
    webCrypto !== startCaps.webCrypto ||
    webSocket !== startCaps.webSocket ||
    dialogs !== startCaps.dialogs ||
    visibility !== startCaps.visibility ||
    visualViewport !== startCaps.visualViewport
  ) {
    images = imageAssets(opts.root, target);
    outputs = await bundle(finalCaps);
  }
  const errors: BuildFinding[] = [
    ...removed.errors,
    ...ui.errors,
    ...(jsx?.errors ?? []),
    ...images.errors,
    ...fonts.errors,
    ...modules!.errors,
    ...platform!.errors,
    ...workers.errors,
  ];
  const finalChunks = outputs.filter((o) => o.type === 'chunk');
  errors.push(...builtins!.survivingErrors(finalChunks));
  // Post-tree-shaking fail-closed validation for surviving invalid `new Worker(...)` calls.
  const workerLocators: (ReturnType<typeof sourcePosition> | undefined)[] = [];
  errors.push(
    ...validateNativeWorkerCalls(finalChunks, parseAst, (idx, offset) => {
      const ch = finalChunks[idx];
      const locate = (workerLocators[idx] ??= sourcePosition(
        ch,
        opts.root,
        dirname(resolve(opts.root, 'dist', ch.fileName)),
      ));
      return locate(offset);
    }),
  );
  // Only bundle workers whose placeholders survived dead-code elimination (e.g. skip dead web branches).
  const activeWorkers = [...workers.registry.values()].filter((w) =>
    finalChunks.some((ch: any) => ch.code.includes(w.placeholder)),
  );
  let workerChunks: CompiledWorkerChunk[] = [];
  if (activeWorkers.length > 0 && workers.errors.length === 0) {
    workerChunks = await bundleNativeWorkers(activeWorkers, {
      root: opts.root,
      build,
      define: defines(target, opts),
      plugins: [tsconfigPathsPlugin(opts.root), platform!.plugin, removed.plugin],
    });
    for (const w of workerChunks) {
      errors.push(...checkWorkerChunkGlobals(w, parseAst, opts.root, target));
    }
    outputs = outputs.map((o: any) => {
      if (o.type !== 'chunk' || typeof o.code !== 'string') return o;
      const rewritten = applyWorkerPlaceholders(o.code, workerChunks);
      if (rewritten === o.code) return o;
      return Object.create(o, {
        code: { value: rewritten, writable: true, enumerable: true, configurable: true },
      });
    });
  }
  const parsedPrograms =
    outputs === initialOutputs
      ? new Map<string, any>(initialChunks.map((ch: any, i: number) => [ch.fileName, programs[i]]))
      : undefined;
  return {
    outputs,
    workerChunks,
    parsedPrograms,
    intl: extensions
      ? intlPlan(
          outputs === initialOutputs
            ? programs
            : outputs.filter((o) => o.type === 'chunk' && /\bIntl\b/.test(o.code!)).map((o) => parseAst(o.code!)),
          opts.locales,
        )
      : undefined,
    images,
    errors,
    jsx,
    viewList,
    swiftImports: ui.swiftImports,
    capabilities: finalCaps,
    direct,
    loadedModules,
    moduleImports,
    getImportersOf: (moduleGraph as ReturnType<typeof moduleGraphPlugin> | null)?.getImportersOf,
    webFetch,
    binaryFetch: webFetch && usage.names.has('fetch'),
    elementApi,
    media,
    viewRef,
    webCrypto,
    webSocket,
    dialogs,
    visibility,
    visualViewport,
    customProperties,
  };
}
