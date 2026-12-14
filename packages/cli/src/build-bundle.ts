import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, matchesGlob, normalize, relative, resolve, sep } from 'node:path';
import { parseSync as parseTsrx } from '@tsrx/oxc/parser';
import { directReport, hostElementTest } from './direct-report.ts';
import { canvasDependencies } from './canvas-dependencies.ts';
import { imageAssets } from './assets.ts';
import { parseModuleSpec } from './native-specs.ts';
import { viewCatalog } from './native-views.ts';
import {
  globalUsage,
  importLine,
  markupIssues,
  swiftUiIssues,
  uiIssues,
  usesCustomProperties,
  usesElementApi,
  usesPageElements,
  usesPopover,
  usesViewRef,
  usesVisibility,
} from './fail-closed.ts';
import * as UI_SCOPE from './ui-scope.js';
import { coreSource as here, NATIVE_RENDERER } from './toolchain.js';
import { formatjsEnabled, intlPlan } from './formatjs.ts';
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
import {
  failClosed,
  throwErrors,
  type BuildFinding,
  type SwiftImport,
  sourcePosition,
  realpathOr,
} from './build-checks.ts';

export const octaneRenderer = '@bake-native/octane/renderer';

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
 *  Normalize Vite module ids before comparing them with paths on Windows. @bake-native/octane/ui/swift-ui is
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

/** Vite plugin: @bake-native/octane/ui v0.1 scope (fail closed on every target, web included): imports of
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

/** Vite plugin: imports of [`REMOVED_MODULES`] become findings (`errors`). */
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
        let file = importer ? relative(real(root), real(importer.split('?')[0])).replaceAll('\\', '/') : '.';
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
 * Module specs (`<Name>.native.ts` extending `NativeModule`):
 * - Production builds (`dev: false`): compile the real TypeScript (`export const <Name> =
 *   NativeModuleRegistry.getEnforcing<<Name>>('<Name>')`) as-is, and attach `moduleSideEffects: false`
 *   plus `/* @__PURE__ *\/` after TS stripping so unused specs behind dead `BAKE_TARGET` branches
 *   always tree-shake cleanly.
 * - Unbundled web dev server (`dev: true`): Vite serves ES modules without dead-branch elimination,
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

/** Strip JSONC comments (`//`, `/* ... *\/`) and trailing commas outside string literals. */
export function stripJsonc(input: string): string {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < input.length) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) {
        out += input[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]!;
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && j + 1 < out.length) {
        cleaned += out[j + 1]!;
        j++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && (out[k] === ' ' || out[k] === '\t' || out[k] === '\r' || out[k] === '\n')) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

/** Resolve TypeScript `compilerOptions.paths` (e.g. `@/*` -> `./src/*`) across web and native builds. */
export function tsconfigPathsPlugin(root: string) {
  const tsconfigPath = join(root, 'tsconfig.json');
  const rules: Array<{ prefix: string; suffix: string; exact: boolean; targets: string[] }> = [];
  if (existsSync(tsconfigPath)) {
    try {
      const raw = stripJsonc(readFileSync(tsconfigPath, 'utf8'));
      const cfg = JSON.parse(raw);
      const co = cfg?.compilerOptions;
      const base = co?.baseUrl ? resolve(root, co.baseUrl) : root;
      const paths = co?.paths;
      if (paths && typeof paths === 'object') {
        for (const [pattern, rawTargets] of Object.entries(paths)) {
          if (!Array.isArray(rawTargets) || rawTargets.length === 0) continue;
          const star = pattern.indexOf('*');
          const targets = rawTargets
            .filter((t): t is string => typeof t === 'string')
            .map((t) => resolve(base, t).replace(/\\/g, '/'));
          if (targets.length === 0) continue;
          if (star === -1) {
            rules.push({ prefix: pattern, suffix: '', exact: true, targets });
          } else {
            rules.push({ prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1), exact: false, targets });
          }
        }
      }
    } catch {
      // Ignore malformed tsconfig.json; Vite will report unresolved imports normally.
    }
  }
  return {
    name: 'bake-tsconfig-paths',
    enforce: 'pre' as const,
    async resolveId(this: any, id: string, importer: string | undefined, options: any) {
      if (!rules.length || !importer || id.startsWith('\0') || id.startsWith('.') || id.startsWith('/')) return null;
      for (const rule of rules) {
        let matched: string | null = null;
        if (rule.exact) {
          if (id === rule.prefix) matched = '';
        } else if (
          id.startsWith(rule.prefix) &&
          id.endsWith(rule.suffix) &&
          id.length >= rule.prefix.length + rule.suffix.length
        ) {
          matched = id.slice(rule.prefix.length, id.length - rule.suffix.length);
        }
        if (matched === null) continue;
        for (const target of rule.targets) {
          const candidate = rule.exact ? target : target.replace('*', matched);
          const resolved = await this.resolve(candidate, importer, { ...options, skipSelf: true });
          if (resolved) return resolved;
        }
      }
      return null;
    },
  };
}

/** The entry names of a bake dev native bundle: the app, and React's refresh runtime. */
export const DEV_ENTRY = 'bake-entry';
export const DEV_REFRESH = 'bake-refresh';
/** The app's own source files (TypeScript, JSX), as the bundler names them: what React's refresh transform runs on. */
export function devAppSources(root: string): RegExp {
  const base = realpathOr(root)
    .replaceAll('\\', '/')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${base}/(?!node_modules/|\\.bake/)(?:(?!/node_modules/).)*\\.[tj]sx?$`, 'i');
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

/** The views an app can use: @bake-native/octane's and its own (src/native-views.ts). */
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

/** Run the native Vite passes. Only the final pass contributes assets and module findings. */
export async function bundleNative(
  opts: Record<string, any>,
  gen: string,
  target: string,
  { build, octane, parseAst, react, compiler, adapter, refreshRuntime }: BuildTools,
  stylePlugins: unknown[],
  fonts: { plugin: unknown; errors: BuildFinding[] },
) {
  const hmr = opts.hmr;
  const ui = uiScope(opts.root, target);
  const removed = removedModules(opts.root);
  const extensions = formatjsEnabled(target, opts.locales);
  // The host runtime's fetch / URL / AbortController (web-fetch.js, ~65 KB of bytecode)
  // goes into the bundle only when the app or a dependency references one of those globals:
  // built without it first, then again with it if the bundle names one (BAKE_WEB_FETCH=1 always
  // includes it, =0 never).
  let images = imageAssets(opts.root, target);
  let modules: ReturnType<typeof movedModules> | null = null;
  let loadedModules = new Set<string>();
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
  // The host runtime's optional parts (each `__BAKE_<NAME>__`), in the bundle only when it names
  // what they install.
  const bundle = (
    webFetch: boolean,
    {
      elementApi = false,
      media = false,
      canvas = false,
      pageElements = false,
      popover = false,
      viewRef = false,
      webCrypto = false,
      webSocket = false,
      dialogs = false,
      visibility = false,
      visualViewport = false,
    } = {},
  ) => (
    (modules = movedModules(opts.root)),
    (platform = platformFiles(opts.root, target)),
    (workers = nativeWorkersPlugin(opts.root, parseAst)),
    (loadedModules = new Set<string>()),
    withPlatformFindings(
      platform,
      (found: BuildFinding[]) => throwErrors(failClosed(found, opts.root), target),
      () =>
        ui.guard(target, () =>
          build({
            root: opts.root,
            configFile: false,
            resolve: { dedupe: react ? ['react', 'react-dom'] : ['octane'] },
            // One universal core for the app and the host runtime. bake dev: React's development
            // build, and the refresh transform in the app's own modules.
            ...(react && {
              oxc: hmr
                ? {
                    jsx: { runtime: 'automatic', development: true, refresh: true },
                    jsxRefreshInclude: [devAppSources(opts.root)],
                  }
                : { jsx: { runtime: 'automatic', development: false } },
            }),
            logLevel: 'silent',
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
              ...(canvas ? [canvasDependencies()] : []),
              ...stylePlugins,
              fonts.plugin,
              ...(direct ? directExclude(opts.root, opts.direct) : []),
              ...(octane && compiler?.lowerViews ? [builtInViews(target, compiler.lowerViews)] : []),
              octane?.({
                ...opts.compiler,
                hmr: hmr ? 'vite' : false,
                renderers: { registry: { native: NATIVE_RENDERER }, default: 'native' },
              }),
              jsx?.plugin,
              react?.schedulerClock,
              workers.plugin,
              ...(hmr
                ? [
                    {
                      name: 'bake-hmr-loaded-modules',
                      moduleParsed(info: { id?: string }) {
                        if (info.id && !info.id.startsWith('\0')) {
                          loadedModules.add(realpathOr(info.id.split('?')[0]).replaceAll('\\', '/'));
                        }
                      },
                    },
                  ]
                : []),
              ...(!hmr ? [lazyRouteScreensPlugin(parseAst)] : []),
              ...(hostCalls ? [hostCalls()] : []),
            ],
            // The `document` members native targets have: the core's focused element, and the document's
            // own html and body elements (class, attributes, inline style: host-runtime.js).
            define: nativeDefines(
              target,
              opts,
              {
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
              },
              direct,
              Boolean(hmr),
            ),
            build: {
              write: false,
              minify: false,
              target: 'es2020',
              cssCodeSplit: false,
              reportCompressedSize: false,
              lib: hmr
                ? {
                    // One CommonJS chunk per module (preserveModules below).
                    entry: {
                      [DEV_ENTRY]: join(gen, 'native-entry.js'),
                      ...(react && refreshRuntime
                        ? { [DEV_REFRESH]: join(dirname(refreshRuntime), 'refresh-native.js') }
                        : {}),
                    },
                    formats: ['cjs'],
                    cssFileName: 'app',
                  }
                : {
                    entry: { app: join(gen, 'native-entry.js') },
                    formats: ['cjs'],
                    cssFileName: 'app',
                  },
              // Positions of the fail-closed findings (not written, not referenced from app.js).
              sourcemap: 'hidden',
              // Octane's compiled components and template plans have no side effects (the call tags a
              // function / freezes a plan): a component the bundle never renders, such as the SwiftUI
              // block of `const Block = APPLE ? AppleBlock : OtherBlock` on Android, is dropped with
              // what only it imports (@bake-native/octane/ui/swift-ui), instead of failing ui-swift-ui-target.
              rolldownOptions: {
                treeshake: { manualPureFunctions: ['defineUniversalComponent', 'universalPlan'] },
                // bake dev: one chunk per module, and a module's constants stay in it (inlined into
                // their importers, a change of one would be a change of every module that reads it).
                ...(hmr
                  ? { output: { preserveModules: true }, optimization: { inlineConst: false } }
                  : {
                      output: {
                        entryFileNames: 'app.js',
                        chunkFileNames: 'chunks/[name]-[hash].js',
                        codeSplitting: {
                          groups: [
                            {
                              name: 'vendor',
                              test: /[\\/]node_modules[\\/](?:react|react-dom|react-reconciler|scheduler|octane)[\\/]|[\\/]packages[\\/](?:react|octane|core)[\\/]/,
                              // Always isolate the React framework runtime (~450 KiB) into an immutable
                              // `chunks/vendor-<hash>.hbc` in resumable builds for Delta OTA reuse, and
                              // whenever 2+ chunks share the framework (multi-screen / dynamic import apps)
                              // while keeping single-chunk non-resumable apps as a single app.hbc.
                              minShareCount:
                                react && Boolean(opts.resumable) && Boolean(opts.bake && !bakeExcluded(opts)) ? 1 : 2,
                              priority: 20,
                            },
                          ],
                        },
                      },
                    }),
              },
            },
          }),
        ),
    )
  );
  const outputsOf = (result: any): any[] => (Array.isArray(result) ? result : [result]).flatMap((r: any) => r.output);
  const forced = process.env.BAKE_WEB_FETCH;
  // In bake dev, start pass 1 with the previous round's capabilities so rebuilds don't pay for a 2nd Rolldown pass.
  const prevCaps: NativeCapabilities | undefined = hmr?.prev?.capabilities;
  const startWebFetch = forced === '1' || (forced !== '0' && Boolean(prevCaps?.webFetch));
  const startCaps = {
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
  let outputs = outputsOf(await bundle(startWebFetch, startCaps));
  let webFetch = startWebFetch;
  // Element handles' APIs (element-api.js, ~8 KB of bytecode) likewise: only when the bundle names
  // one (a handle member such as focus / getBoundingClientRect, getComputedStyle,
  // document.activeElement). Decided on the bundle built without either.
  const initialChunks = outputs.filter((o: any) => o.type === 'chunk');
  const initialOutputs = outputs;
  const programs = initialChunks.map((o: any) => parseAst(o.code));
  // Discover both optional element APIs in one walk per chunk.
  const renderedViews = new Set(jsx?.views);
  for (const program of programs) {
    if (renderedViews.has('canvas') && renderedViews.has('video')) break;
    for (const view of markupIssues(program, target).views) renderedViews.add(view);
  }
  const canvas = startCaps.canvas || renderedViews.has('canvas');
  const media = startCaps.media || renderedViews.has('video');
  const elementApi = startCaps.elementApi || canvas || programs.some(usesElementApi);
  // document.documentElement / document.body (page-elements.js) only when the bundle names one.
  const pageElements = startCaps.pageElements || programs.some(usesPageElements);
  // The Popover API's handle members (showPopover, ...) only when the bundle names one.
  const popover = startCaps.popover || programs.some(usesPopover);
  // Include native View refs only when the bundle calls setTransform or setOpacity.
  const viewRef = startCaps.viewRef || programs.some(usesViewRef);
  // Decode a source map only when the renderer asks where a global came from.
  const positions: ReturnType<typeof sourcePosition>[] = [];
  const usage = globalUsage(programs, (ref, i) => {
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
  const webSocket = startCaps.webSocket || usage.bundles.has('webSocket');
  if (webSocket) webFetch = true; // WebSocket shares URL, DOMException and Blob with fetch.
  else if (forced !== '1' && forced !== '0') webFetch = startWebFetch || usage.bundles.has('webFetch');
  const webCrypto = startCaps.webCrypto || usage.bundles.has('webCrypto');
  const dialogs = startCaps.dialogs || usage.bundles.has('dialogs');
  const visualViewport = startCaps.visualViewport || usage.bundles.has('visualViewport');
  const visibility = startCaps.visibility || programs.some(usesVisibility);
  const customProperties = programs.some(usesCustomProperties);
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
    outputs = outputsOf(await bundle(webFetch, finalCaps));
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
  const finalChunks = outputs.filter((o: any) => o.type === 'chunk' && typeof o.code === 'string');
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
      errors.push(...checkWorkerChunkGlobals(w, parseAst, opts.root));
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
  return {
    outputs,
    workerChunks,
    intl: extensions
      ? intlPlan(
          outputs === initialOutputs
            ? programs
            : outputs.filter((o) => o.type === 'chunk' && /\bIntl\b/.test(o.code)).map((o) => parseAst(o.code)),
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
