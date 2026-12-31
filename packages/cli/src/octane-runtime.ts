// Octane's hooks in plain modules of a native bundle.
import { readFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The module a native bundle runs Octane from: its universal runtime and Bake's style registry. */
export const RENDERER_REQUEST = 'bake:renderer';

/**
 * The file for browsers of one of Octane's own `#octane/` imports. The other file is for a server, which
 * a native app is not. Undefined when Octane has the same file for both.
 */
export function octaneClientFile(name: string, importer: string): string | undefined {
  // For a long path on Windows, Node puts `\\?\` before it. The bundler would take that for another file.
  const path = findPackageJSON(pathToFileURL(importer.split('?')[0]))!.replace('\\\\?\\', '');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const file = manifest.name === 'octane' && manifest.imports?.[name]?.browser;
  return file ? join(dirname(path), file) : undefined;
}

const nameOf = (node: any): string => node.name ?? node.value;

/**
 * Octane's compiler points a `.tsrx` file at the renderer's runtime. In a plain `.ts` or `.js`
 * module it only adds hook slots and keeps the imports from `octane`, which is the DOM runtime.
 * This moves every name the native runtime has. The others are pure helpers such as
 * `isChildrenBlock` and stay. No line moves, so the module needs no source map of its own.
 */
export function useNativeRuntime(code: string, program: any, nativeNames: ReadonlySet<string>): string | null {
  let out = '';
  let at = 0;
  const replace = (start: number, end: number, text: string) => {
    out += code.slice(at, start) + text;
    at = end;
  };
  const native = JSON.stringify(RENDERER_REQUEST);
  for (const node of program.body) {
    if (node.source?.value !== 'octane') continue;
    const toNative = () => replace(node.source.start, node.source.end, native);
    if (node.type === 'ExportAllDeclaration') {
      // An explicit export takes the place of the same name from `*`.
      if (node.exported) toNative();
      else replace(node.end, node.end, `;export { ${[...nativeNames].join(', ')} } from ${native};`);
      continue;
    }
    const specifiers: any[] = node.specifiers;
    if (specifiers.some((s) => s.type === 'ImportNamespaceSpecifier')) {
      toNative();
      continue;
    }
    const moved = specifiers.filter((s) => {
      const name = s.type === 'ImportSpecifier' ? s.imported : s.type === 'ExportSpecifier' ? s.local : null;
      return name && nativeNames.has(nameOf(name));
    });
    if (!moved.length) continue;
    if (moved.length === specifiers.length) {
      toNative();
      continue;
    }
    const keyword = node.type === 'ImportDeclaration' ? 'import' : 'export';
    const list = (from: any[]) => from.map((s) => code.slice(s.start, s.end)).join(', ');
    const kept = specifiers.filter((s) => !moved.includes(s));
    const lines = '\n'.repeat(code.slice(node.start, node.end).split('\n').length - 1);
    replace(
      node.start,
      node.end,
      `${keyword} { ${list(moved)} } from ${native};${keyword} { ${list(kept)} } from "octane";${lines}`,
    );
  }
  return at ? out + code.slice(at) : null;
}

/** The names of the native runtime of the Octane that `id` imports. An app of another renderer has
 *  none. Node finds it, because a hot reload's bundle resolves modules to IDs that are not files. */
async function nativeNames(id: string): Promise<ReadonlySet<string> | null> {
  let runtime: string;
  try {
    runtime = createRequire(id.split('?')[0]).resolve('octane/universal/native');
  } catch {
    return null;
  }
  return new Set(Object.keys(await import(pathToFileURL(runtime).href)));
}

/** The transform hook of the renderer plugin. It runs on JavaScript, after the compilers. */
export const nativeRuntimeTransform = {
  order: 'post' as const,
  filter: { code: /(?:from|import)\s*['"]octane['"]/ },
  async handler(this: { parse(code: string): any }, code: string, id: string) {
    const names = await nativeNames(id);
    const moved = names && useNativeRuntime(code, this.parse(code), names);
    return moved ? { code: moved, map: null } : null;
  },
};
