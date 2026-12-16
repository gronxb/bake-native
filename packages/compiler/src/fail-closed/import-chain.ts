// Pure import-chain attribution for post-bundle fail-closed findings inside `node_modules/`.
// Given Rolldown/Vite's module importer graph (normalized forward-slash paths), finds the
// shortest chain from an app source file to the failing dependency so developers see which
// app import pulled an incompatible package into the native bundle.

const NODE_MODULES_SEG = '/node_modules/';

/** True when `file` is inside `node_modules/`. */
export function isVendorPath(file: string): boolean {
  const norm = file.replaceAll('\\', '/');
  return norm.startsWith('node_modules/') || norm.includes(NODE_MODULES_SEG);
}

/** Extract the npm package name (`pkg` or `@scope/pkg`) from a path inside `node_modules/`. */
export function packageNameFromPath(file: string): string | null {
  const norm = file.replaceAll('\\', '/');
  const idx = norm.lastIndexOf(NODE_MODULES_SEG);
  const rest = idx >= 0 ? norm.slice(idx + NODE_MODULES_SEG.length) : norm.startsWith('node_modules/') ? norm.slice('node_modules/'.length) : null;
  if (!rest) return null;
  const parts = rest.split('/');
  if (!parts[0]) return null;
  return parts[0].startsWith('@') && parts[1] ? `${parts[0]}/${parts[1]}` : parts[0];
}

/**
 * Shortest path from an app source module to `targetFile` using reverse `importers` edges.
 * Returns `[appFile, ...intermediateFiles, targetFile]` (relative or normalized paths),
 * or `null` when no app importer can be reached within `maxDepth`.
 */
const DEFAULT_IS_APP_FILE = (f: string): boolean => !isVendorPath(f) && !f.startsWith('.bake/') && !f.startsWith('..');

export function findImportChain(
  targetFile: string,
  importersOf: ReadonlyMap<string, readonly string[]>,
  isAppFile: (file: string) => boolean = DEFAULT_IS_APP_FILE,
  maxDepth = 10,
): string[] | null {
  const start = targetFile.replaceAll('\\', '/');
  if (isAppFile(start)) return null;

  // BFS backwards from `start` through importers until we hit an app file.
  const queue: { node: string; path: string[] }[] = [{ node: start, path: [start] }];
  const visited = new Set<string>([start]);

  while (queue.length > 0) {
    const { node, path } = queue.shift()!;
    if (path.length > maxDepth) continue;
    const importers = importersOf.get(node);
    if (!importers?.length) continue;

    for (const rawImp of importers) {
      const imp = rawImp.replaceAll('\\', '/');
      if (visited.has(imp)) continue;
      visited.add(imp);
      const nextPath = [imp, ...path];
      if (isAppFile(imp)) return nextPath;
      queue.push({ node: imp, path: nextPath });
    }
  }
  return null;
}

/**
 * Format an import chain cleanly for diagnostics, collapsing `node_modules/<pkg>/...` hops
 * into concise package names while keeping the originating app file path verbatim.
 * Example: `src/App.tsx -> some-sdk -> bad-dep`
 */
export function formatImportChain(chain: readonly string[]): string {
  const hops: string[] = [];
  for (const entry of chain) {
    const label = packageNameFromPath(entry) ?? entry;
    if (hops[hops.length - 1] !== label) hops.push(label);
  }
  return hops.join(' -> ');
}

/**
 * Annotate post-bundle findings that originate in `node_modules/` with their shortest
 * app-to-dependency import chain (`importedVia` array + concise suffix on `message`).
 */
export function annotateVendorFindings<T extends { file: string; message: string; importedVia?: string[] }>(
  findings: T[],
  importersOf: ReadonlyMap<string, readonly string[]> | undefined,
  isAppFile: (file: string) => boolean = DEFAULT_IS_APP_FILE,
): T[] {
  if (!importersOf?.size) return findings;
  return findings.map((f) => {
    if (!f.file || isAppFile(f.file.replaceAll('\\', '/'))) return f;
    const chain = findImportChain(f.file, importersOf, isAppFile);
    if (!chain || chain.length < 2) return f;
    const label = formatImportChain(chain);
    const hops = label.split(' -> ');
    if (f.message.includes('imported via ')) return { ...f, importedVia: hops };
    return {
      ...f,
      importedVia: hops,
      message: `${f.message} [imported via ${label}]`,
    };
  });
}
