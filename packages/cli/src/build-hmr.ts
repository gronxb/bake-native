import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { stackFrames } from './first-screen-report.ts';
import { lineStartsOf } from '@bake-native/compiler';
import { coreSource as here } from './toolchain.js';
import { DEV_FACTORY_HEAD, DEV_FACTORY_TAIL, type NativeExtraChunk, sha256 } from './native-chunks.ts';
import { type SourcePos, sourcePosition, realpathOr } from './build-checks.ts';
import { DEV_ENTRY, DEV_REFRESH, type NativeCapabilities } from './build-bundle.ts';
import type { DevModulePlacement, HermesSourceMap } from './dev-symbolicate.ts';
import type { NativeHmrGraph } from './native-hmr-incremental.ts';

// ---------------------------------------------------------------- bake dev: native modules

/** Modules only a bake dev bundle has (React's development build, the refresh runtime). */
export const DEV_ONLY_MODULE =
  /(?:^~?|\/)node_modules\/(react|react-dom|react-reconciler|scheduler)\/|(?:^~?|\/)refresh-(runtime|native)\.js$/;
const hmrRuntimeSource = join(here, 'hmr-runtime.js');
const devOverlaySource = join(here, 'dev-overlay.js');
const devBridgeSource = join(here, 'dev-bridge.js');

/** What a running `bake dev` app has: its modules by content, its stylesheet, and all a patch cannot change. */
export interface NativeDevState {
  target: string;
  /** module id -> the hash of its definition */
  modules: Map<string, string>;
  /** app.css as the host has it */
  css: string;
  /** The hash of what only a full bundle can change: the modules outside the app's sources (the
   *  entry, node_modules, the runtime), its assets and fonts, and what it requires of the host. */
  base: string;
  /** The directory of the last full bundle. */
  dir: string;
  /** Runtime capabilities detected in the full build (avoids 2-pass rebuilds in `bake dev`). */
  capabilities?: NativeCapabilities;
  /** Module-graph snapshot for single-module incremental HMR patches. */
  incremental?: NativeHmrGraph;
}

/** One round of `bake dev` for a native target (buildNativeDev). */
export type NativeDevResult =
  | ({
      kind: 'full';
      dir: string;
      state: NativeDevState;
      devModules?: DevModulePlacement[];
      hbcMap?: HermesSourceMap | null;
    } & Record<string, any>)
  | { kind: 'css'; css: string; state: NativeDevState; warnings?: string[] }
  | {
      kind: 'patch';
      hbc: Buffer;
      /** The ids of the modules the patch defines again. */
      modules: string[];
      /** Placed module chunks for source-map symbolication of patch stack frames. */
      patchModules?: { id: string; chunk: any; code: string }[];
      /** Optional hermesc bytecode source map for patch.hbc. */
      hbcMap?: HermesSourceMap | null;
      /** app.css, when it changed too. */
      css?: string;
      state: NativeDevState;
      hermescMs: number;
      warnings?: string[];
    };

/** The mark of a module id that is not one of the app's own sources (hmr-runtime.js reads it too). */
const DEV_OUTSIDE = '~';
/** A module of the app's own sources: what a patch may define again. */
export const devAppModule = (id: string) => !id.startsWith(DEV_OUTSIDE);

/**
 * The CommonJS chunks of a bake dev bundle (one per module) as hmr-runtime.js factories. The id of
 * one of the app's own modules is its path in the project (`src/App.tsx`); any other module (the
 * generated entry, node_modules, a file outside the project, the bundler's helpers) has `~` and
 * its path or chunk name. `require('./x.js')` of a chunk names the id of that chunk's module. `js` is the whole bundle: the runtime, every
 * definition, React's refresh runtime started before any React module runs, then the entry.
 */
export function devModules(chunks: any[], root: string, options?: { devPreamble?: string }) {
  const realRoot = realpathOr(root);
  const idOf = new Map<string, string>();
  const taken = new Set<string>();
  for (const chunk of chunks) {
    const file = chunk.facadeModuleId?.split('?')[0];
    const rel =
      file && !file.startsWith('\0') && isAbsolute(file)
        ? relative(realRoot, realpathOr(file)).replaceAll('\\', '/')
        : null;
    const inside = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null;
    let id =
      inside && !/(^|\/)node_modules\//.test(inside) && !inside.startsWith('.bake/')
        ? inside
        : DEV_OUTSIDE + (inside ?? chunk.fileName);
    while (taken.has(id)) id += '_';
    taken.add(id);
    idOf.set(chunk.fileName, id);
  }
  const named = (name: string) => chunks.find((c) => c.isEntry && c.name === name);
  const entry = named(DEV_ENTRY);
  if (!entry) throw new Error('bake dev: the bundler produced no entry module');
  const refresh = named(DEV_REFRESH);
  const modules = chunks.map((chunk) => {
    const id = idOf.get(chunk.fileName)!;
    const dir = dirname(chunk.fileName);
    const body = chunk.code.replace(
      /\brequire\((["'])(\.{1,2}\/[^"'\n]+)\1\)/g,
      (all: string, _q: string, spec: string) => {
        const to = idOf.get(join(dir, spec).replaceAll('\\', '/'));
        return to === undefined ? all : `require(${JSON.stringify(to)})`;
      },
    );
    const external = /\brequire\((["'])([^"'\n]+)\1\)/g;
    for (let m = external.exec(body); m; m = external.exec(body))
      if (!taken.has(m[2]))
        throw new Error(
          `bake dev: ${id} requires ${JSON.stringify(m[2])}, which is not a module of the bundle (a native bundle has no external modules)`,
        );
    const code = `__bakeHmr.define(${JSON.stringify(id)}, ${DEV_FACTORY_HEAD.slice(1)}${body}${DEV_FACTORY_TAIL.slice(0, -1)});\n`;
    return { id, chunk, code, hash: sha256(code) };
  });
  // The line of the bundle each module's code starts at, for positions in the whole script.
  const runtime =
    readFileSync(hmrRuntimeSource, 'utf8') +
    '\n' +
    readFileSync(devOverlaySource, 'utf8') +
    '\n' +
    readFileSync(devBridgeSource, 'utf8');
  let line = runtime.split('\n').length;
  const placed = modules.map((m) => {
    const at = { ...m, line: line + 1 };
    line += m.code.split('\n').length - 1;
    return at;
  });
  const entryId = idOf.get(entry.fileName)!;
  const pluginPreamble = options?.devPreamble?.trim() ? `${options.devPreamble}\n` : '';
  const js =
    runtime +
    '\n' +
    modules.map((m) => m.code).join('') +
    'if (globalThis.__bakeDevBridge) globalThis.__bakeDevBridge.hookFetch();\n' +
    pluginPreamble +
    (refresh ? `__bakeHmr.refresh(__bakeHmr.require(${JSON.stringify(idOf.get(refresh.fileName))}));\n` : '') +
    `__bakeHmr.require(${JSON.stringify(entryId)});\n` +
    'if (globalThis.__bakeDevBridge) globalThis.__bakeDevBridge.hookFetch();\n' +
    '//# sourceURL=app.js\n';
  return { js, modules: placed, idOf, entry: entryId };
}

/** Whether the value read at `stack` (a bake trap's) was read by a module only a bake dev bundle has. */
export function devOnlyRead(stack: string, lookups: { module?: (line: number) => string | undefined }): boolean {
  const frame = stackFrames(stack)[0];
  const file = frame && lookups.module?.(frame.line);
  return Boolean(file && DEV_ONLY_MODULE.test(file));
}

/** The patch script of a round: the changed definitions, then the update (hmr-runtime.js `apply`). */
export function devPatch(modules: { id: string; code: string }[], removed: string[], entry: string): string {
  return (
    modules.map((m) => m.code).join('') +
    `__bakeHmr.apply(${JSON.stringify(modules.map((m) => m.id))}, ${JSON.stringify([entry])}, ${JSON.stringify(removed)});\n//# sourceURL=patch.js\n`
  );
}

/** The app.js position → source position and source line lookups first-screen-report.ts needs,
 *  from the native chunk's source map (`dev`: a bake dev bundle's modules, devModules). */
export function sourceLookups(
  chunks: any[],
  root: string,
  dev?: ReturnType<typeof devModules> | null,
  rootFile?: string,
  split?: { extraChunks: NativeExtraChunk[] } | null,
) {
  const texts = new Map<string, string[]>();
  const lineOf = (file: string, line: number) => {
    if (!texts.has(file)) {
      let t = '';
      try {
        t = readFileSync(resolve(root, file), 'utf8');
      } catch {}
      texts.set(file, t.split('\n'));
    }
    return texts.get(file)![line - 1] ?? '';
  };
  if (dev) {
    // Each module has its own source map: a line of the script is in the module that starts last before it.
    const head = DEV_FACTORY_HEAD.split('\n').length - 1; // lines of a definition before the module's code
    const positions = new Map<any, { where: (offset: number) => SourcePos; starts: number[] }>();
    const position = (m: (typeof dev.modules)[number]) => {
      if (!positions.has(m.chunk))
        positions.set(m.chunk, {
          where: sourcePosition(m.chunk, root, dirname(resolve(root, 'dist', m.chunk.fileName))),
          starts: lineStartsOf(m.chunk.code),
        });
      return positions.get(m.chunk)!;
    };
    const own = dev.modules.find((m) => m.id === rootFile) ?? null;
    const at = (line: number) => {
      let found = null;
      for (const m of dev.modules) if (m.line + head <= line) found = m;
      return found;
    };
    return {
      chunk: own?.chunk,
      at: (offset: number) => (own ? position(own).where(offset) : null),
      /** The file of the module that has `line` of the script. */
      module: (line: number) =>
        at(line)?.chunk.facadeModuleId?.split('?')[0].replaceAll('\\', '/') as string | undefined,
      where: (line: number, column: number) => {
        const found = at(line);
        if (!found) return null;
        const { where, starts } = position(found);
        const local = line - (found.line + head);
        return local < starts.length ? where(starts[local] + Math.max(0, column - 1)) : null;
      },
      lineOf,
    };
  }
  const chunk = chunks.find((c) => c.fileName === 'app.js') ?? chunks[0];
  const extra = split?.extraChunks.filter((c) => c.sourceUrl && c.chunkFileName) ?? [];
  // The bundler's file of each file of the bundle. The entry's is app.js, but a resumable app's app.js
  // only starts it: the entry's code is then in a file of its own.
  const fileOf = new Map<string, any>([
    ['app.js', extra.some((c) => c.chunkFileName === chunk?.fileName) ? undefined : chunk],
    ...extra.map((e): [string, any] => [e.sourceUrl!, chunks.find((c) => c.fileName === e.chunkFileName)]),
  ]);
  const positions = new Map<any, { where: (offset: number) => SourcePos; starts: number[] }>();
  const position = (c: any) => {
    if (!positions.has(c))
      positions.set(c, {
        where: sourcePosition(c, root, dirname(resolve(root, 'dist', c.fileName))),
        starts: lineStartsOf(c.code),
      });
    return positions.get(c)!;
  };
  return {
    chunk,
    at: (offset: number) => (chunk ? position(chunk).where(offset) : null),
    /** Without `file`: a position in the entry's code. */
    where: (line: number, column: number, file?: string) => {
      const c = file === undefined ? chunk : fileOf.get(file);
      if (!c) return null;
      const { where, starts } = position(c);
      return line >= 1 && line <= starts.length ? where(starts[line - 1] + Math.max(0, column - 1)) : null;
    },
    lineOf,
  };
}
