import { createHash } from 'node:crypto';
import { isAbsolute, posix, relative } from 'node:path';
import { chunkManifest } from '@bake-native/compiler';

export { chunkManifest };

/** `import.meta.hot` in a bake dev native module: the hot object its factory is given. */
export const DEV_HOT = '__bakeHot';
/** A module as hmr-runtime.js runs it. */
export const CJS_FACTORY_HEAD = '(function (require, module, exports) {\n';
export const DEV_FACTORY_HEAD = `(function (require, module, exports, ${DEV_HOT}, $RefreshReg$, $RefreshSig$) {\n`;
export const DEV_FACTORY_TAIL = '\n})';

/**
 * When a resumable app evaluates its runtime chunk (`resumable` in bake.config.ts): `frame` right after
 * the baked frame (`true`), `interaction` on the first input (`'interaction'`).
 */
export type ResumableWake = 'frame' | 'interaction';

export const LAZY_CHUNK_RUNTIME =
  'globalThis.__bnChunk=(function(){var f={},c={};function r(id){if(c[id])return c[id].exports;if(!f[id]){var p="chunks/"+id+"-"+__bnChunk.m[id]+".hbc";if(!globalThis.__bn||typeof globalThis.__bn.evalChunk!=="function")throw new Error("lazy chunk loader unavailable: "+p);globalThis.__bn.evalChunk(p);if(!f[id])throw new Error("chunk did not register: "+id);}var mod=c[id]={exports:{}};f[id](r,mod,mod.exports);return mod.exports;}return{d:function(id,fn){f[id]=fn;},r:r,f:f,c:c};})();';

function resumableBootShell(mainLogicalId: string, wakeAfterFrame: boolean): string {
  // The runtime chains the previous host listener. Restore it before loading the runtime to avoid recursion.
  // Right after the baked frame: the next timer turn, cancelled by an earlier input. Not 0 ms: hosts
  // drain zero-delay timers with the boot script's own work (scheduler flushes) before the first commit.
  const idleDecl = wakeAfterFrame ? ',it=0' : '';
  const idleClear = wakeAfterFrame ? 'if(it){if(typeof clearTimeout==="function")clearTimeout(it);it=0;}' : '';
  const idleSchedule = wakeAfterFrame ? 'it=typeof setTimeout==="function"?setTimeout(wake,1):0;' : '';
  return (
    `(function(){var ph=globalThis.__bnHostEvent,w=false${idleDecl};function wake(){if(w)return;w=true;${idleClear}globalThis.__bnHostEvent=ph;__bnChunk.r(${JSON.stringify(mainLogicalId)});}globalThis.__bnWake=wake;` +
    `if(globalThis.__bakeBaking||!globalThis.__bn||typeof globalThis.__bn.hasBakedTree!=="function"||!globalThis.__bn.hasBakedTree()){wake();return;}` +
    `var sd=function(k,t,p,e){if(t==="resize")return 0;wake();return typeof globalThis.__bnDispatch==="function"&&globalThis.__bnDispatch!==sd?globalThis.__bnDispatch(k,t,p,e):0;};` +
    `var sh=function(n,p){if(n==="__bakeVisibility")return;wake();if(typeof globalThis.__bnHostEvent==="function")return globalThis.__bnHostEvent(n,p);};` +
    `globalThis.__bnDispatch=sd;globalThis.__bnHostEvent=sh;${idleSchedule}})();\n//# sourceURL=app.js\n`
  );
}

function stableLogicalChunkId(chunk: any, root: string, nameCounts: Map<string, number>): string {
  const base = String(chunk.name || 'chunk').replace(/[^a-zA-Z0-9_-]/g, '_') || 'chunk';
  if ((nameCounts.get(base) ?? 0) <= 1) return base;
  const relMods = (Array.isArray(chunk.moduleIds) ? chunk.moduleIds : [])
    .map((m: string) => {
      const clean = m.split('?')[0];
      return isAbsolute(clean) ? relative(root, clean).replaceAll('\\', '/') : clean;
    })
    .sort();
  const suffix = sha256(relMods.join('\n')).slice(0, 6);
  return `${base}-${suffix}`;
}

/**
 * Zero-service-code-change Rolldown plugin for native builds: inside files that call
 * BakeNative's `createRouter(...)` with `route(path, { component: Screen })`, converts
 * single-purpose static relative screen imports into on-demand dynamic `import()` route loaders
 * (`__bnLoad: () => import(...), __bnExport: '...'`), which `splitNativeChunks` lowers to
 * synchronous `__bn.evalChunk` calls. Unvisited screens are never read, mmap'd, or evaluated.
 */
export function lazyRouteScreensPlugin(parseAst: (code: string) => any) {
  const ASSET_EXT = /\.(?:css|scss|less|json|svg|png|jpe?g|webp|gif|avif|ttf|otf|woff2?|mp4|mov|webm)$/i;
  return {
    name: 'bake-lazy-route-screens',
    transform(code: string, id: string) {
      if (id.startsWith('\0') || id.includes('/node_modules/') || id.includes('\\node_modules\\')) return null;
      const usesRouter =
        code.includes('createRouter') && /['"]@bake-native\/(?:router-core|[\w-]+-router)['"]/.test(code);
      if (!usesRouter || !code.includes('route')) return null;
      let ast: any;
      try {
        ast = parseAst(code);
      } catch {
        return null;
      }

      // 1. Collect relative static imports (default & named specifiers).
      type ImpBinding = {
        local: string;
        imported: string;
        source: string;
        decl: any;
        spec: any;
      };
      const imports = new Map<string, ImpBinding>();
      const declsWithCandidates = new Set<any>();
      for (const stmt of ast.body ?? []) {
        if (stmt.type !== 'ImportDeclaration') continue;
        const src = stmt.source?.value;
        if (typeof src !== 'string' || (!src.startsWith('./') && !src.startsWith('../')) || ASSET_EXT.test(src)) {
          continue;
        }
        for (const spec of stmt.specifiers ?? []) {
          if (spec.type === 'ImportDefaultSpecifier' && spec.local?.name) {
            imports.set(spec.local.name, {
              local: spec.local.name,
              imported: 'default',
              source: src,
              decl: stmt,
              spec,
            });
            declsWithCandidates.add(stmt);
          } else if (spec.type === 'ImportSpecifier' && spec.local?.name && spec.imported) {
            const importedName =
              spec.imported.type === 'Identifier' ? spec.imported.name : String(spec.imported.value ?? '');
            if (importedName) {
              imports.set(spec.local.name, {
                local: spec.local.name,
                imported: importedName,
                source: src,
                decl: stmt,
                spec,
              });
              declsWithCandidates.add(stmt);
            }
          }
        }
      }
      if (imports.size === 0) return null;

      // 2. Walk AST to find all `route(path, { component: Ident })` properties and all other Identifier references.
      const routePropValues = new Set<any>();
      const routePropsByLocal = new Map<string, any[]>();
      const otherRefs = new Set<string>();

      const isRouteCall = (n: any) =>
        n?.type === 'CallExpression' &&
        ((n.callee?.type === 'Identifier' && n.callee.name === 'route') ||
          (n.callee?.type === 'MemberExpression' &&
            !n.callee.computed &&
            n.callee.property?.type === 'Identifier' &&
            n.callee.property.name === 'route'));

      (function findRouteCalls(node: any) {
        if (!node || typeof node !== 'object') return;
        if (isRouteCall(node) && node.arguments?.length >= 2 && node.arguments[1]?.type === 'ObjectExpression') {
          for (const prop of node.arguments[1].properties ?? []) {
            if (
              prop.type === 'Property' &&
              !prop.computed &&
              ((prop.key?.type === 'Identifier' && prop.key.name === 'component') ||
                (prop.key?.type === 'Literal' && prop.key.value === 'component')) &&
              prop.value?.type === 'Identifier' &&
              imports.has(prop.value.name)
            ) {
              routePropValues.add(prop.value);
              const list = routePropsByLocal.get(prop.value.name) ?? [];
              list.push(prop);
              routePropsByLocal.set(prop.value.name, list);
            }
          }
        }
        for (const [k, v] of Object.entries(node)) {
          if (k === 'start' || k === 'end' || k === 'type' || k === 'loc') continue;
          if (Array.isArray(v)) for (const item of v) findRouteCalls(item);
          else findRouteCalls(v);
        }
      })(ast);

      if (routePropsByLocal.size === 0) return null;

      (function scanRefs(node: any, parent?: any, parentKey?: string) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'ImportDeclaration') return;
        if (node.type === 'Identifier') {
          if (parent?.type === 'MemberExpression' && parentKey === 'property' && !parent.computed) return;
          if (parent?.type === 'Property' && parentKey === 'key' && !parent.computed) return;
          if (parent?.type === 'VariableDeclarator' && parentKey === 'id') return;
          if (parent?.type === 'FunctionDeclaration' && parentKey === 'id') return;
          if (parent?.type === 'FunctionExpression' && parentKey === 'id') return;
          if (parent?.type === 'ClassDeclaration' && parentKey === 'id') return;
          if (parent?.type === 'ExportSpecifier') {
            if (imports.has(node.name)) otherRefs.add(node.name);
            return;
          }
          if (imports.has(node.name) && !routePropValues.has(node)) {
            otherRefs.add(node.name);
          }
          return;
        }
        for (const [k, v] of Object.entries(node)) {
          if (k === 'start' || k === 'end' || k === 'type' || k === 'loc') continue;
          if (Array.isArray(v)) for (const item of v) scanRefs(item, node, k);
          else scanRefs(v, node, k);
        }
      })(ast);

      const eligibleLocals = new Set<string>();
      for (const local of routePropsByLocal.keys()) {
        if (!otherRefs.has(local)) eligibleLocals.add(local);
      }
      if (eligibleLocals.size === 0) return null;

      // 3. Build non-overlapping edits for route props and import declarations.
      const edits: { start: number; end: number; text: string }[] = [];
      for (const local of eligibleLocals) {
        const imp = imports.get(local)!;
        for (const prop of routePropsByLocal.get(local)!) {
          edits.push({
            start: prop.start,
            end: prop.end,
            text: `__bnLoad: () => import(${JSON.stringify(imp.source)}), __bnExport: ${JSON.stringify(imp.imported)}`,
          });
        }
      }
      for (const decl of declsWithCandidates) {
        const specs = decl.specifiers ?? [];
        const kept = specs.filter((s: any) => !s.local?.name || !eligibleLocals.has(s.local.name));
        if (kept.length === specs.length) continue;
        if (kept.length === 0) {
          edits.push({ start: decl.start, end: decl.end, text: '' });
        } else {
          const defSpec = kept.find((s: any) => s.type === 'ImportDefaultSpecifier');
          const nsSpec = kept.find((s: any) => s.type === 'ImportNamespaceSpecifier');
          const namedSpecs = kept.filter((s: any) => s.type === 'ImportSpecifier');
          const parts: string[] = [];
          if (defSpec) parts.push(defSpec.local.name);
          if (nsSpec) parts.push(`* as ${nsSpec.local.name}`);
          if (namedSpecs.length) {
            parts.push(
              `{ ${namedSpecs
                .map((s: any) => {
                  const impName = s.imported.type === 'Identifier' ? s.imported.name : JSON.stringify(s.imported.value);
                  return impName === s.local.name ? impName : `${impName} as ${s.local.name}`;
                })
                .join(', ')} }`,
            );
          }
          edits.push({
            start: decl.start,
            end: decl.end,
            text: `import ${parts.join(', ')} from ${JSON.stringify(decl.source.value)};`,
          });
        }
      }

      edits.sort((a, b) => a.start - b.start);
      let out = '';
      let cursor = 0;
      for (const e of edits) {
        if (e.start < cursor) continue;
        out += code.slice(cursor, e.start) + e.text;
        cursor = e.end;
      }
      out += code.slice(cursor);
      return { code: out, map: null };
    },
  };
}

// Each form names its own closing brackets: an optional one here takes the bracket of `.then(` or
// the brace of the route's options.
const CHUNK_REQUIRE = String.raw`require\(["'][^"']+["']\)`;
const LOADED_CHUNK = String.raw`((?:/\*[^*]*\*/\s*)?(?:__toESM\(${CHUNK_REQUIRE}\)|${CHUNK_REQUIRE}))`;
const ROUTE_LOADER = new RegExp(
  String.raw`(\b(?:__bnLoad|lazy)\s*:\s*\(\)\s*=>\s*)Promise\.resolve\(\)\.then\(\s*` +
    String.raw`(?:\(\)\s*=>\s*${LOADED_CHUNK}|function\s*\(\)\s*\{\s*return\s+${LOADED_CHUNK}\s*;?\s*\})\s*\)`,
  'g',
);

/**
 * Lowers route lazy loaders (`__bnLoad` / `lazy`) to direct synchronous `require(...)` on native,
 * because `__bn.evalChunk` evaluates local `.hbc` chunks synchronously with zero Suspense flash.
 * Keeps the newline count, so later lines keep their place in the source map.
 */
function lowerRouteLoaders(code: string): string {
  return code.replace(ROUTE_LOADER, (match: string, key: string, arrow?: string, body?: string) => {
    const newlines = match.split('\n').length - 1;
    return key + (arrow ?? body) + '\n'.repeat(newlines);
  });
}

/**
 * Splits Rolldown's native CommonJS output into a deterministic, zero-cascade boot shell (`app.js`)
 * plus content-hashed on-demand lazy chunks (`chunks/<logical>-<hash8>.hbc`).
 * - Every cross-chunk `require(...)` uses a stable logical ID (no hashes inside chunk bodies),
 *   and `app.js` holds the tiny logical ID -> hash table (`__bnChunk.m`).
 * - Changing one lazy chunk changes ONLY that chunk and `app.hbc` (which updates `hbcIdentity`
 *   so `frame.baked` pairing stays airtight), leaving `app-main` and all sibling chunks 100%
 *   byte-identical for minimal Delta OTA updates.
 */
export interface NativeExtraChunk {
  logicalId: string;
  jsRel: string;
  hbcRel: string;
  code: string;
  sourceUrl?: string;
  sourceMap?: any;
  chunkFileName?: string;
  firstLineColShift?: number;
  isWorker?: boolean;
}

export function splitNativeChunks(
  chunks: any[],
  opts: { resumable?: boolean; wake?: ResumableWake; root?: string } = {},
) {
  const entry = chunks.find((c) => c.isEntry) ?? chunks[0];
  if (!entry) throw new Error('native build produced no entry chunk');
  const resumable = Boolean(opts.resumable);
  if (!resumable && chunks.length === 1) {
    const prefix = 'var __bnM={exports:{}}; (function(require,module,exports){';
    const js = prefix + entry.code + '\n})(void 0,__bnM,__bnM.exports);\n//# sourceURL=app.js\n';
    return {
      js,
      entrySourceMap: entry.map ?? null,
      entryChunkFileName: entry.fileName as string | undefined,
      entryPrefixCols: prefix.length,
      chunkMap: undefined as Record<string, string> | undefined,
      rewrittenEntryCode: undefined as string | undefined,
      extraChunks: [] as NativeExtraChunk[],
      lazyChunkCode: undefined as Map<string, string> | undefined,
    };
  }
  const root = opts.root ?? process.cwd();
  const nonEntry = chunks.filter((c) => c !== entry);
  const nameCounts = new Map<string, number>();
  for (const chunk of nonEntry) {
    const base = String(chunk.name || 'chunk').replace(/[^a-zA-Z0-9_-]/g, '_') || 'chunk';
    nameCounts.set(base, (nameCounts.get(base) ?? 0) + 1);
  }
  const fileToLogical = new Map<string, string>();
  const entryFile = entry.fileName.replaceAll('\\', '/');
  const entryLogicalId = resumable ? 'app-main' : 'app.js';
  fileToLogical.set(entryFile, entryLogicalId);
  const usedLogical = new Set<string>([entryLogicalId]);
  const nonEntryInfo = nonEntry.map((chunk) => {
    const rel = chunk.fileName.replaceAll('\\', '/');
    let logical = stableLogicalChunkId(chunk, root, nameCounts);
    if (usedLogical.has(logical)) {
      let n = 2;
      while (usedLogical.has(`${logical}-${n}`)) n++;
      logical = `${logical}-${n}`;
    }
    usedLogical.add(logical);
    fileToLogical.set(rel, logical);
    return { chunk, rel, logical };
  });
  const rewriteRequires = (chunk: any) => {
    const rel = chunk.fileName.replaceAll('\\', '/');
    const dir = posix.dirname(rel);
    const withLogicalIds = chunk.code.replace(
      /\brequire\((["'])(\.{1,2}\/[^"'\n]+)\1\)/g,
      (all: string, _q: string, spec: string) => {
        const resolved = posix.normalize(dir === '.' ? spec : posix.join(dir, spec));
        const id = fileToLogical.get(resolved);
        return id === undefined ? all : `require(${JSON.stringify(id)})`;
      },
    );
    return lowerRouteLoaders(withLogicalIds);
  };
  const extraChunks: NativeExtraChunk[] = [];
  const lazyChunkCode = new Map<string, string>();
  const chunkMap: Record<string, string> = {};
  const rewrittenEntryCode = rewriteRequires(entry);

  for (const { chunk, logical } of nonEntryInfo) {
    const prefix = `__bnChunk.d(${JSON.stringify(logical)},function(require,module,exports){`;
    const sourceUrl = `chunks/${logical}.js`;
    const code = prefix + rewriteRequires(chunk) + `\n});\n//# sourceURL=${sourceUrl}\n`;
    const contentHash = sha256(code).slice(0, 8);
    const jsRel = `chunks/${logical}-${contentHash}.js`;
    const hbcRel = `chunks/${logical}-${contentHash}.hbc`;
    chunkMap[logical] = hbcRel;
    extraChunks.push({
      logicalId: logical,
      jsRel,
      hbcRel,
      code,
      sourceUrl,
      sourceMap: chunk.map ?? null,
      chunkFileName: chunk.fileName,
      firstLineColShift: prefix.length,
    });
    lazyChunkCode.set(hbcRel, code);
  }

  let js: string;
  let entrySourceMap: any = null;
  let entryChunkFileName: string | undefined;
  let entryPrefixCols = 0;
  if (resumable) {
    const mainPrefix = `__bnChunk.d("app-main",function(require,module,exports){`;
    const mainSourceUrl = 'chunks/app-main.js';
    const mainCode = mainPrefix + rewrittenEntryCode + `\n});\n//# sourceURL=${mainSourceUrl}\n`;
    const mainHash = sha256(mainCode).slice(0, 8);
    const mainJsRel = `chunks/app-main-${mainHash}.js`;
    const mainHbcRel = `chunks/app-main-${mainHash}.hbc`;
    chunkMap['app-main'] = mainHbcRel;
    extraChunks.push({
      logicalId: 'app-main',
      jsRel: mainJsRel,
      hbcRel: mainHbcRel,
      code: mainCode,
      sourceUrl: mainSourceUrl,
      sourceMap: entry.map ?? null,
      chunkFileName: entry.fileName,
      firstLineColShift: mainPrefix.length,
    });
    lazyChunkCode.set(mainHbcRel, mainCode);
    js =
      LAZY_CHUNK_RUNTIME + chunkManifest(chunkMap) + resumableBootShell('app-main', (opts.wake ?? 'frame') === 'frame');
  } else {
    const entryPrefix =
      LAZY_CHUNK_RUNTIME + chunkManifest(chunkMap) + '__bnChunk.d("app.js",function(require,module,exports){';
    entrySourceMap = entry.map ?? null;
    entryChunkFileName = entry.fileName;
    entryPrefixCols = entryPrefix.length;
    js = entryPrefix + rewrittenEntryCode + '\n});__bnChunk.r("app.js");\n//# sourceURL=app.js\n';
  }
  extraChunks.sort((a, b) => (a.hbcRel < b.hbcRel ? -1 : a.hbcRel > b.hbcRel ? 1 : 0));
  return {
    js,
    entrySourceMap,
    entryChunkFileName,
    entryPrefixCols,
    chunkMap,
    rewrittenEntryCode,
    extraChunks,
    lazyChunkCode,
  };
}

export function sha256(data: string | NodeJS.ArrayBufferView): string {
  return createHash('sha256').update(data).digest('hex');
}
