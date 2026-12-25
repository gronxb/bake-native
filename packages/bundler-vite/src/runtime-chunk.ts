import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** What this file reads of a module the bundler has parsed. */
export interface ParsedModule {
  importedIds?: readonly string[];
  dynamicallyImportedIds?: readonly string[];
}

/** The nearest folder above `id` whose package.json has a name (one without only sets `type`). */
export function packageRootOf(id: string, readManifest: (dir: string) => string | null = manifestIn): string | null {
  if (id.startsWith('\0')) return null;
  for (let dir = dirname(id.split('?')[0]); ; dir = dirname(dir)) {
    const manifest = readManifest(dir);
    if (manifest !== null && JSON.parse(manifest).name) return dir;
    if (dirname(dir) === dir) return null;
  }
}

function manifestIn(dir: string): string | null {
  try {
    return readFileSync(`${dir}/package.json`, 'utf8');
  } catch {
    return null;
  }
}

/** Every module that `start` reaches by static imports, with `start`. */
export function staticClosure(start: string, module: (id: string) => ParsedModule | null | undefined): Set<string> {
  const reached = new Set([start]);
  for (const id of reached) for (const next of module(id)?.importedIds ?? []) reached.add(next);
  return reached;
}

/**
 * Puts the runtime into a file that runs before the app's code. The runtime is every package that the
 * renderer's entry reaches: the one rule for a checkout of this repository and for installed packages.
 *
 * Importing the renderer first is enough while everything the app loads at its start is in one file. A module
 * that an `import()` needs too gets a file of its own, and the bundler runs that before the entry's code. The
 * runtime then needs its own file as well, which `always` asks for in any case.
 */
export function runtimeChunk(renderer: string, entryFile: string, always: boolean) {
  const roots = new Map<string, string | null>();
  const packageRoot = (id: string) => {
    if (!roots.has(id)) roots.set(id, packageRootOf(id));
    return roots.get(id)!;
  };
  let start: string | undefined;
  let entry: string | undefined;
  const runtime = new Set<string | null>();
  let split = always;
  return {
    plugin: {
      name: 'bake-runtime-chunk',
      async buildStart(this: any) {
        start = (await this.resolve(renderer, entryFile))?.id;
        entry = (await this.resolve(entryFile))?.id;
        if (!start) throw new Error(`cannot find ${renderer}, which the app's entry imports`);
      },
      buildEnd(this: any, error?: Error) {
        if (error) return;
        const reached = (id: string) => staticClosure(id, (id) => this.getModuleInfo(id));
        for (const id of reached(start!)) runtime.add(packageRoot(id));
        runtime.delete(null);
        if (split) return;
        const atStart = reached(entry!);
        for (const id of this.getModuleIds()) {
          if (runtime.has(packageRoot(id))) continue;
          for (const later of this.getModuleInfo(id)?.dynamicallyImportedIds ?? [])
            split ||= [...reached(later)].some((id) => atStart.has(id));
        }
      },
    },
    group: { name: 'vendor', test: (id: string) => split && runtime.has(packageRoot(id)), priority: 20 },
  };
}
