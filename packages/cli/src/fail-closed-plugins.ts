// Post-tree-shaking bundler plugins for fail-closed checks:
// - `nodeBuiltinImports`: virtual stubs for Node.js built-ins so dead web branches tree-shake out
// - `moduleGraphPlugin`: lazy, memoized reverse importer graph for `node_modules/` attribution
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { browserFileOf, type PlainFileNotice } from '@bake-native/bundler-vite';
import { importLine, isNodeBuiltin, nodeBuiltinIssue } from '@bake-native/compiler';
import { realpathOr, type BuildFinding } from './build-checks.ts';

/** What a build says of a package that has a file for browsers where a native target takes the plain one. */
export function plainFileWarning({ name, version, file, browser }: PlainFileNotice): string {
  return `${name}@${version}: native targets take ${file}, not its file for browsers (${browser}). To choose another file, set vite.resolve.alias in bake.config.ts.`;
}

/** Extract non-type names from `import { a, b as c } from '<specifier>'` and `export { a } from '<specifier>'`. */
export function collectImportedNames(text: string, specifier: string): string[] {
  const names: string[] = [];
  const esc = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `\\b(?:import(?!\\s*type\\b)([^'";]*?)|export\\s*(\\{[^}]*\\}))\\s*from\\s*['"]${esc}['"]`,
    'g',
  );
  for (const m of text.matchAll(re)) {
    const braces = /\{([^}]*)\}/.exec(m[1] ?? m[2]!);
    if (!braces) continue;
    for (const part of braces[1].split(',')) {
      const cleaned = part.trim();
      if (!cleaned || /^type\s+/.test(cleaned)) continue;
      const imported = /^([A-Za-z_$][\w$]*)/.exec(cleaned)?.[1];
      if (imported && imported !== 'default') names.push(imported);
    }
  }
  return names;
}

/**
 * Fail-closed guard for Node.js built-in imports (`node:fs`, `fs`, `path`, `child_process`, ...)
 * in native bundles. Runs post-resolution so user aliases/polyfills take precedence, provides a
 * side-effect-free per-(importer, specifier) stub so dead `BAKE_TARGET === 'web'` branches
 * tree-shake away cleanly, and emits `node-builtin-import` findings only for stubs that survive.
 */
export function nodeBuiltinImports(root: string) {
  const realRoot = realpathOr(root);
  const findings = new Map<string, BuildFinding[]>();
  const stubExports = new Map<string, Set<string>>();
  const virtualIdByKey = new Map<string, string>();
  let seq = 0;

  const plugin = {
    name: 'bake-node-builtins',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      async handler(this: any, source: string, importer?: string, options?: any) {
        if (!isNodeBuiltin(source)) return null;
        if (!importer || importer.startsWith('\0')) return null;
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
          const browser = cleanImporter ? browserFileOf(cleanImporter, root) : undefined;
          list.push({ file, line, column: 1, ...nodeBuiltinIssue(source, browser) });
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
