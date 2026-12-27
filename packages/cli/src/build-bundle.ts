import { dirname, join, resolve } from 'node:path';
import {
  buildNativeBundle,
  DEV_ENTRY,
  DEV_REFRESH,
  devAppSources as bundlerDevAppSources,
  stripJsonc,
  tsconfigPathsPlugin,
  type PlainFileNotice,
} from '@bake-native/bundler-vite';
import { directReport, newMembers } from '@bake-native/compiler';
import { appModules, readLock } from '@bake-native/codegen';
import { packageConfig } from './package.js';
import { canvasDependencies } from '@bake-native/compiler';
import { imageAssets } from './assets.ts';
import { markupIssues, scanBundleCapabilities } from '@bake-native/compiler';
import { NATIVE_RENDERER } from './toolchain.js';
import { formatjsEnabled, intlPlan } from '@bake-native/compiler';
import { nodeGlobalPlugin } from './node-global.ts';
import { platformFiles, withPlatformFindings } from './platform-files.ts';
import { DEV_HOT, lazyRouteScreensPlugin } from './native-chunks.ts';
import {
  applyWorkerPlaceholders,
  bundleNativeWorkers,
  checkWorkerChunkGlobals,
  nativeWorkersPlugin,
  type CompiledWorkerChunk,
} from './native-workers.ts';
import { failClosed, throwErrors, type BuildFinding, realpathOr, unavailableModules } from './build-checks.ts';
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

/** `__BAKE_NEW_MEMBERS__`, which a bundle asks in an app from 0.13.0. Most bundles need none. */
export function newMembersDefine(
  target: string,
  opts: Record<string, any>,
  since?: Parameters<typeof newMembers>[2],
): Record<string, string> {
  if (!Object.keys(newMembers(target, new Set(), since)).length) return {};
  const app = appModules(opts.root);
  const absent = unavailableModules(app, target, readLock(opts.root).modules);
  const own = [
    ...app.map((m) => m.module).filter((name) => !absent.has(name)),
    ...(packageConfig(opts.root, absent)?.schema?.modules ?? []).map((m: any) => m.name),
  ];
  const members = newMembers(target, new Set(own), since);
  return Object.keys(members).length ? { __BAKE_NEW_MEMBERS__: JSON.stringify(members) } : {};
}

export interface NativeCapabilities {
  webFetch: boolean;
  elementApi: boolean;
  canvas: boolean;
  media: boolean;
  viewRef: boolean;
  webCrypto: boolean;
  webSocket: boolean;
  dialogs: boolean;
  matchMedia: boolean;
  visibility: boolean;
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
    ...newMembersDefine(target, opts),
    // For packages; app code is refused (node-global.ts).
    global: 'globalThis',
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
    __BAKE_VIEW_REF__: JSON.stringify(caps.viewRef),
    __BAKE_WEB_CRYPTO__: JSON.stringify(caps.webCrypto),
    __BAKE_DIALOGS__: JSON.stringify(caps.dialogs),
    __BAKE_MATCH_MEDIA__: JSON.stringify(caps.matchMedia),
    __BAKE_VISIBILITY__: JSON.stringify(caps.visibility),
    'document.activeElement': 'globalThis.__bakeActiveElement()',
    'window.matchMedia': 'globalThis.matchMedia',
    'window.alert': 'globalThis.alert',
    'window.confirm': 'globalThis.confirm',
    'window.prompt': 'globalThis.prompt',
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
  let nodeGlobal: ReturnType<typeof nodeGlobalPlugin> | null = null;
  let moduleGraph: ReturnType<typeof moduleGraphPlugin> | null = null;
  let plainFiles: PlainFileNotice[] = [];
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
  const hostCalls = react?.hostCalls;
  const direct =
    !react &&
    opts.direct?.on !== false &&
    process.env.BAKE_DIRECT !== '0' &&
    directReport(opts.root).sites.some((x: any) => x.kind === 'bound');
  const resumableVendorSplit = Boolean(react && opts.resumable && opts.bake && !bakeExcluded(opts));
  const refreshEntryFile = react && refreshRuntime ? join(dirname(refreshRuntime), 'refresh-native.js') : undefined;

  const views = builtInViews(target, jsx?.lowerViews ?? compiler?.lowerViews, opts, !!react);
  const bundle = (caps: NativeCapabilities) => {
    modules = movedModules(opts.root);
    builtins = nodeBuiltinImports(opts.root);
    nodeGlobal = nodeGlobalPlugin(opts.root);
    moduleGraph = moduleGraphPlugin(opts.root);
    platform = platformFiles(opts.root, target);
    workers = nativeWorkersPlugin(opts.root, parseAst);
    plainFiles = [];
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
            target,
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
              views,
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
              hostCalls?.(target !== 'web' && process.env.BAKE_REACT_HOST_CALLS !== '0'),
              ...(Array.isArray(opts.plugins) && opts.plugins.length ? toBundlerPlugins(opts.plugins) : []),
              builtins!.plugin,
              nodeGlobal!.plugin,
              moduleGraph!.plugin,
            ],
            define: nativeDefines(target, opts, caps, direct, isHmr),
            onPlainFile: (notice) => plainFiles.push(notice),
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
    viewRef: Boolean(prevCaps?.viewRef),
    webCrypto: Boolean(prevCaps?.webCrypto),
    webSocket: Boolean(prevCaps?.webSocket),
    dialogs: Boolean(prevCaps?.dialogs),
    matchMedia: Boolean(prevCaps?.matchMedia),
    visibility: Boolean(prevCaps?.visibility),
  };
  let outputs = await bundle(startCaps);
  let webFetch = startWebFetch;
  // Element handles' APIs (element-api.js, ~8 KB of bytecode) likewise: only when the bundle names
  // one (a handle member such as focus / getBoundingClientRect, getComputedStyle,
  // document.activeElement). Decided on the bundle built without either.
  const initialChunks = outputs.filter((o: any) => o.type === 'chunk');
  const initialOutputs = outputs;
  const programs = initialChunks.map((o: any) => parseAst(o.code));
  // React reports static tags via JSX. Custom view subtypes also need the emitted props.
  const renderedViews = new Set(jsx?.views);
  for (const [i, program] of programs.entries()) {
    if (renderedViews.has('canvas') && (react || renderedViews.has('bake-view-video'))) break;
    if (react && !initialChunks[i].code.includes('customTypeId')) continue;
    const options = react ? { renderer: 'react', code: initialChunks[i].code } : undefined;
    for (const view of markupIssues(program, target, options).views) renderedViews.add(view);
  }
  const canvas = startCaps.canvas || renderedViews.has('canvas');
  const media = startCaps.media || renderedViews.has('bake-view-video');
  const scanned = scanBundleCapabilities(
    programs,
    canvas,
    initialChunks.map((o: any) => o.fileName),
  );
  const elementApi = startCaps.elementApi || canvas || scanned.elementApi;
  const viewRef = startCaps.viewRef || scanned.viewRef;
  const usage = scanned.usage;
  const webSocket = startCaps.webSocket || usage.bundles.has('webSocket');
  if (webSocket) webFetch = true; // WebSocket shares Blob with fetch.
  else if (forced !== '1' && forced !== '0') webFetch = startWebFetch || usage.bundles.has('webFetch');
  const webCrypto = startCaps.webCrypto || usage.bundles.has('webCrypto');
  const dialogs = startCaps.dialogs || usage.bundles.has('dialogs');
  const matchMedia = startCaps.matchMedia || usage.bundles.has('matchMedia');
  const visibility = startCaps.visibility || scanned.visibility;
  const customProperties = scanned.customProperties;
  const finalCaps: NativeCapabilities = {
    webFetch,
    elementApi,
    canvas,
    media,
    viewRef,
    webCrypto,
    webSocket,
    dialogs,
    matchMedia,
    visibility,
  };
  if (opts.checkOnly) lastCheckCapsByRoot.set(rootKey, finalCaps);
  if (
    webFetch !== startWebFetch ||
    elementApi !== startCaps.elementApi ||
    canvas !== startCaps.canvas ||
    media !== startCaps.media ||
    viewRef !== startCaps.viewRef ||
    webCrypto !== startCaps.webCrypto ||
    webSocket !== startCaps.webSocket ||
    dialogs !== startCaps.dialogs ||
    matchMedia !== startCaps.matchMedia ||
    visibility !== startCaps.visibility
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
  errors.push(...builtins!.survivingErrors(finalChunks), ...nodeGlobal!.survivingErrors(finalChunks));
  // Only bundle workers whose placeholders survived dead-code elimination (e.g. skip dead web branches).
  const activeWorkers = [...workers.registry.values()].filter((w) =>
    finalChunks.some((ch: any) => ch.code.includes(w.placeholder)),
  );
  let workerChunks: CompiledWorkerChunk[] = [];
  if (activeWorkers.length > 0 && workers.errors.length === 0) {
    workerChunks = await bundleNativeWorkers(activeWorkers, {
      root: opts.root,
      target,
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
          opts.intl ?? [],
        )
      : undefined,
    images,
    errors,
    jsx,
    viewList,
    swiftImports: ui.swiftImports,
    capabilities: finalCaps,
    direct,
    plainFiles,
    loadedModules,
    moduleImports,
    getImportersOf: (moduleGraph as ReturnType<typeof moduleGraphPlugin> | null)?.getImportersOf,
    webFetch,
    binaryFetch: webFetch && (usage.everything || usage.names.has('fetch')),
    elementApi,
    media,
    viewRef,
    webCrypto,
    webSocket,
    dialogs,
    matchMedia,
    visibility,
    customProperties,
  };
}
