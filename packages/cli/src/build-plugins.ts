import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, matchesGlob, normalize, relative, sep } from 'node:path';
import {
  UI_SCOPE,
  hostElementTest,
  importLine,
  isNodeBuiltin,
  nodeBuiltinIssue,
  parseSync as parseTsrx,
  swiftUiIssues,
  uiIssues,
} from '@bake-native/compiler';
import { parseModuleSpec, viewCatalog } from '@bake-native/codegen';
import { coreSource as here } from './toolchain.js';
import { failClosed, throwErrors, type BuildFinding, type SwiftImport, realpathOr } from './build-checks.ts';

export const octaneRenderer = '@bake-native/octane/renderer';

/**
 * The system modules that were @bake-native/octane subpaths (@bake-native/octane/clipboard, /linking, /share): they
 * are registry modules now (`bake add <name>`, then `native.<Module>`). Importing one is a build
 * error at the import, on every target; the build still completes with stand-in exports so every
 * such import is reported at once (and Vite's own resolve error does not hide the message).
 */
const MOVED_MODULES: Record<string, { name: string; module: string; exports: string[] }> = {
  '@bake-native/octane/clipboard': { name: 'clipboard', module: 'Clipboard', exports: ['writeText', 'readText'] },
  '@bake-native/octane/linking': {
    name: 'linking',
    module: 'Linking',
    exports: ['openURL', 'canOpenURL', 'getInitialURL', 'getInitialURLSync', 'addEventListener'],
  },
  '@bake-native/octane/share': { name: 'share', module: 'Share', exports: ['share'] },
};

export function movedModules(root: string) {
  const errors: BuildFinding[] = [];
  const realRoot = realpathOr(root);
  const plugin = {
    name: 'bake-moved-modules',
    enforce: 'pre',
    resolveId: {
      order: 'pre' as const,
      filter: { id: /^@bake-native\/octane\/(?:clipboard|linking|share)$/ },
      handler(source: string, importer?: string) {
        const moved = MOVED_MODULES[source];
        if (!moved) return null;
        let text = '';
        try {
          text = readFileSync(importer!, 'utf8');
        } catch {}
        errors.push({
          file: importer ? relative(realRoot, realpathOr(importer.split('?')[0])).replaceAll('\\', '/') : source,
          line: importLine(text, source),
          column: 1,
          id: `module-${moved.name}`,
          message: `\`${source}\` is no longer part of @bake-native/octane: ${moved.module} is a registry module. Instead: \`bake add ${moved.name}\` copies it into native/${moved.name}/, then import { ${moved.module} } from '../native/${moved.name}/${moved.module}.native' (docs: guides/bake-add) (module-${moved.name}).`,
        });
        return `\0bake-moved:${source}`;
      },
    },
    load: {
      filter: { id: /^\0bake-moved:/ },
      handler(id: string) {
        if (!id.startsWith('\0bake-moved:')) return null;
        const moved = MOVED_MODULES[id.slice('\0bake-moved:'.length)];
        return moved.exports.map((e) => `export const ${e} = undefined;`).join('\n') + '\n';
      },
    },
  };
  return { plugin, errors };
}

/** Library modules with no side effects: dropped from the bundle when none of their exports is
 *  used (tsrx keeps template plans at module level, so tree-shaking alone keeps them).
 *  Normalize module ids before comparing them with paths on Windows. @bake-native/octane/ui/swift-ui is
 *  one: SwiftUI rendered only in a dead BAKE_TARGET branch leaves no swiftui-* host in an Android
 *  or Windows bundle (its one side effect, the web stylesheet, runs when the web uses it). */
export function pureModules(adapter: string | null | undefined) {
  if (!adapter) return null;
  const files = new Set(
    [
      'list.tsrx',
      'view.tsrx',
      'components.tsrx',
      'hooks.tsrx',
      'ui/native-tab-bar.tsrx',
      'ui/tab-bar.tsrx',
      'ui/css-tab-bar.tsrx',
      'ui/header.tsrx',
      'ui/elements.tsrx',
      'ui/slider-css.tsrx',
      'swift-ui/index.tsrx',
      'ui/swift-host.tsrx',
    ].map((file) => join(adapter, file)),
  );
  files.add(join(here, 'host.js'));
  files.add(join(here, 'swift-ui/index.js'));
  files.add(join(here, 'swift-ui/modifiers.js'));
  files.add(join(here, 'ui/swift.js'));
  return {
    name: 'bake-pure-modules',
    enforce: 'post',
    transform: {
      order: 'post' as const,
      filter: {
        id: /(?:list|view|components|hooks|native-tab-bar|tab-bar|css-tab-bar|header|elements|slider-css|swift-host|index)\.tsrx(?:\?|$)|(?:host|swift-ui[\\/]index|swift-ui[\\/]modifiers|ui[\\/]swift)\.js(?:\?|$)/,
      },
      handler(code: string, id: string) {
        if (files.has(normalize(id.split('?')[0]))) return { moduleSideEffects: false };
      },
    },
  };
}

/** Bundler plugin: @bake-native/octane/ui v0.1 scope (fail closed on every target, web included): imports of
 *  components it does not have, props it does not take, unknown literal values, prop spreads.
 *  Reads each app module that imports @bake-native/octane/ui from disk, so positions are the source's. */
export function uiScope(root: string, target = 'web') {
  const errors: BuildFinding[] = [];
  const swiftImports: SwiftImport[] = []; // app import sites of @bake-native/octane/ui/swift-ui (see swiftUiTarget)
  return {
    errors,
    swiftImports,
    /** Runs a bundler build; when it fails and this check found something, reports the findings
     *  (e.g. `import { List } from '@bake-native/octane/ui'` stops the bundler at the missing export). */
    async guard<T>(target: string, run: () => Promise<T>): Promise<T> {
      try {
        return await run();
      } catch (e) {
        if (errors.length) throwErrors(failClosed(errors, root), target);
        throw e;
      }
    },
    plugin: {
      name: 'bake-ui-scope',
      enforce: 'pre',
      transform: {
        order: 'pre' as const,
        filter: {
          id: { include: /\.(?:tsrx|[jt]sx?|mjs)(?:\?|$)/, exclude: /[\\/]node_modules[\\/]/ },
          code: /@bake-native\/octane\/(?:ui|swift-ui)\b/,
        },
        handler(code: string, id: string) {
          const file = id.split('?')[0];
          if (
            id.startsWith('\0') ||
            file.includes('/node_modules/') ||
            !/\.(tsrx|[jt]sx?|mjs)$/.test(file) ||
            !/@bake-native\/octane\/(ui|swift-ui)\b/.test(code)
          )
            return;
          let text = code;
          try {
            text = readFileSync(file, 'utf8');
          } catch {}
          // Through symlinks on both sides (macOS: /var is /private/var), so the path is the app's.
          const real = (p: string) => {
            try {
              return realpathSync(p);
            } catch {
              return p;
            }
          };
          const rel = relative(real(root), real(file)).replaceAll('\\', '/');
          for (const i of swiftUiIssues(text, UI_SCOPE).imports) {
            const before = text.slice(0, i.index);
            swiftImports.push({
              file: rel,
              line: before.split('\n').length,
              column: i.index - before.lastIndexOf('\n'),
              module: i.module,
            });
          }
          for (const i of uiIssues(text, UI_SCOPE, target)) {
            const before = text.slice(0, i.index);
            errors.push({
              file: rel,
              line: before.split('\n').length,
              column: i.index - before.lastIndexOf('\n'),
              id: i.id,
              subject: i.subject,
              message: i.message,
            });
          }
        },
      },
    },
  };
}

/** Specifiers @bake-native/octane no longer has: each import is a fail-closed finding naming what replaced
 *  it (every target, web included). `stub` stands in for the module so the build reaches the
 *  report instead of stopping at its missing exports. */
export const REMOVED_MODULES: Record<string, { id: string; message: string; stub: string }> = {
  '@bake-native/octane/video': {
    id: 'view-video-removed',
    message:
      '@bake-native/octane/video (the Video native view) was removed. Instead: the built-in <video> element ' +
      '(<video src poster autoplay muted loop playsInline> with onLoadedMetadata / onPlay / onPause / onEnded / onTimeUpdate / onError, ' +
      'and ref.play() / ref.pause() / ref.currentTime; guide: /docs/guides/video) (view-video-removed).',
    stub: 'export function Video() { return null; }\nexport const VideoSignature = "";\n',
  },
  '@bake-native/react/rn': {
    id: 'react-rn-subpath-removed',
    message:
      '@bake-native/react/rn was removed: supported React Native-style primitives are exported directly from ' +
      '@bake-native/react (and @bake-native/octane). Instead: import from "@bake-native/react" (react-rn-subpath-removed).',
    stub: 'export * from "@bake-native/react";\n',
  },
};

/** Bundler plugin: imports of [`REMOVED_MODULES`] become findings (`errors`). */
export function removedModules(root: string) {
  const errors: BuildFinding[] = [];
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const plugin = {
    name: 'bake-removed-modules',
    enforce: 'pre',
    resolveId: {
      order: 'pre' as const,
      filter: { id: /^@bake-native\/(?:octane\/video|react\/rn)$/ },
      handler(id: string, importer?: string) {
        const removed = REMOVED_MODULES[id];
        if (!removed) return null;
        const file = importer ? relative(real(root), real(importer.split('?')[0])).replaceAll('\\', '/') : '.';
        let line = 1,
          column = 1;
        try {
          const text = readFileSync(importer!.split('?')[0], 'utf8');
          const at = text.search(new RegExp(`from\\s*['"]${id.replace(/[/.]/g, (c) => '\\' + c)}['"]`));
          if (at >= 0) {
            const before = text.slice(0, at);
            line = before.split('\n').length;
            column = at - before.lastIndexOf('\n');
          }
        } catch {}
        errors.push({ file, line, column, id: removed.id, subject: id, message: removed.message });
        return `\0bake-removed:${id}`;
      },
    },
    load: {
      filter: { id: /^\0bake-removed:/ },
      handler(id: string) {
        if (id.startsWith('\0bake-removed:')) return REMOVED_MODULES[id.slice('\0bake-removed:'.length)].stub;
      },
    },
  };
  return { plugin, errors };
}

/**
 * Fail-closed guard for Node.js built-in imports (`node:fs`, `fs`, `path`, `child_process`, ...)
 * in native bundles. Runs post-resolution so user aliases/polyfills take precedence, provides a
 * side-effect-free stub so dead `BAKE_TARGET === 'web'` branches tree-shake away cleanly, and
 * emits `node-builtin-import` findings for any stub that survives into the final native bundle.
 */
export function nodeBuiltinImports(root: string) {
  const realRoot = realpathOr(root);
  const findings = new Map<string, BuildFinding[]>();
  const stubExports = new Map<string, Set<string>>();
  const virtualIdByKey = new Map<string, string>();
  let seq = 0;

  const collectImportedNames = (text: string, specifier: string): string[] => {
    const names: string[] = [];
    const esc = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\bimport\\s+(?!type\\b)([^'";]*?)\\s*from\\s*['"]${esc}['"]`, 'g');
    for (const m of text.matchAll(re)) {
      const braces = /\{([^}]*)\}/.exec(m[1]);
      if (!braces) continue;
      for (const part of braces[1].split(',')) {
        const cleaned = part.trim();
        if (!cleaned || /^type\s+/.test(cleaned)) continue;
        const imported = /^([A-Za-z_$][\w$]*)/.exec(cleaned)?.[1];
        if (imported && imported !== 'default') names.push(imported);
      }
    }
    return names;
  };

  const plugin = {
    name: 'bake-node-builtins',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      async handler(this: any, source: string, importer?: string, options?: any) {
        if (!isNodeBuiltin(source)) return null;
        if (!importer || importer.startsWith('\0')) return null;
        // Let any real user alias or installed browser polyfill resolve first,
        // but reject Vite's empty `__vite-browser-external` stub and externals.
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (
          resolved &&
          !resolved.external &&
          !resolved.id.includes('__vite-browser-external') &&
          !resolved.id.startsWith('\0')
        ) {
          return resolved;
        }
        const cleanImporter = importer.split('?')[0];
        const file = cleanImporter ? relative(realRoot, realpathOr(cleanImporter)).replaceAll('\\', '/') : source;
        const key = `${file}\0${source}`;
        let virtualId = virtualIdByKey.get(key);
        if (!virtualId) {
          virtualId = `\0bake-node-builtin:${++seq}:${source}`;
          virtualIdByKey.set(key, virtualId);
        }
        let text = '';
        if (cleanImporter && existsSync(cleanImporter)) {
          try {
            text = readFileSync(cleanImporter, 'utf8');
          } catch {}
        }
        let exports = stubExports.get(virtualId);
        if (!exports) stubExports.set(virtualId, (exports = new Set()));
        for (const name of collectImportedNames(text, source)) exports.add(name);
        const line = importLine(text, source);
        const list = findings.get(virtualId) ?? [];
        if (!list.some((f) => f.file === file && f.line === line && f.subject === source)) {
          list.push({ file, line, column: 1, ...nodeBuiltinIssue(source) });
          findings.set(virtualId, list);
        }
        return virtualId;
      },
    },
    load: {
      filter: { id: /^\0bake-node-builtin:/ },
      handler(id: string) {
        if (!id.startsWith('\0bake-node-builtin:')) return null;
        const exports = [...(stubExports.get(id) ?? [])];
        const lines = [
          'const __s = globalThis.__bakeNodeBuiltinStub;',
          'export default __s;',
          ...exports.map((n) => `export const ${n} = __s;`),
        ];
        return { code: lines.join('\n') + '\n', map: null, moduleSideEffects: false };
      },
    },
  };

  const survivingErrors = (chunks: any[]): BuildFinding[] => {
    if (!findings.size) return [];
    const liveIds = new Set<string>(chunks.flatMap((c) => c.moduleIds ?? []));
    const out: BuildFinding[] = [];
    for (const [virtualId, list] of findings) {
      if (liveIds.has(virtualId)) out.push(...list);
    }
    return out;
  };

  return { plugin, survivingErrors };
}

/**
 * Captures the reverse module importer graph (`file -> importers[]`, relative to `root`)
 * from Rolldown/Vite's built-in module graph during `generateBundle`, with zero extra disk reads.
 * Normalization (`realpathSync`) is deferred lazily until `getImportersOf()` is called (i.e. only
 * when at least one post-bundle finding originates in `node_modules/`), and memoized per module ID.
 */
export function moduleGraphPlugin(root: string) {
  const rawGraph = new Map<string, string[]>();
  let normalized: Map<string, string[]> | null = null;
  const plugin = {
    name: 'bake-module-graph',
    generateBundle(this: any) {
      rawGraph.clear();
      normalized = null;
      if (typeof this.getModuleIds !== 'function') return;
      for (const id of this.getModuleIds()) {
        if (typeof id !== 'string' || id.startsWith('\0')) continue;
        const info = this.getModuleInfo?.(id);
        const imps = info?.importers;
        const dyn = info?.dynamicImporters;
        if (!imps?.length && !dyn?.length) continue;
        const list: string[] = [];
        if (imps) for (const x of imps) if (typeof x === 'string' && !x.startsWith('\0')) list.push(x);
        if (dyn) for (const x of dyn) if (typeof x === 'string' && !x.startsWith('\0')) list.push(x);
        if (list.length) rawGraph.set(id, list);
      }
    },
  };
  const getImportersOf = (): Map<string, string[]> => {
    if (normalized) return normalized;
    const realRoot = realpathOr(root);
    const normCache = new Map<string, string>();
    const norm = (id: string): string => {
      let cached = normCache.get(id);
      if (cached !== undefined) return cached;
      const clean = id.split('?')[0];
      cached = clean.startsWith('\0') ? clean : relative(realRoot, realpathOr(clean)).replaceAll('\\', '/');
      normCache.set(id, cached);
      return cached;
    };
    const out = new Map<string, string[]>();
    for (const [id, imps] of rawGraph) {
      out.set(norm(id), imps.map(norm));
    }
    normalized = out;
    return out;
  };
  return { plugin, getImportersOf };
}

/**
 * Module specs (`<Name>.native.ts` extending `NativeModule`):
 * - Production builds (`dev: false`): compile the real TypeScript (`export const <Name> =
 *   NativeModuleRegistry.getEnforcing<<Name>>('<Name>')`) as-is, and attach `moduleSideEffects: false`
 *   plus `/* @__PURE__ *\/` after TS stripping so unused specs behind dead `BAKE_TARGET` branches
 *   always tree-shake cleanly.
 * - Unbundled web dev server (`dev: true`): the dev server serves ES modules without dead-branch elimination,
 *   so load module specs as lazy `NativeModuleRegistry` proxies so `BAKE_TARGET`-branched native-only
 *   modules do not throw on page load (actual calls on web still throw `E_UNAVAILABLE`, or no-op
 *   when the spec declares `unsupported: 'noop'`).
 * View specs (`extends NativeView`) and ordinary `.native.ts` platform files are untouched.
 */
export function nativeSpecModules(root: string, { dev = false }: { dev?: boolean } = {}) {
  const realRoot = realpathOr(root);
  const SPEC_PACKAGES = new Set(['@bake-native/core', '@bake-native/octane', '@bake-native/react']);
  const readModuleSpec = (file: string) => {
    if (!file.endsWith('.native.ts') || !existsSync(file)) return null;
    const text = readFileSync(file, 'utf8');
    if (!/\bNativeModule\b/.test(text)) return null;
    const { program, errors } = parseTsrx(file, text, { lang: 'ts' });
    if (errors?.length) return null;
    const isModuleSpec = program!.body.some(
      (s: any) =>
        s.type === 'ExportNamedDeclaration' &&
        s.declaration?.type === 'TSInterfaceDeclaration' &&
        (s.declaration.extends ?? []).some((e: any) => e.expression?.name === 'NativeModule'),
    );
    if (!isModuleSpec) return null;
    const specImport = program!.body.find(
      (s: any) => s.type === 'ImportDeclaration' && SPEC_PACKAGES.has(s.source?.value),
    ) as any;
    const specPkg: string = specImport?.source?.value ?? '@bake-native/core';
    const rel = relative(realRoot, realpathOr(file)).replaceAll('\\', '/');
    return { spec: parseModuleSpec(text, rel.startsWith('..') ? basename(file) : rel), specPkg };
  };
  const GET_ENFORCING = /\bNativeModuleRegistry\s*\.\s*getEnforcing\s*\(/;
  const PURE_GET_ENFORCING = /\/\*\s*[@#]__PURE__\s*\*\/\s*NativeModuleRegistry\s*\.\s*getEnforcing\s*\(/;
  return {
    name: 'bake-native-spec-modules',
    load: {
      order: 'pre' as const,
      filter: { id: /\.native\.ts(?:\?|$)/ },
      handler(id: string) {
        if (!dev) return null;
        const parsed = readModuleSpec(id.split('?')[0]);
        if (!parsed) return null;
        const name = JSON.stringify(parsed.spec.name);
        const opts = parsed.spec.unsupported ? `, { unsupported: ${JSON.stringify(parsed.spec.unsupported)} }` : '';
        return {
          code: [
            `import { NativeModuleRegistry } from ${JSON.stringify(parsed.specPkg)};`,
            `const __inert = (k) => typeof k === 'symbol' || k === 'then' || k === 'toJSON' || k === '$$typeof';`,
            `const __get = () => NativeModuleRegistry.getEnforcing(${name}${opts});`,
            `const __opt = () => NativeModuleRegistry.get(${name});`,
            `export const ${parsed.spec.name} = /* @__PURE__ */ new Proxy({}, {`,
            `  get(_, k) { return __inert(k) ? undefined : __get()[k]; },`,
            `  has(_, k) { const m = __opt(); return m ? k in m : false; },`,
            `  ownKeys() { const m = __opt(); return m ? Reflect.ownKeys(m) : []; },`,
            `  getOwnPropertyDescriptor(_, k) { const m = __opt(); return m ? Reflect.getOwnPropertyDescriptor(m, k) : undefined; },`,
            `});`,
            '',
          ].join('\n'),
          map: null,
          moduleSideEffects: false,
        };
      },
    },
    transform: {
      order: 'post' as const,
      filter: { id: /\.native\.ts(?:\?|$)/ },
      handler(code: string, id: string) {
        if (dev) return null;
        const parsed = readModuleSpec(id.split('?')[0]);
        if (!parsed) return null;
        if (!GET_ENFORCING.test(code)) {
          return { moduleSideEffects: false };
        }
        // Preserve upstream source maps when /* @__PURE__ */ already survived TS stripping.
        if (PURE_GET_ENFORCING.test(code)) {
          return { moduleSideEffects: false };
        }
        return {
          code: code.replace(
            /(?<!\/\*\s*[@#]__PURE__\s*\*\/\s*)\bNativeModuleRegistry\s*\.\s*getEnforcing\s*\(/g,
            (match) => `/* @__PURE__ */ ${match}`,
          ),
          map: null,
          moduleSideEffects: false,
        };
      },
    },
  };
}

export const rendererModule = {
  name: 'bake-renderer',
  enforce: 'pre',
  resolveId: {
    order: 'pre' as const,
    filter: { id: /^bake:renderer$/ },
    handler(id: string) {
      if (id === 'bake:renderer') return '\0bake:renderer';
    },
  },
  load: {
    filter: { id: /^\0bake:renderer$/ },
    handler(id: string) {
      if (id === '\0bake:renderer')
        return `export * from 'octane/universal/native';\nexport { registerUniversalStyles } from ${JSON.stringify(octaneRenderer)};`;
    },
  },
};

/**
 * The pass-through `View` and `Text` of a .tsrx file as the host elements they render
 * (lower-views.ts), before Octane compiles it. No line moves, so findings keep their lines.
 */
export function builtInViews(
  target: string,
  lowerViews?: (code: string, file: string, target: string) => { code: string; count: number } | null,
) {
  return {
    name: 'bake-built-in-views',
    enforce: 'pre',
    transform: {
      order: 'pre' as const,
      filter: { id: /\.tsrx(?:\?|$)/ },
      handler(code: string, id: string) {
        if (!lowerViews) return null;
        const file = id.split('?')[0];
        if (!file.endsWith('.tsrx')) return null;
        const lowered = lowerViews(code, file, target);
        return lowered ? { code: lowered.code, map: null } : null;
      },
    },
  };
}

/**
 * bake.config.ts `direct: { exclude }`: in the matching .tsrx files the `style` value of every host
 * element and built-in view goes through `__bakeNoDirect` (host-runtime.js), which marks the object
 * so its signal bindings stay on the batch path (direct-style.js). Octane sees the same object
 * (`Image` copies its style and the mark with it).
 */
export function directExclude(root: string, direct: any) {
  const globs: string[] = direct?.on === false ? [] : (direct?.exclude ?? []);
  if (!globs.length) return [];
  return [
    {
      name: 'bake-direct-exclude',
      enforce: 'pre',
      transform(code: string, id: string) {
        if (!id.endsWith('.tsrx')) return null;
        const rel = relative(root, id).split(sep).join('/');
        if (!globs.some((g) => matchesGlob(rel, g))) return null;
        const parsed = parseTsrx(id, code, { lang: 'tsrx' });
        if (parsed.errors?.length) return null;
        const sites: any[] = [];
        const isHost = hostElementTest(parsed.program);
        const visit = (n: any) => {
          if (!n || typeof n !== 'object') return;
          if (Array.isArray(n)) {
            for (const c of n) visit(c);
            return;
          }
          if (n.type === 'JSXOpeningElement' && isHost(n)) {
            for (const a of n.attributes ?? []) {
              if (
                a.type === 'JSXAttribute' &&
                a.name?.name === 'style' &&
                a.value?.type === 'JSXExpressionContainer' &&
                a.value.expression?.type !== 'JSXEmptyExpression'
              ) {
                sites.push(a.value.expression);
              }
            }
          }
          for (const k in n) if (k !== 'parent' && n[k] && typeof n[k] === 'object') visit(n[k]);
        };
        visit(parsed.program);
        if (!sites.length) return null;
        let out = code;
        for (const e of sites.sort((x, y) => y.start - x.start)) {
          out = out.slice(0, e.start) + '__bakeNoDirect(' + out.slice(e.start, e.end) + ')' + out.slice(e.end);
        }
        return { code: out, map: null };
      },
    },
  ];
}

/** The views an app can use: @bake-native/octane's and its own (@bake-native/codegen). */
export function appViews(root: string) {
  const support = JSON.parse(readFileSync(join(here, 'native-support.json'), 'utf8'));
  return viewCatalog(root, {
    support,
    packageRoot: here,
    readFile: (f: string) => readFileSync(f, 'utf8'),
    listDir: (d: string) => readdirSync(d),
    exists: existsSync,
  });
}
