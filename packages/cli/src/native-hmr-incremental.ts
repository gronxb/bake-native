// Fast incremental single-module HMR compiler for native targets (`bake dev --target ios|android|mac|windows`).
//
// Inspired by Rollipop's incremental bundler model: when a saved edit touches only app source files
// (no new node_modules packages, no new CSS / Tailwind classes, no new runtime capabilities / assets),
// compiles ONLY the changed app module(s) with Rolldown by externalizing every previously bundled module
// directly to its `__bakeHmr` module ID, then runs full fail-closed checks on the emitted patch chunk(s).
// Any structural/dependency/capability/CSS change returns `null` so `buildNative` falls back cleanly
// to the full build path.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseSync as parseOxc } from '@bake-native/compiler';
import { imageAssets } from './assets.ts';
import {
  type BuildTools,
  type NativeCapabilities,
  appViews,
  builtInViews,
  devAppSources,
  directExclude,
  movedModules,
  nativeDefines,
  nativeSpecModules,
  pureModules,
  removedModules,
  rendererModule,
  tsconfigPathsPlugin,
  uiScope,
} from './build-bundle.ts';
import {
  LOWERED_CSS,
  type BuildFinding,
  type CssSource,
  failClosed,
  finishBundleCheck,
  intlLint,
  lintCSS,
  prepareBundleCheck,
  realpathOr,
  sourcePosition,
  swiftUiTarget,
  throwErrors,
} from './build-checks.ts';
import { DEV_ONLY_MODULE, type NativeDevResult, type NativeDevState, devAppModule, devPatch } from './build-hmr.ts';
import { hermescCompile } from './build-hermes.ts';
import { cssSources, fontFaceBlocks, fontsAsWritten } from './build-css.ts';
import { SOURCE_MARK } from '@bake-native/compiler';
import { extractClassTokens, hasNewClassToken } from './dev-cache.ts';
import {
  globalUsage,
  hostEmitIssues,
  markupIssues,
  usesElementApi,
  usesPageElements,
  usesPopover,
  usesViewRef,
  usesVisibility,
} from '@bake-native/compiler';
import { DEV_FACTORY_HEAD, DEV_FACTORY_TAIL, sha256 } from './native-chunks.ts';
import { ANDROID_MIN_SDK, appModules, usedViews, viewIssues } from '@bake-native/codegen';
import { nativeWorkersPlugin, validateNativeWorkerCalls } from './native-workers.ts';
import { platformFiles, withPlatformFindings } from './platform-files.ts';
import { NATIVE_RENDERER } from './toolchain.js';
import { linkNativeImports } from './native-bundle.ts';
import { type IncrementalCssResult, rebuildNativeCssIncremental } from './native-hmr-css.ts';
import { swiftUiSuspects } from './swift-ui-dev.ts';

export type ModuleExportKind = 'cjs-wrapped' | 'esm';

export interface NativeHmrAppFile {
  id: string;
  abs: string;
  contentHash: string;
}

export interface NativeHmrGraph {
  root: string;
  target: string;
  renderer: string;
  entry: string;
  optsFingerprint: string;
  /** Real absolute path (forward slashes) -> `__bakeHmr` module ID. */
  idByAbsPath: Map<string, string>;
  /** Real absolute paths parsed in the full build whose chunks were elided (pure re-export barrels). */
  elidedBarrelPaths: Set<string>;
  /** Virtual module ID (`\0...`) -> `__bakeHmr` module ID. */
  virtualIds: Map<string, string>;
  /** `__bakeHmr` module ID -> export interop shape in the running bundle. */
  moduleKind: Map<string, ModuleExportKind>;
  /** `__bakeHmr` module ID -> named exports emitted in the full bundle (for ESM barrel safety). */
  exportsById: Map<string, Set<string>>;
  /** Rolldown runtime helper chunk ID in `prev.modules` (e.g. `~_virtual/_rolldown/runtime.js`), if present. */
  rolldownRuntimeId?: string;
  /** Export names present on `rolldownRuntimeId` in the running bundle. */
  rolldownRuntimeExports?: Set<string>;
  /** App-owned source modules (`devAppModule(id) === true`) with their disk content hash. */
  appFiles: Map<string, NativeHmrAppFile>;
  /** CSS files tracked by the last full build (`abs -> contentHash`, or `''` if absent). */
  cssFiles: Map<string, string>;
  /** Ordered CSS stylesheet paths imported by the full build (for CSS-only incremental rebuilds). */
  cssEntryFiles: string[];
  /** SHA-256 of the bundled `@font-face` file map (falls back to full build if fonts change). */
  fontFilesHash: string;
  usesTailwind: boolean;
  seenClassTokens: Set<string>;
  capabilities: NativeCapabilities;
  direct: boolean;
  define: Record<string, string>;
  nativeModuleNames: Set<string>;
  viewTags: Set<string>;
  /** Real absolute paths of React custom native view wrappers discovered in the full build. */
  customViewWrappers: Set<string>;
  /** Real absolute paths of the modules that reach SwiftUI on a target it does not draw on
   *  (swift-ui-dev.ts): `bake build` decided their findings, which a patch cannot. */
  swiftUiReach: Set<string>;
  hasIntl: boolean;
  hasWorkers: boolean;
  /** Existing image asset realpaths so unchanged image imports aren't treated as new assets. */
  assetPaths: Map<string, string>;
  /** Lazily pruned barrel source code (keeping only re-exports pointing at already-bundled chunks). */
  prunedBarrelCache: Map<string, string | null>;
}

const SCRIPT_RE = /\.(?:[cm]?[jt]sx?|tsrx)$/i;
const CONFIG_BASENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'bake-modules.json',
  'bake.config.ts',
  'bake.config.js',
  'bake.config.mjs',
  'bake.config.cjs',
  'postcss.config.js',
  'postcss.config.cjs',
  'postcss.config.mjs',
  'postcss.config.ts',
  'tailwind.config.js',
  'tailwind.config.cjs',
  'tailwind.config.mjs',
  'tailwind.config.ts',
]);

/** True if `rel` (project-relative, `/`-separated) is an app script eligible for fast incremental HMR. */
export function isIncrementalEligibleFile(rel: string): boolean {
  const clean = rel.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!clean || clean.startsWith('..') || isAbsolute(clean)) return false;
  if (/(^|\/)node_modules\//.test(clean) || clean.startsWith('.bake/') || clean.startsWith('native/')) return false;
  if (CONFIG_BASENAMES.has(clean.toLowerCase())) return false;
  return SCRIPT_RE.test(clean);
}

/** True if `rel` (project-relative, `/`-separated) is a CSS stylesheet eligible for incremental CSS HMR. */
export function isIncrementalEligibleCssFile(rel: string): boolean {
  const clean = rel.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!clean || clean.startsWith('..') || isAbsolute(clean)) return false;
  if (/(^|\/)node_modules\//.test(clean) || clean.startsWith('.bake/') || clean.startsWith('native/')) return false;
  return /\.css$/i.test(clean);
}

/** Classifies how a chunk in the full `preserveModules: true, format: 'cjs'` bundle exposes its exports. */
export function classifyModuleKind(chunk: { code: string; exports?: string[] }): ModuleExportKind {
  const exportsList = chunk.exports ?? [];
  if (exportsList.length === 1 && exportsList[0] === 'default' && /\b__commonJS(?:Min)?\s*\(/.test(chunk.code)) {
    return 'cjs-wrapped';
  }
  return 'esm';
}

export function computeOptsFingerprint(opts: Record<string, any>): string {
  return sha256(
    JSON.stringify({
      renderer: opts.renderer ?? null,
      styles: opts.styles ?? [],
      locales: opts.locales ?? [],
      compiler: opts.compiler ?? null,
      direct: opts.direct ?? null,
      css: opts.css ?? null,
      fontSettings: (opts.fontSettings ?? []).map((f: any) => (typeof f === 'string' ? f : (f?.file ?? ''))),
      screens: opts.screens ?? null,
      permissions: opts.permissions ?? null,
      androidMinSdk: opts.androidMinSdk ?? null,
      iosMinimumOSVersion: opts.iosMinimumOSVersion ?? null,
      unbaked: Boolean(opts.unbaked),
    }),
  );
}

function detectTailwind(
  root: string,
  cssSourcesList: CssSource[],
  opts?: Record<string, any>,
  hasCascadeLayers?: boolean,
): boolean {
  if (hasCascadeLayers) return true;
  for (const name of ['postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs', 'postcss.config.ts']) {
    if (existsSync(join(root, name))) return true;
  }
  const vitePlugins = Array.isArray(opts?.vite?.plugins) ? opts.vite.plugins.flat(Infinity) : [];
  if (vitePlugins.some((p: any) => typeof p?.name === 'string' && /tailwind/i.test(p.name))) return true;
  try {
    const pkgPath = join(root, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps.tailwindcss || allDeps['@tailwindcss/postcss'] || allDeps['@tailwindcss/vite']) return true;
    }
  } catch {}
  return cssSourcesList.some((s) => /@tailwind\b|@import\s+["']tailwindcss(?:\/[^"']*)?["']/.test(s.css));
}

/** Extracts ordered `.css` source file paths from Vite's final concatenated `markedCss`. */
function extractOrderedCssFiles(root: string, markedCss: string | undefined, stylesSources: CssSource[]): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (relFile: string) => {
    if (!/\.css$/i.test(relFile)) return;
    const abs = realpathOr(resolve(root, relFile)).replaceAll('\\', '/');
    if (!seen.has(abs) && existsSync(abs)) {
      seen.add(abs);
      ordered.push(abs);
    }
  };
  if (markedCss) {
    const re = new RegExp(`\\/\\*!\\s*${SOURCE_MARK}\\s*([^*]+?)\\s*\\*\\/`, 'g');
    for (let m = re.exec(markedCss); m; m = re.exec(markedCss)) {
      add(m[1].trim());
    }
  }
  for (const s of stylesSources) add(s.file);
  return ordered;
}

/** Captures an incremental HMR graph snapshot from a completed full dev build. */
export function createNativeHmrGraph(params: {
  opts: Record<string, any>;
  target: string;
  dev: { modules: { id: string; chunk: any; code: string; hash: string }[]; entry: string };
  stylesSources: CssSource[];
  markedCss?: string;
  hasCascadeLayers?: boolean;
  capabilities: NativeCapabilities;
  direct: boolean;
  nativeModuleNames: Iterable<string>;
  viewTags: Iterable<string>;
  customViewWrappers?: Iterable<string>;
  swiftUiReach?: Iterable<string>;
  hasIntl: boolean;
  hasWorkers: boolean;
  assetEntries: Map<string, { file: string }>;
  loadedModules?: ReadonlySet<string>;
  fontFilesHash?: string;
}): NativeHmrGraph {
  const { opts, target, dev, stylesSources, capabilities, direct } = params;
  const root = realpathOr(opts.root).replaceAll('\\', '/');
  const idByAbsPath = new Map<string, string>();
  const virtualIds = new Map<string, string>();
  const moduleKind = new Map<string, ModuleExportKind>();
  const exportsById = new Map<string, Set<string>>();
  const appFiles = new Map<string, NativeHmrAppFile>();
  let rolldownRuntimeId: string | undefined;
  let rolldownRuntimeExports: Set<string> | undefined;

  for (const m of dev.modules) {
    const chunk = m.chunk;
    const kind = classifyModuleKind(chunk);
    moduleKind.set(m.id, kind);
    exportsById.set(m.id, new Set<string>(chunk.exports ?? []));

    const facade = typeof chunk.facadeModuleId === 'string' ? chunk.facadeModuleId.split('?')[0] : null;
    if (facade) {
      if (facade.startsWith('\0')) {
        virtualIds.set(facade, m.id);
        if (facade === '\0rolldown/runtime.js') {
          rolldownRuntimeId = m.id;
          rolldownRuntimeExports = new Set<string>(chunk.exports ?? []);
        }
      } else if (isAbsolute(facade)) {
        const realAbs = realpathOr(facade).replaceAll('\\', '/');
        idByAbsPath.set(realAbs, m.id);
        if (devAppModule(m.id) && existsSync(realAbs)) {
          try {
            const text = readFileSync(realAbs, 'utf8');
            appFiles.set(m.id, { id: m.id, abs: realAbs, contentHash: sha256(text) });
          } catch {}
        }
      }
    }
    if (Array.isArray(chunk.moduleIds) && chunk.moduleIds.length === 1) {
      const single = String(chunk.moduleIds[0]).split('?')[0];
      if (!single.startsWith('\0') && isAbsolute(single)) {
        const realAbs = realpathOr(single).replaceAll('\\', '/');
        if (!idByAbsPath.has(realAbs)) idByAbsPath.set(realAbs, m.id);
      }
    }
  }

  const cssEntryFiles = extractOrderedCssFiles(opts.root, params.markedCss, stylesSources);
  const cssFiles = new Map<string, string>();
  for (const abs of cssEntryFiles) {
    try {
      cssFiles.set(abs, sha256(readFileSync(abs, 'utf8')));
    } catch {}
  }
  const defaultCss = resolve(opts.root, 'src/styles.css');
  const defaultCssReal = realpathOr(defaultCss).replaceAll('\\', '/');
  if (!cssFiles.has(defaultCssReal)) {
    cssFiles.set(defaultCssReal, existsSync(defaultCss) ? sha256(readFileSync(defaultCss, 'utf8')) : '');
  }

  const usesTailwind = detectTailwind(opts.root, stylesSources, opts, params.hasCascadeLayers);
  const seenClassTokens = new Set<string>();
  if (usesTailwind) {
    for (const f of appFiles.values()) {
      try {
        for (const tok of extractClassTokens(readFileSync(f.abs, 'utf8'))) seenClassTokens.add(tok);
      } catch {}
    }
  }

  const assetPaths = new Map<string, string>();
  for (const [abs, entry] of params.assetEntries) {
    assetPaths.set(realpathOr(abs).replaceAll('\\', '/'), `asset://${entry.file}`);
  }

  const elidedBarrelPaths = new Set<string>();
  const REEXPORT_RE = /\bexport\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s*["']/;
  for (const abs of params.loadedModules ?? []) {
    if (idByAbsPath.has(abs) || cssFiles.has(abs) || assetPaths.has(abs)) continue;
    try {
      if (existsSync(abs) && REEXPORT_RE.test(readFileSync(abs, 'utf8'))) {
        elidedBarrelPaths.add(abs);
      }
    } catch {}
  }

  return {
    root,
    target,
    renderer: opts.renderer ?? 'octane',
    entry: dev.entry,
    optsFingerprint: computeOptsFingerprint(opts),
    idByAbsPath,
    elidedBarrelPaths,
    virtualIds,
    moduleKind,
    exportsById,
    rolldownRuntimeId,
    rolldownRuntimeExports,
    appFiles,
    cssFiles,
    cssEntryFiles,
    fontFilesHash: params.fontFilesHash ?? sha256('{}'),
    usesTailwind,
    seenClassTokens,
    capabilities,
    direct,
    define: nativeDefines(target, opts, capabilities, direct, true),
    nativeModuleNames: new Set(params.nativeModuleNames),
    viewTags: new Set(params.viewTags),
    customViewWrappers: new Set(
      [...(params.customViewWrappers ?? [])].map((p) => realpathOr(p.split('?')[0]).replaceAll('\\', '/')),
    ),
    swiftUiReach: new Set(params.swiftUiReach),
    hasIntl: params.hasIntl,
    hasWorkers: params.hasWorkers,
    assetPaths,
    prunedBarrelCache: new Map(),
  };
}

const BARREL_EXTS = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '.cts'];

function barrelCandidates(dir: string, spec: string): string[] {
  const base = resolve(dir, spec).replaceAll('\\', '/');
  if (/\.[cm]?[jt]sx?$/i.test(base)) return [base];
  return [base, ...BARREL_EXTS.map((ext) => `${base}${ext}`), ...BARREL_EXTS.map((ext) => `${base}/index${ext}`)];
}

/**
 * For large `node_modules` re-export barrels (e.g. `lucide-react` with 2,100+ `export { ... } from './icons/*.mjs'`
 * lines), drops single-line named relative re-export statements whose target is NOT in the running bundle
 * while preserving all other statements (including `export *`) verbatim. Because `export { ... } from '...'`
 * never creates local bindings in ESM, dropping unreachable re-export lines cannot break local references;
 * if an edited module newly imports a dropped symbol, Rolldown's `MISSING_EXPORT` check triggers a clean
 * fallback to a full build.
 */
export function pruneBarrelSource(
  barrelAbs: string,
  source: string,
  idByAbsPath: ReadonlyMap<string, string>,
  elidedBarrelPaths: ReadonlySet<string>,
): string | null {
  if (!/(^|\/)node_modules\//.test(barrelAbs.replaceAll('\\', '/'))) return null;
  const lines = source.split(/\r?\n/);
  if (lines.length < 40) return null; // small barrels don't need pruning
  const dir = dirname(barrelAbs);
  const kept: string[] = [];
  let reexportCount = 0;
  let dropped = 0;
  // Only prune named re-exports (`export { ... } from './rel'`), never `export * from '...'`
  // which could silently drop symbols from namespace consumers without triggering MISSING_EXPORT.
  const namedReexportLine = /^\s*export\s+\{[^}]*\}\s+from\s*(["'])(\.{1,2}\/[^"']+)\1\s*;?\s*$/;
  for (const line of lines) {
    const m = namedReexportLine.exec(line);
    if (!m) {
      kept.push(line);
      continue;
    }
    reexportCount++;
    const cands = barrelCandidates(dir, m[2]);
    const hit = cands.some((c) => idByAbsPath.has(c) || elidedBarrelPaths.has(c));
    if (hit) {
      // Rewrite directly to the exact HMR module ID when it's a leaf chunk!
      const hmrId = cands.map((c) => idByAbsPath.get(c)).find(Boolean);
      kept.push(hmrId ? line.replace(m[2], hmrId) : line);
    } else {
      dropped++;
    }
  }
  // Only prune genuinely large re-export barrels (e.g. icon libraries like `lucide-react`),
  // never normal implementation files or small package index barrels.
  if (reexportCount < 30 || dropped === 0) return null;
  return kept.join('\n') + '\n';
}

/**
 * Rewrites a chunk emitted by the single-module incremental Rolldown build into a
 * `__bakeHmr.define` factory body that interoperates cleanly with the running bundle's
 * CJS-wrapped and ESM modules.
 */
export function rewriteIncrementalChunkBody(
  code: string,
  opts: {
    chunkDir: string;
    localIdByFileName: Map<string, string>;
    moduleKind: ReadonlyMap<string, ModuleExportKind>;
    runtimeFileName?: string;
    runtimeTargetId?: string;
    inlineRuntimeCode?: string;
  },
): { body: string; ok: boolean } {
  const { chunkDir, localIdByFileName, moduleKind, runtimeFileName, runtimeTargetId, inlineRuntimeCode } = opts;

  let body = code;
  const esmRequireVars = new Set<string>();
  const localIds = new Set(localIdByFileName.values());
  let runtimeVarName: string | null = null;
  let needsInlineRuntime = false;

  // 1. Rewrite relative requires between chunks produced in this incremental build (and runtime chunk).
  body = body.replace(/\brequire\((["'])(\.{1,2}\/[^"'\n]+)\1\)/g, (all: string, _q: string, spec: string) => {
    const targetFile = join(chunkDir, spec).replaceAll('\\', '/');
    if (runtimeFileName && targetFile === runtimeFileName) {
      if (runtimeTargetId) return `require(${JSON.stringify(runtimeTargetId)})`;
      if (inlineRuntimeCode) {
        needsInlineRuntime = true;
        return '__bakeIncRuntime';
      }
    }
    const localId = localIdByFileName.get(targetFile);
    return localId === undefined ? all : `require(${JSON.stringify(localId)})`;
  });

  // Detect the runtime helper variable name (e.g. `const require_runtime = require("~_virtual/_rolldown/runtime.js");`)
  const rtExpr = runtimeTargetId
    ? `require\\(${JSON.stringify(runtimeTargetId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`
    : needsInlineRuntime
      ? '__bakeIncRuntime'
      : null;
  if (rtExpr) {
    const rtVarMatch = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${rtExpr}\\s*;`).exec(body);
    if (rtVarMatch) runtimeVarName = rtVarMatch[1];
  }

  // 2. Track variables bound to externalized ESM modules (including comma-separated declarations)
  //    and unwrap externalized CJS-wrapped modules (`.default`). Never alter local chunks bundled
  //    in this same incremental build (Rolldown already emitted matching interop for them).
  body = body.replace(
    /(\b(?:const|let|var)\s+|,\s*)([A-Za-z_$][\w$]*)\s*=\s*require\((["'])([^"'\n]+)\3\)(?!\.default\b)/g,
    (all: string, prefix: string, varName: string, _q: string, id: string) => {
      if (localIds.has(id)) return all;
      const kind = moduleKind.get(id);
      if (kind === 'cjs-wrapped') {
        return `${prefix}${varName} = require(${JSON.stringify(id)}).default`;
      }
      if (kind === 'esm') {
        esmRequireVars.add(varName);
      }
      return all;
    },
  );

  // Also unwrap any standalone / expression-position `require("<cjs-wrapped-id>")` not already suffixed with `.default`.
  body = body.replace(/\brequire\((["'])([^"'\n]+)\1\)(?!\.default\b)/g, (all: string, _q: string, id: string) => {
    if (!localIds.has(id) && moduleKind.get(id) === 'cjs-wrapped') {
      return `require(${JSON.stringify(id)}).default`;
    }
    return all;
  });

  // 3. For externalized ESM modules, strip Rolldown's spurious `v = require_runtime.__toESM(v)` wrap
  //    because `require(id)` ALREADY returns the live ESM exports object (`{ default, named, ... }`).
  //    Preserve line breaks so source-map line numbers stay 1:1 aligned for dev error symbolication!
  if (runtimeVarName && esmRequireVars.size > 0) {
    const escapedRt = runtimeVarName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const varName of esmRequireVars) {
      const escapedVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(
        `^[ \\t]*${escapedVar}\\s*=\\s*(?:\\/\\*\\s*@__PURE__\\s*\\*\\/\\s*)?${escapedRt}\\.__toESM\\(\\s*${escapedVar}(?:\\s*,\\s*1)?\\s*\\)\\s*;?[ \\t]*$`,
        'gm',
      );
      body = body.replace(re, '');
    }
  }
  if (runtimeVarName) {
    const escapedRt = runtimeVarName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const inlineToEsmRe = new RegExp(
      `(?:\\/\\*\\s*@__PURE__\\s*\\*\\/\\s*)?${escapedRt}\\.__toESM\\(\\s*require\\((["'])([^"'\\n]+)\\1\\)(?:\\s*,\\s*1)?\\s*\\)`,
      'g',
    );
    body = body.replace(inlineToEsmRe, (all: string, _q: string, id: string) => {
      if (!localIds.has(id) && moduleKind.get(id) === 'esm') return `require(${JSON.stringify(id)})`;
      return all;
    });
  }

  // 4. If the incremental chunk needed a Rolldown runtime helper not present in the running bundle, inline it
  //    with its own shadowed `module` and `exports` bindings.
  if (needsInlineRuntime) {
    if (!inlineRuntimeCode) return { body, ok: false };
    body =
      `var __bakeIncRuntime = (function(){ var module = { exports: {} }, exports = module.exports;\n${inlineRuntimeCode}\nreturn module.exports; })();\n` +
      body;
  }

  return { body, ok: true };
}

/**
 * Checks if any ESM import from an externalized module requests a named export that was
 * tree-shaken away in the full bundle (e.g. a barrel file where a newly used symbol wasn't emitted).
 */
export function hasUnexportedNamedImport(
  program: any,
  externalIdBySpecifier: ReadonlyMap<string, string>,
  exportsById: ReadonlyMap<string, ReadonlySet<string>>,
  moduleKind: ReadonlyMap<string, ModuleExportKind>,
): boolean {
  for (const stmt of program?.body ?? []) {
    if (
      stmt.type !== 'ImportDeclaration' &&
      stmt.type !== 'ExportNamedDeclaration' &&
      stmt.type !== 'ExportAllDeclaration'
    )
      continue;
    if (stmt.importKind === 'type' || stmt.exportKind === 'type') continue;
    const spec = stmt.source?.value;
    if (typeof spec !== 'string') continue;
    const hmrId = externalIdBySpecifier.get(spec);
    if (!hmrId) continue;
    if (moduleKind.get(hmrId) !== 'esm') continue;
    // Namespace imports (`import * as ns`) and `export *` may access exports tree-shaken away in the full build.
    if (stmt.type === 'ExportAllDeclaration') return true;
    const exported = exportsById.get(hmrId);
    if (!exported) return true;
    for (const s of stmt.specifiers ?? []) {
      if (s.importKind === 'type' || s.exportKind === 'type') continue;
      if (s.type === 'ImportNamespaceSpecifier') {
        return true;
      } else if (s.type === 'ImportDefaultSpecifier') {
        if (!exported.has('default')) return true;
      } else if (s.type === 'ImportSpecifier') {
        const imported = s.imported?.name ?? s.imported?.value;
        if (imported && !exported.has(imported)) return true;
      } else if (s.type === 'ExportSpecifier') {
        const local = s.local?.name ?? s.local?.value;
        if (local && !exported.has(local)) return true;
      }
    }
  }
  return false;
}

const NOOP_CSS_ID = '\0bake-hmr-noop-css';
const UNLOADED_EXTERNAL_PREFIX = '\0bake-hmr-unloaded:';

/**
 * Attempts a fast incremental single-module HMR patch build on top of `prev`.
 * Returns a `NativeDevResult` (`css` when unchanged, or `patch`) on success,
 * throws on fail-closed / syntax errors (matching full build), or returns `null`
 * when a full rebuild is needed (new node_modules dep, CSS change, new capability, etc.).
 */
export async function tryIncrementalNativeHmr(
  opts: Record<string, any>,
  target: string,
  tools: BuildTools,
  prev: NativeDevState,
): Promise<NativeDevResult | null> {
  const fallback = (reason: string): null => {
    opts.onIncrementalFallback?.(reason);
    return null;
  };
  const graph = prev.incremental;
  if (!graph) return fallback('no-graph');
  if (opts.checkOnly) return fallback('check-only');
  if (opts.structural) return fallback('structural-change');
  if (prev.target !== target || graph.target !== target) return fallback('target-mismatch');
  if (graph.renderer !== (opts.renderer ?? 'octane')) return fallback('renderer-mismatch');
  if (graph.optsFingerprint !== computeOptsFingerprint(opts)) return fallback('opts-fingerprint');

  // 1. Check explicit changedFiles hint from `bake dev` (if present).
  const changedHint: string[] | undefined = Array.isArray(opts.changedFiles) ? opts.changedFiles : undefined;
  const hintScriptRels: string[] = [];
  let hintHasCss = false;
  if (changedHint?.length) {
    for (const rel of changedHint) {
      const cleanRel = rel.replaceAll('\\', '/').replace(/^\.\//, '');
      if (isIncrementalEligibleCssFile(cleanRel)) {
        hintHasCss = true;
      } else if (isIncrementalEligibleFile(cleanRel)) {
        hintScriptRels.push(cleanRel);
      } else {
        return fallback(`ineligible-file:${rel}`);
      }
    }
  }

  // 2. Track CSS file changes (newly created/deleted CSS still falls back to full build).
  let cssChanged = hintHasCss;
  const nextCssFiles = new Map(graph.cssFiles);
  for (const [cssAbs, prevHash] of graph.cssFiles) {
    if (!existsSync(cssAbs)) {
      if (prevHash !== '') return fallback(`css-deleted:${cssAbs}`);
      continue;
    }
    if (prevHash === '') return fallback(`css-created:${cssAbs}`);
    try {
      const nextHash = sha256(readFileSync(cssAbs, 'utf8'));
      if (nextHash !== prevHash) {
        cssChanged = true;
        nextCssFiles.set(cssAbs, nextHash);
      }
    } catch {
      return fallback(`css-read-error:${cssAbs}`);
    }
  }

  // 3. Find changed app source files.
  const changedEntries: { id: string; abs: string; contentHash: string; source: string }[] = [];
  for (const f of graph.appFiles.values()) {
    if (!existsSync(f.abs)) return fallback(`app-file-deleted:${f.id}`);
    let source: string;
    try {
      source = readFileSync(f.abs, 'utf8');
    } catch {
      return fallback(`app-file-read-error:${f.id}`);
    }
    const contentHash = sha256(source);
    if (contentHash !== f.contentHash) {
      // An edit here can render (or stop guarding) SwiftUI that `bake build` decided on.
      if (graph.swiftUiReach.has(f.abs)) return fallback(`swift-ui-reach:${f.id}`);
      changedEntries.push({ id: f.id, abs: f.abs, contentHash, source });
    }
  }

  // 4. If Tailwind is active, detect newly introduced candidate utility class tokens.
  //    Instead of falling back to a full 200+ module Rolldown rebuild, we rebuild ONLY CSS in parallel!
  let hasNewTailwindTokens = false;
  const newlySeenTokens: string[] = [];
  if (graph.usesTailwind) {
    for (const entry of changedEntries) {
      const tokens = extractClassTokens(entry.source);
      if (hasNewClassToken(tokens, graph.seenClassTokens)) {
        hasNewTailwindTokens = true;
        for (const t of tokens) {
          if (!graph.seenClassTokens.has(t)) newlySeenTokens.push(t);
        }
      }
    }
  }
  const needsCssRebuild = cssChanged || hasNewTailwindTokens;
  const appFilePaths = [...graph.appFiles.values()].map((f) => f.abs);
  const outDir = join(opts.out, target);

  // Fast CSS-only path: zero JS compilation!
  if (changedEntries.length === 0) {
    // Never silently no-op if the watcher reported an edit to a script outside `graph.appFiles`
    // (e.g. a worker script, an elided app barrel, or a newly created platform override).
    if (hintScriptRels.some((rel) => !graph.appFiles.has(rel))) {
      return fallback('unindexed-changed-file');
    }
    if (!needsCssRebuild) {
      return { kind: 'css', css: prev.css, state: prev, warnings: [] };
    }
    const rebuiltCss = await rebuildNativeCssIncremental({
      opts,
      target,
      tools,
      cssEntryFiles: graph.cssEntryFiles,
      prevFontFilesHash: graph.fontFilesHash,
      prevAssetPaths: graph.assetPaths,
      appFilePaths,
      outDir,
    });
    if (!rebuiltCss) return fallback('css-assets-or-fonts-changed');
    rmSync(outDir, { recursive: true, force: true });
    const nextState: NativeDevState = {
      ...prev,
      css: rebuiltCss.css,
      incremental: { ...graph, cssFiles: nextCssFiles },
    };
    return { kind: 'css', css: rebuiltCss.css, state: nextState, warnings: [] };
  }

  // Kick off CSS-only incremental rebuild in parallel with single-module JS compilation when needed.
  let cssRebuildPromise: Promise<
    { ok: true; value: IncrementalCssResult | null } | { ok: false; error: unknown }
  > | null = null;
  if (needsCssRebuild) {
    cssRebuildPromise = rebuildNativeCssIncremental({
      opts,
      target,
      tools,
      cssEntryFiles: graph.cssEntryFiles,
      prevFontFilesHash: graph.fontFilesHash,
      prevAssetPaths: graph.assetPaths,
      appFilePaths,
      outDir,
    }).then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    );
  }

  // 5. Run a single-module externalized Rolldown build on ONLY the changed app files!
  const { build, octane, parseAst, react, compiler, adapter } = tools;
  const ui = uiScope(opts.root, target);
  const removed = removedModules(opts.root);
  const modules = movedModules(opts.root);
  const platform = platformFiles(opts.root, target);
  const images = imageAssets(opts.root, target);
  const workers = nativeWorkersPlugin(opts.root, parseAst);
  const styles = cssSources(opts.root);
  const viewList = appViews(opts.root);
  const jsx = react?.reactChecks(opts.root, target, viewList);
  const hostCalls = process.env.BAKE_REACT_HOST_CALLS !== '0' && react?.hostCalls;

  const changedAbsSet = new Set(changedEntries.map((e) => e.abs));
  const knownHmrIds = new Set(prev.modules.keys());
  const newlyIncludedAppFiles = new Map<string, string>(); // rel id -> realAbs
  const externalSpecsByImporter = new Map<string, Map<string, string>>();
  let needsFullBuildReason: string | null = null;
  const prunedBarrelPaths = new Set<string>();

  const externalizePlugin = {
    name: 'bake-hmr-externalize',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      async handler(this: any, source: string, importer: string | undefined, options: any) {
        if (!importer || source === NOOP_CSS_ID || source.startsWith('\0')) return null;
        if (knownHmrIds.has(source)) return { id: source, external: true };
        const impClean = importer.split('?')[0];
        const impReal = impClean.startsWith('\0') ? impClean : realpathOr(impClean).replaceAll('\\', '/');
        const fromElidedBarrel = impClean === '\0bake:renderer' || graph.elidedBarrelPaths.has(impReal);
        if (source === 'bake:renderer') {
          const existing = graph.virtualIds.get('\0bake:renderer');
          if (existing) {
            let map = externalSpecsByImporter.get(impReal);
            if (!map) externalSpecsByImporter.set(impReal, (map = new Map()));
            map.set(source, existing);
            return { id: existing, external: true };
          }
          return null;
        }
        // Fast O(1) in-memory resolution for re-exports inside elided barrels (e.g. `lucide-react`
        // with 2,100+ `./icons/*.mjs` entries): avoids thousands of async `this.resolve` + `realpathSync` calls.
        if (fromElidedBarrel && (source.startsWith('./') || source.startsWith('../')) && !source.includes('?')) {
          const base = resolve(dirname(impReal), source).replaceAll('\\', '/');
          const hasExt = /\.[cm]?[jt]sx?$/i.test(base);
          const candidates = hasExt ? [base] : [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`];
          for (const cand of candidates) {
            const existing = graph.idByAbsPath.get(cand);
            if (existing) {
              let map = externalSpecsByImporter.get(impReal);
              if (!map) externalSpecsByImporter.set(impReal, (map = new Map()));
              map.set(source, existing);
              return { id: existing, external: true, moduleSideEffects: false };
            }
            if (graph.elidedBarrelPaths.has(cand)) {
              return { id: cand, moduleSideEffects: false };
            }
          }
          if (hasExt) {
            return { id: `${UNLOADED_EXTERNAL_PREFIX}${base}`, external: true, moduleSideEffects: false };
          }
        }
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (!resolved) return null;
        if (resolved.external) return resolved;
        const cleanId = resolved.id.split('?')[0];
        if (cleanId.startsWith('\0')) {
          // Virtual native module spec (`\0bake:spec:...`) requires full native-module / permission linking.
          if (cleanId.startsWith('\0bake:spec') || cleanId.includes('native')) {
            needsFullBuildReason = `native-virtual:${source}`;
          }
          return resolved;
        }
        const realId = realpathOr(cleanId).replaceAll('\\', '/');
        if (changedAbsSet.has(realId)) return resolved;

        // Native module `.native.ts` spec imports require full `linkNativeImports` + `moduleSupport` + permission checks.
        if (/\.native\.[jt]sx?$/i.test(realId)) {
          needsFullBuildReason = `native-spec:${source}`;
        }

        // React custom native view wrappers require full `reactChecks` `viewImports` prop/value validation.
        if (graph.customViewWrappers.has(realId)) {
          needsFullBuildReason = `custom-view-wrapper:${source}`;
        }

        // A new import of a module that reaches SwiftUI `bake build` decided on (swift-ui-dev.ts).
        if (graph.swiftUiReach.has(realId)) {
          needsFullBuildReason = `swift-ui-reach:${source}`;
        }

        // Existing CSS side-effect import (`import './index.css'`): already in app.css!
        if (/\.css$/i.test(realId)) {
          if (graph.cssFiles.has(realId)) return NOOP_CSS_ID;
          needsFullBuildReason = `new-css:${source}`;
          return NOOP_CSS_ID;
        }

        // Existing bundled image/media asset: let imageAssets load its asset:// URL if unchanged, else full build.
        if (graph.assetPaths.has(realId)) {
          return resolved;
        }

        const existingHmrId = graph.idByAbsPath.get(realId);
        if (existingHmrId) {
          let map = externalSpecsByImporter.get(impReal);
          if (!map) externalSpecsByImporter.set(impReal, (map = new Map()));
          map.set(source, existingHmrId);
          return { id: existingHmrId, external: true, ...(fromElidedBarrel ? { moduleSideEffects: false } : {}) };
        }

        // Pure re-export barrel that was elided in the full build (e.g. `@bake-native/react/src/index.js`,
        // `lucide-react`, `octane/dist/universal-native.js`): let Rolldown resolve through it to the real chunk!
        if (graph.elidedBarrelPaths.has(realId)) {
          return { ...resolved, moduleSideEffects: false };
        }

        // Newly created app source file inside project root -> bundle directly into this patch!
        const rel = relative(graph.root, realId).replaceAll('\\', '/');
        if (!fromElidedBarrel && isIncrementalEligibleFile(rel)) {
          newlyIncludedAppFiles.set(rel, realId);
          return resolved;
        }

        // Unloaded external (e.g. unused sibling icon inside `lucide-react` barrel, dead target branch,
        // or a brand-new `node_modules` dependency). Externalize with a sentinel prefix: if tree-shaking
        // eliminates it, the fast patch succeeds; if any live `require` survives, step 8 falls back to full build.
        return {
          id: `${UNLOADED_EXTERNAL_PREFIX}${realId}`,
          external: true,
          ...(fromElidedBarrel ? { moduleSideEffects: false } : {}),
        };
      },
    },
    load(id: string) {
      if (id === NOOP_CSS_ID) return 'export {};\n';
      if (id.startsWith('\0')) return null;
      const clean = id.split('?')[0];
      const real = realpathOr(clean).replaceAll('\\', '/');
      if (!graph.elidedBarrelPaths.has(real)) return null;
      if (!graph.prunedBarrelCache.has(real)) {
        let pruned: string | null = null;
        try {
          pruned = pruneBarrelSource(real, readFileSync(real, 'utf8'), graph.idByAbsPath, graph.elidedBarrelPaths);
        } catch {}
        graph.prunedBarrelCache.set(real, pruned);
      }
      const cached = graph.prunedBarrelCache.get(real);
      if (cached !== null && cached !== undefined) {
        prunedBarrelPaths.add(real);
        return { code: cached, moduleSideEffects: false };
      }
      return null;
    },
  };

  // Pre-check: for any changed file, verify imports against `exportsById` after resolution.
  const entryMap: Record<string, string> = {};
  for (const e of changedEntries) entryMap[e.id] = e.abs;

  const incrementalRendererModule = {
    ...rendererModule,
    load: {
      filter: { id: /^\0bake:renderer$/ },
      handler(id: string) {
        if (id !== '\0bake:renderer') return null;
        // Emit explicit named re-exports from the already-bundled Octane runtime chunks so
        // Rolldown resolves every import directly to its existing `__bakeHmr` module ID
        // without pulling in unused siblings via opaque `export *` externals.
        const lines: string[] = [];
        const seenExports = new Set<string>();
        const addReexports = (hmrId: string) => {
          const names = [...(graph.exportsById.get(hmrId) ?? [])].filter(
            (n) => n !== 'default' && /^[A-Za-z_$][\w$]*$/.test(n) && !seenExports.has(n),
          );
          if (!names.length) return;
          for (const n of names) seenExports.add(n);
          lines.push(`export { ${names.join(', ')} } from ${JSON.stringify(hmrId)};`);
        };
        for (const [abs, hmrId] of graph.idByAbsPath) {
          if (
            abs.endsWith('/octane/dist/universal-core.js') ||
            abs.endsWith('/octane/dist/universal-styles.js') ||
            abs.endsWith('/octane/dist/universal-native.js') ||
            abs.endsWith('/packages/octane/src/renderer.js') ||
            abs.endsWith('/@bake-native/octane/src/renderer.js')
          ) {
            addReexports(hmrId);
          }
        }
        if (lines.length) {
          return { code: lines.join('\n') + '\n', moduleSideEffects: false };
        }
        const code = rendererModule.load.handler(id);
        return code ? { code, moduleSideEffects: false } : null;
      },
    },
  };

  let buildResult: any;
  try {
    buildResult = await withPlatformFindings(
      platform,
      (found: BuildFinding[]) => throwErrors(failClosed(found, opts.root), target),
      () =>
        ui.guard(target, () =>
          build({
            root: opts.root,
            configFile: false,
            resolve: { dedupe: react ? ['react', 'react-dom'] : ['octane'] },
            ...(react && {
              oxc: {
                jsx: { runtime: 'automatic', development: true, refresh: true },
                jsxRefreshInclude: [devAppSources(opts.root)],
              },
            }),
            logLevel: 'silent',
            plugins: [
              // Run `externalizePlugin` first so its `this.resolve({ skipSelf: true })` delegates to
              // `tsconfigPathsPlugin`, `platform.plugin`, `jsx.plugin`, `removed.plugin`, `modules.plugin`
              // and then externalizes already-bundled stand-ins (`@radix-ui/*`) and platform files.
              externalizePlugin,
              tsconfigPathsPlugin(opts.root),
              platform.plugin,
              nativeSpecModules(opts.root),
              removed.plugin,
              modules.plugin,
              incrementalRendererModule,
              ui.plugin,
              images.plugin,
              pureModules(adapter),
              ...styles.plugins,
              ...(octane && compiler?.lowerViews ? [builtInViews(target, compiler.lowerViews)] : []),
              ...(graph.direct ? directExclude(opts.root, opts.direct) : []),
              octane?.({
                ...opts.compiler,
                hmr: 'vite',
                renderers: { registry: { native: NATIVE_RENDERER }, default: 'native' },
              }),
              jsx?.plugin,
              workers.plugin,
              ...(hostCalls ? [hostCalls()] : []),
            ],
            define: graph.define,
            build: {
              write: false,
              minify: false,
              target: 'es2020',
              cssCodeSplit: false,
              reportCompressedSize: false,
              sourcemap: 'hidden',
              lib: {
                entry: entryMap,
                formats: ['cjs'],
              },
              rolldownOptions: {
                treeshake: { manualPureFunctions: ['defineUniversalComponent', 'universalPlan'] },
                output: { preserveModules: true },
                optimization: { inlineConst: false },
                onwarn(warning: any) {
                  if (
                    warning?.code === 'MISSING_EXPORT' ||
                    /is not exported by/i.test(String(warning?.message ?? ''))
                  ) {
                    const rawExporter = typeof warning?.exporter === 'string' ? warning.exporter : '';
                    const msg = String(warning?.message ?? '').replaceAll('\\', '/');
                    // Octane's `\0bake:renderer` only re-exports helpers kept in the initial full build.
                    if (rawExporter === '\0bake:renderer' || msg.includes('bake:renderer')) {
                      needsFullBuildReason = 'renderer-missing-export';
                      return;
                    }
                    if (prunedBarrelPaths.size > 0) {
                      const exporter = rawExporter ? realpathOr(rawExporter).replaceAll('\\', '/') : '';
                      if (
                        (exporter && prunedBarrelPaths.has(exporter)) ||
                        [...prunedBarrelPaths].some((p) => msg.includes(p))
                      ) {
                        needsFullBuildReason = 'pruned-barrel-missing-export';
                      }
                    }
                  }
                },
              },
            },
          }),
        ),
    );
  } catch (e: any) {
    const msg = String(e?.message ?? '');
    if (/is not exported by|MISSING_EXPORT/i.test(msg)) {
      if (msg.includes('bake:renderer')) return fallback('renderer-missing-export');
      if (prunedBarrelPaths.size > 0) return fallback('pruned-barrel-missing-export');
    }
    throw e;
  }

  // Report any plugin-collected fail-closed findings immediately (even before checking needsFullBuild).
  const pluginErrors: BuildFinding[] = [
    ...removed.errors,
    ...ui.errors,
    ...(jsx?.errors ?? []),
    ...images.errors,
    ...modules.errors,
    ...platform.errors,
    ...workers.errors,
  ];
  // SwiftUI on a target it does not draw on is decided on the whole app (swift-ui-dev.ts).
  if (swiftUiSuspects(target, pluginErrors, ui.swiftImports).length) return fallback('swift-ui-target');
  if (pluginErrors.length) {
    throwErrors(failClosed(pluginErrors, opts.root), target);
  }

  if (needsFullBuildReason) return fallback(needsFullBuildReason);

  // Any newly discovered or content-changed image assets or workers need a full build.
  for (const [abs, entry] of images.assets) {
    const realAbs = realpathOr(abs).replaceAll('\\', '/');
    if (graph.assetPaths.get(realAbs) !== `asset://${entry.file}`) return fallback(`new-image:${realAbs}`);
  }
  if (workers.registry.size > 0) return fallback('has-workers');

  // If the watcher reported a changed script that was neither an indexed appFile nor bundled into this patch,
  // fall back so edits to worker scripts, elided app barrels, or new platform overrides are never ignored.
  if (hintScriptRels.some((rel) => !graph.appFiles.has(rel) && !newlyIncludedAppFiles.has(rel))) {
    return fallback('unindexed-changed-file');
  }

  const outputs: any[] = (Array.isArray(buildResult) ? buildResult : [buildResult]).flatMap((r: any) => r.output);
  if (outputs.some((o: any) => o.type === 'asset' && o.fileName?.endsWith('.css'))) return fallback('emitted-css');

  const chunks = outputs.filter((o: any) => o.type === 'chunk' && typeof o.code === 'string');
  if (!chunks.length) return fallback('no-chunks');

  // Separate Rolldown virtual runtime chunk from app chunks.
  let runtimeChunk: any = null;
  const virtualHelperChunks: { chunk: any; id: string; abs?: string }[] = [];
  const appChunks: { chunk: any; id: string; abs: string }[] = [];
  const localIdByFileName = new Map<string, string>();

  for (const chunk of chunks) {
    const facade = typeof chunk.facadeModuleId === 'string' ? chunk.facadeModuleId.split('?')[0] : null;
    if (facade === '\0rolldown/runtime.js') {
      runtimeChunk = chunk;
      continue;
    }
    if (facade === NOOP_CSS_ID) continue;
    if (facade === '\0bake:renderer') {
      const existingVirtId = graph.virtualIds.get(facade);
      const virtId = existingVirtId ?? '~_virtual/bake_renderer.js';
      localIdByFileName.set(chunk.fileName, virtId);
      if (!existingVirtId) virtualHelperChunks.push({ chunk, id: virtId });
      continue;
    }
    if (!facade || facade.startsWith('\0') || !isAbsolute(facade)) {
      // Unknown virtual/helper chunk -> fall back cleanly to full build.
      return fallback(`unknown-chunk:${chunk.fileName}:${facade}`);
    }
    const realAbs = realpathOr(facade).replaceAll('\\', '/');
    // Check if an existing asset chunk was loaded (e.g. `import logo from './logo.png'`).
    if (graph.assetPaths.has(realAbs)) {
      const existingId = graph.idByAbsPath.get(realAbs);
      if (existingId) {
        localIdByFileName.set(chunk.fileName, existingId);
        continue;
      }
      return fallback(`unmapped-asset:${realAbs}`);
    }
    // An elided re-export barrel (e.g. `octane/dist/universal-native.js`) emitted as a small
    // `export *` shim because its target was externalized: keep it as a helper chunk if all its
    // live requires point to modules already in the running bundle.
    if (graph.elidedBarrelPaths.has(realAbs)) {
      const helperId = `~_barrel/${sha256(realAbs).slice(0, 12)}.js`;
      localIdByFileName.set(chunk.fileName, helperId);
      virtualHelperChunks.push({ chunk, id: helperId, abs: realAbs });
      continue;
    }
    const existingId = graph.idByAbsPath.get(realAbs);
    const rel = existingId ?? relative(graph.root, realAbs).replaceAll('\\', '/');
    if (!devAppModule(rel) || !isIncrementalEligibleFile(rel)) {
      return fallback(`non-app-chunk:${rel}`);
    }
    localIdByFileName.set(chunk.fileName, rel);
    appChunks.push({ chunk, id: rel, abs: realAbs });
  }

  if (!appChunks.length) return fallback('no-app-chunks');

  // Check for newly imported names from previously tree-shaken ESM barrels using OXC's TS/TSX/TSRX parser
  // across BOTH edited app chunks and any emitted elided-barrel helper chunks.
  const barrelCheckTargets: string[] = [
    ...appChunks.map((a) => a.abs),
    ...virtualHelperChunks.flatMap((v) => (v.abs ? [v.abs] : [])),
  ];
  for (const abs of barrelCheckTargets) {
    const extMap = externalSpecsByImporter.get(abs);
    if (!extMap?.size) continue;
    let src: string;
    try {
      src = readFileSync(abs, 'utf8');
    } catch {
      return fallback(`read-barrel:${abs}`);
    }
    const ext = extname(abs).toLowerCase();
    const lang =
      ext === '.tsrx'
        ? 'tsrx'
        : ext === '.tsx'
          ? 'tsx'
          : ext === '.ts' || ext === '.mts' || ext === '.cts'
            ? 'ts'
            : ext === '.jsx'
              ? 'jsx'
              : 'js';
    const parsed = parseOxc(abs, src, { lang: lang as any });
    if (parsed.errors?.length || !parsed.program) return fallback(`parse-barrel:${abs}`);
    if (hasUnexportedNamedImport(parsed.program, extMap, graph.exportsById, graph.moduleKind)) {
      return fallback(`unexported-barrel-import:${abs}`);
    }
  }

  // Native module API calls (`NativeModuleRegistry`, `hasNative`, `invoke`, `native.*`) and custom view
  // wrappers require full cross-chunk `linkNativeImports` + `moduleSupport` + `appNative` + permission checks.
  for (const { abs, chunk } of appChunks) {
    if (
      /\b(?:NativeModuleRegistry|hasNative|invoke)\b/.test(chunk.code) ||
      (react && viewList.length > 0 && /\b(?:defineCustomView|CustomView|viewCommand)\b/.test(chunk.code))
    ) {
      return fallback(`native-api-ref:${abs}`);
    }
  }

  // If newly created/imported app files introduced unseen Tailwind tokens, ensure CSS is rebuilt too!
  if (graph.usesTailwind && newlyIncludedAppFiles.size > 0) {
    let newFileHasNewTokens = false;
    for (const realAbs of newlyIncludedAppFiles.values()) {
      try {
        const tokens = extractClassTokens(readFileSync(realAbs, 'utf8'));
        if (hasNewClassToken(tokens, graph.seenClassTokens)) {
          newFileHasNewTokens = true;
          for (const t of tokens) {
            if (!graph.seenClassTokens.has(t)) newlySeenTokens.push(t);
          }
        }
      } catch {}
    }
    if (newFileHasNewTokens && !cssRebuildPromise) {
      cssRebuildPromise = rebuildNativeCssIncremental({
        opts,
        target,
        tools,
        cssEntryFiles: graph.cssEntryFiles,
        prevFontFilesHash: graph.fontFilesHash,
        prevAssetPaths: graph.assetPaths,
        appFilePaths: [...appFilePaths, ...newlyIncludedAppFiles.values()],
        outDir,
      }).then(
        (value) => ({ ok: true as const, value }),
        (error) => ({ ok: false as const, error }),
      );
    }
  }

  // 6. Check capabilities on the emitted patch chunks (~0.3 ms).
  const patchRawChunks = appChunks.map((a) => a.chunk);
  const programs = patchRawChunks.map((c) => parseAst(c.code));
  const renderedViews = new Set<string>(jsx?.views);
  for (const program of programs) {
    for (const view of markupIssues(program, target).views) renderedViews.add(view);
  }
  const caps = graph.capabilities;
  if (
    (!caps.canvas && renderedViews.has('canvas')) ||
    (!caps.media && renderedViews.has('video')) ||
    (!caps.elementApi && (renderedViews.has('canvas') || programs.some(usesElementApi))) ||
    (!caps.pageElements && programs.some(usesPageElements)) ||
    (!caps.popover && programs.some(usesPopover)) ||
    (!caps.viewRef && programs.some(usesViewRef)) ||
    (!caps.visibility && programs.some(usesVisibility))
  ) {
    return fallback('new-dom-capability');
  }
  const usage = globalUsage(programs, (ref, i) => {
    if (!react) return true;
    const ch = patchRawChunks[i];
    return react.needsWebGlobal(ref, sourcePosition(ch, opts.root, dirname(resolve(opts.root, 'dist', ch.fileName))));
  });
  if (
    (!caps.webSocket && usage.bundles.has('webSocket')) ||
    (!caps.webFetch && (usage.bundles.has('webFetch') || usage.bundles.has('webSocket'))) ||
    (!caps.webCrypto && usage.bundles.has('webCrypto')) ||
    (!caps.dialogs && usage.bundles.has('dialogs')) ||
    (!caps.visualViewport && usage.bundles.has('visualViewport'))
  ) {
    return fallback(`new-global-capability:${[...usage.bundles].join(',')}`);
  }
  // Always validate `new Worker(...)` calls on patch chunks (even if the app already has workers).
  const workerErrors = validateNativeWorkerCalls(patchRawChunks, parseAst, (idx, offset) => {
    const ch = patchRawChunks[idx];
    return sourcePosition(ch, opts.root, dirname(resolve(opts.root, 'dist', ch.fileName)))(offset);
  });
  if (workerErrors.length) throwErrors(failClosed(workerErrors, opts.root), target);

  // Await parallel CSS rebuild (if started) so cross-source `var(--...)` linting sees the latest CSS.
  let nextCss = prev.css;
  if (cssRebuildPromise) {
    const settled = await cssRebuildPromise;
    if (!settled.ok) throw settled.error;
    if (!settled.value) return fallback('css-assets-or-fonts-changed');
    nextCss = settled.value.css;
  }

  // 7. Run full fail-closed bundle checks on the patch chunks (~1-2 ms).
  const installed = appModules(opts.root);
  const appCatalog = installed.filter((m: any) => m.kind !== 'view');
  const moduleNames = appCatalog.map((m: any) => m.module);
  const prepared = patchRawChunks
    .filter((chunk, idx) => !DEV_ONLY_MODULE.test(appChunks[idx].id))
    .map((chunk) => prepareBundleCheck(chunk, opts.root, target, parseAst, opts.renderer, true));
  linkNativeImports(prepared);

  const checkErrors: BuildFinding[] = [];
  const sourceWarnings: string[] = [];
  const inlineStyles: CssSource[] = [...(jsx?.styles ?? []), ...styles.sources.filter((s) => !/\.css$/.test(s.file))];
  const patchViews = new Set<string>(jsx?.views);

  // css-font-face-scoped: @font-face inside component <style> is rejected on native targets.
  for (const s of styles.sources) {
    if (/\.tsrx$/.test(s.file) && fontFaceBlocks(s.css).length > 0) {
      checkErrors.push({
        file: s.file,
        line: s.line,
        column: 1,
        id: 'css-font-face-scoped',
        message:
          "@font-face in a component <style> is not supported on native targets: hosts register fonts from the app's .css files before the first frame. Instead: declare it in a .css file the app imports (css-font-face-scoped).",
      });
    }
  }

  for (const p of prepared) {
    const r = finishBundleCheck(p, moduleNames);
    checkErrors.push(...intlLint(p, target, graph.hasIntl));
    sourceWarnings.push(...r.warnings);
    checkErrors.push(...swiftUiTarget(r.errors, r.swiftUses, ui.swiftImports, target));
    inlineStyles.push(...r.styles);
    for (const v of r.views as Iterable<string>) patchViews.add(v);
    // Any newly referenced native module not already linked in the full bundle -> fall back to full build.
    for (const u of r.nativeUses) {
      if (!u.module || !graph.nativeModuleNames.has(u.module)) return fallback(`new-native-module:${u.module}`);
    }
  }
  // Check native views on the patch chunks.
  const usedPatchViews = usedViews(patchViews, viewList);
  for (const issue of viewIssues(usedPatchViews, viewList, target)) {
    checkErrors.push({ ...issue, ...jsx?.viewLocations?.get(issue.subject) });
  }
  for (const v of patchViews) {
    if (!graph.viewTags.has(v)) return fallback(`new-view-tag:${v}`);
  }
  // Lint any inline/scoped styles in the patch chunks together with `nextCss` so cross-source `var(--...)` works.
  if (inlineStyles.length) {
    const lintTarget =
      target === 'android' ? { target, androidMinSdk: opts.androidMinSdk ?? ANDROID_MIN_SDK } : { target };
    const baseCss = nextCss ? fontsAsWritten(nextCss).css : '';
    const lintSources = baseCss ? [{ file: LOWERED_CSS, line: 1, css: baseCss }, ...inlineStyles] : inlineStyles;
    checkErrors.push(...lintCSS({ sources: lintSources, ...lintTarget }).filter((d: any) => d.file !== LOWERED_CSS));
  }
  // `host.emit` / `host?.emit` removal check on changed sources (exact same check as `buildNative`).
  for (const { id, abs } of appChunks) {
    try {
      const text = readFileSync(abs, 'utf8');
      for (const issue of hostEmitIssues(text)) {
        checkErrors.push({ ...issue, file: id });
      }
    } catch {}
  }
  if (checkErrors.length) {
    throwErrors(failClosed(checkErrors, opts.root), target);
  }

  // 8. Rewrite each patch chunk into a `__bakeHmr.define` factory and verify all requires resolve.
  let runtimeTargetId = graph.rolldownRuntimeId;
  let nextRolldownRuntimeId = graph.rolldownRuntimeId;
  let nextRolldownRuntimeExports = graph.rolldownRuntimeExports;
  const helperDefines: { id: string; chunk: any; code: string }[] = [];
  const nextModules = new Map(prev.modules);

  if (runtimeChunk) {
    const canReuseExisting =
      Boolean(graph.rolldownRuntimeId && graph.rolldownRuntimeExports) &&
      (runtimeChunk.exports ?? []).every((e: string) => graph.rolldownRuntimeExports!.has(e));
    if (!canReuseExisting) {
      // Pure-ESM apps (e.g. Octane) may lack `__toESM` in the full build's Rolldown runtime chunk.
      // Emit a content-addressed helper module so app chunks keep exact 1:1 symbolication line numbers
      // and `hmr-runtime.js` never serves stale exports for an already-evaluated runtime ID.
      const rtHash = sha256(runtimeChunk.code);
      const rtId = `~_virtual/_rolldown/runtime_inc_${rtHash.slice(0, 12)}.js`;
      const rtCode = `__bakeHmr.define(${JSON.stringify(rtId)}, ${DEV_FACTORY_HEAD.slice(1)}${runtimeChunk.code}${DEV_FACTORY_TAIL.slice(0, -1)});\n`;
      if (!prev.modules.has(rtId)) {
        helperDefines.push({ id: rtId, chunk: runtimeChunk, code: rtCode });
        nextModules.set(rtId, sha256(rtCode));
      }
      runtimeTargetId = rtId;
      if (!graph.rolldownRuntimeId) {
        nextRolldownRuntimeId = rtId;
        nextRolldownRuntimeExports = new Set<string>(runtimeChunk.exports ?? []);
      }
    }
  }

  const patchModules: { id: string; chunk: any; code: string; hash: string }[] = [];
  const nextAllowedIds = new Set([
    ...prev.modules.keys(),
    ...(runtimeTargetId ? [runtimeTargetId] : []),
    ...appChunks.map((a) => a.id),
    ...virtualHelperChunks.map((v) => v.id),
  ]);

  for (const { chunk, id } of virtualHelperChunks) {
    const rewritten = rewriteIncrementalChunkBody(chunk.code, {
      chunkDir: dirname(chunk.fileName),
      localIdByFileName,
      moduleKind: graph.moduleKind,
      runtimeFileName: runtimeChunk?.fileName,
      runtimeTargetId,
    });
    if (!rewritten.ok) return fallback(`rewrite-helper-failed:${id}`);
    const reqRe = /\brequire\((["'])([^"'\n]+)\1\)/g;
    for (let m = reqRe.exec(rewritten.body); m; m = reqRe.exec(rewritten.body)) {
      if (!nextAllowedIds.has(m[2])) return fallback(`unknown-helper-require:${id}->${m[2]}`);
    }
    const code = `__bakeHmr.define(${JSON.stringify(id)}, ${DEV_FACTORY_HEAD.slice(1)}${rewritten.body}${DEV_FACTORY_TAIL.slice(0, -1)});\n`;
    const hash = sha256(code);
    if (prev.modules.has(id) && prev.modules.get(id) !== hash) {
      // `hmr-runtime.js` caches evaluated `~_barrel/*` helper modules without re-evaluating them via `apply`,
      // so if an already-defined helper's exports changed (e.g. a newly imported icon from an elided barrel),
      // fall back cleanly to a full build instead of serving stale cached exports!
      return fallback(`helper-changed:${id}`);
    }
    if (!prev.modules.has(id)) {
      helperDefines.push({ id, chunk, code });
      nextModules.set(id, hash);
    }
  }

  for (const { chunk, id } of appChunks) {
    const rewritten = rewriteIncrementalChunkBody(chunk.code, {
      chunkDir: dirname(chunk.fileName),
      localIdByFileName,
      moduleKind: graph.moduleKind,
      runtimeFileName: runtimeChunk?.fileName,
      runtimeTargetId,
    });
    if (!rewritten.ok) return fallback(`rewrite-failed:${id}`);
    // Verify every require() points at a module known to the running app or this patch.
    const reqRe = /\brequire\((["'])([^"'\n]+)\1\)/g;
    for (let m = reqRe.exec(rewritten.body); m; m = reqRe.exec(rewritten.body)) {
      if (!nextAllowedIds.has(m[2])) return fallback(`unknown-require:${id}->${m[2]}`);
    }
    const code = `__bakeHmr.define(${JSON.stringify(id)}, ${DEV_FACTORY_HEAD.slice(1)}${rewritten.body}${DEV_FACTORY_TAIL.slice(0, -1)});\n`;
    const hash = sha256(code);
    patchModules.push({ id, chunk, code, hash });
  }

  // 9. Update graph snapshot & diff module hashes.
  const nextAppFiles = new Map(graph.appFiles);
  const nextIdByAbsPath = new Map(graph.idByAbsPath);
  const nextModuleKind = new Map(graph.moduleKind);
  const nextExportsById = new Map(graph.exportsById);

  for (const entry of changedEntries) {
    nextAppFiles.set(entry.id, { id: entry.id, abs: entry.abs, contentHash: entry.contentHash });
  }
  for (const [rel, realAbs] of newlyIncludedAppFiles) {
    try {
      const contentHash = sha256(readFileSync(realAbs, 'utf8'));
      nextAppFiles.set(rel, { id: rel, abs: realAbs, contentHash });
      nextIdByAbsPath.set(realAbs, rel);
    } catch {}
  }

  const changed: typeof patchModules = [];
  for (const pm of patchModules) {
    nextModuleKind.set(pm.id, classifyModuleKind(pm.chunk));
    nextExportsById.set(pm.id, new Set<string>(pm.chunk.exports ?? []));
    if (prev.modules.get(pm.id) !== pm.hash) {
      changed.push(pm);
    }
    nextModules.set(pm.id, pm.hash);
  }

  const nextSeenClassTokens = newlySeenTokens.length
    ? new Set([...graph.seenClassTokens, ...newlySeenTokens])
    : graph.seenClassTokens;

  const nextGraph: NativeHmrGraph = {
    ...graph,
    rolldownRuntimeId: nextRolldownRuntimeId,
    rolldownRuntimeExports: nextRolldownRuntimeExports,
    appFiles: nextAppFiles,
    cssFiles: nextCssFiles,
    seenClassTokens: nextSeenClassTokens,
    idByAbsPath: nextIdByAbsPath,
    moduleKind: nextModuleKind,
    exportsById: nextExportsById,
  };
  const nextState: NativeDevState = {
    ...prev,
    css: nextCss,
    modules: nextModules,
    incremental: nextGraph,
  };

  const warnings = [...new Set(sourceWarnings)];
  if (!changed.length) {
    rmSync(outDir, { recursive: true, force: true });
    return { kind: 'css', css: nextCss, state: nextState, warnings };
  }

  // 10. Emit `patch.js` and compile with `hermesc -O0` (if configured).
  mkdirSync(outDir, { recursive: true });
  const sourcePath = join(outDir, 'patch.js');
  const helperPrefix = helperDefines.map((h) => h.code).join('');
  writeFileSync(sourcePath, helperPrefix + devPatch(changed, [], graph.entry));
  const patchHbcPath = join(outDir, 'patch.hbc');
  const hermes = { hermesc: opts.hermesc, hermescFlags: opts.hermescFlags };
  const compiled = opts.hermesc
    ? hermescCompile(hermes, target, sourcePath, patchHbcPath)
    : { ms: 0, warnings: [] as string[] };

  // Include `helperDefines` before `changed` in `patchModules` so `DevSourceMapIndex.addPatch`
  // computes exact 1:1 line offsets for dev crash/error overlay symbolication.
  const emittedPatchModules = [
    ...helperDefines.map((h) => ({ id: h.id, chunk: h.chunk, code: h.code })),
    ...changed.map((m) => ({ id: m.id, chunk: m.chunk, code: m.code })),
  ];

  return {
    kind: 'patch',
    hbc: readFileSync(opts.hermesc ? patchHbcPath : sourcePath),
    modules: changed.map((m) => m.id),
    patchModules: emittedPatchModules,
    ...(nextCss !== prev.css ? { css: nextCss } : {}),
    state: nextState,
    hermescMs: compiled.ms,
    warnings: [...warnings, ...compiled.warnings],
  };
}
