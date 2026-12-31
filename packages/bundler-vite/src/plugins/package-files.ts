import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import {
  browserFile,
  exportedFile,
  importedFile,
  mainFile,
  mappedModule,
  nativeFiles,
  needsReactNative,
  packageName,
  type PackageManifest,
} from '../package-entries.ts';

/** A package that has a file for browsers, and the file a native target took instead. */
export interface PlainFileNotice {
  name: string;
  version: string;
  file: string;
  browser: string;
}

interface Package {
  /** Its real folder, with `/`. */
  dir: string;
  manifest: PackageManifest;
  /** The package has files of its own for native apps, and none of them needs React Native. */
  native?: Promise<boolean>;
}

const EMPTY_MODULE = '\0bake-empty-module';
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '/index.js', '/index.ts', '/index.tsx'];
const SCRIPT = /\.[cm]?[jt]sx?$/;
const PACKAGE_DIR = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/;

const slashed = (path: string) => path.replaceAll('\\', '/');

/** `path` as the package's own package.json would write it. */
const fileIn = ({ dir }: Package, path: string) => `./${slashed(relative(dir, path.split('?')[0]!))}`;

/** Reads each package.json once, also when several links lead to it. `root` is the app. */
function packageReader(root: string) {
  const packages = new Map<string, Package | null>();
  /** The folders behind the links that `installed` followed. */
  const linked = new Set<string>();
  const at = (path: string): Package | null => {
    const folder = slashed(path);
    let found = packages.get(folder);
    if (found !== undefined) return found;
    const file = join(folder, 'package.json');
    const dir = existsSync(file) ? slashed(realpathSync(folder)) : folder;
    if (dir !== folder) found = at(dir);
    else found = existsSync(file) ? { dir, manifest: JSON.parse(readFileSync(file, 'utf8')) } : null;
    packages.set(folder, found);
    return found;
  };
  const upwards = (from: string, step: (dir: string) => Package | null, end?: string) => {
    for (let dir = from; dir !== end; dir = dirname(dir)) {
      const found = step(dir);
      if (found || dir === dirname(dir)) return found;
    }
    return null;
  };
  /** The installed package `name` as a file in `from` sees it. */
  const installed = (name: string, from: string) => {
    const found = upwards(from, (dir) => at(join(dir, 'node_modules', name)));
    if (found) linked.add(found.dir);
    return found;
  };
  // The app's own files are in no package, also when the app is in the folder of a package that it links to.
  const app = slashed(realpathSync(root));
  /** The package in `dir`, if an import or the app's own `node_modules` leads to it: a workspace package. */
  const workspace = (dir: string) => {
    const found = at(dir);
    const name = found?.manifest.name;
    return linked.has(dir) || (name && installed(name, root)?.dir === dir) ? found : null;
  };
  return {
    installed,
    /** The installed package that `path` is in. A package.json deeper inside it counts for nothing. */
    owner: (path: string) => {
      const dir = PACKAGE_DIR.exec(slashed(path))?.[0];
      return dir ? at(dir) : upwards(slashed(path), workspace, app);
    },
  };
}

/** The package that holds `file` and the file it has for browsers, for the message of a refused import. */
export function browserFileOf(file: string, root: string): { name: string; file: string } | undefined {
  const owner = packageReader(root).owner(file);
  if (!owner) return undefined;
  const { manifest } = owner;
  const plain = new Set(['module', 'import']);
  const browser =
    browserFile(manifest, '.', plain, fileIn(owner, realpathSync(file))) ??
    browserFile(manifest, '.', plain, mainFile(manifest, plain));
  return browser === undefined ? undefined : { name: manifest.name!, file: browser.replace(/^\.\//, '') };
}

/** What a script imports when it runs, without imports of types. Null when it is not JavaScript or TypeScript. */
async function importsOf(file: string, text: string): Promise<string[] | null> {
  const { parseSync, Visitor } = await import('vite');
  const { program, module, errors } = parseSync(file, text);
  if (errors.length) return null;
  const found: string[] = [];
  for (const { moduleRequest, entries } of module.staticImports) {
    if (!entries.length || entries.some((entry) => !entry.isType)) found.push(moduleRequest.value);
  }
  for (const { entries } of module.staticExports) {
    for (const { moduleRequest, isType } of entries) if (moduleRequest && !isType) found.push(moduleRequest.value);
  }
  const literal = (node: any) => typeof node?.value === 'string' && found.push(node.value);
  new Visitor({
    ImportExpression: (node: any) => void literal(node.source),
    CallExpression: (node: any) => void (node.callee.name === 'require' && literal(node.arguments[0])),
  }).visit(program);
  return found;
}

/** Whether a file of the package that is for native apps needs React Native, itself or through others. */
async function needsReactNativeIn({ dir, manifest }: Package, conditions: ReadonlySet<string>[]): Promise<boolean> {
  const field = manifest['react-native'];
  const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
  const waiting = nativeFiles(manifest, conditions).flatMap((file) => {
    const [before, after] = file.split('*');
    if (after === undefined) return [file];
    const folder = before!.slice(0, before!.lastIndexOf('/') + 1);
    if (!existsSync(join(dir, folder))) return [];
    return readdirSync(join(dir, folder), { recursive: true, encoding: 'utf8' })
      .map((name) => folder + slashed(name))
      .filter((name) => name.startsWith(before!) && name.endsWith(after));
  });
  const seen = new Set<string>();
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const named = mappedModule(field, next) || next;
    const file = EXTENSIONS.map((end) => join(dir, named + end)).find(isFile);
    if (!file || !SCRIPT.test(file) || seen.has(file)) continue;
    seen.add(file);
    const imports = await importsOf(file, readFileSync(file, 'utf8'));
    if (!imports) return true;
    for (const name of imports) {
      const other = name.startsWith('#')
        ? conditions.map((set) => importedFile(manifest, name, new Set([...set, 'react-native']))).find(Boolean)
        : (mappedModule(field, name) ?? name);
      if (!other) continue;
      if (needsReactNative(other)) return true;
      if (!other.startsWith('.')) continue;
      const base = other === name ? dirname(file) : dir;
      waiting.push(`./${slashed(relative(dir, join(base, other)))}`);
    }
  }
  return false;
}

/**
 * Which file of a package a native target takes: the one for `bake-native`, else the package's own
 * file for native apps, else the plain one. It is one choice for the whole package, so two of its
 * entries never bring two copies of its state. A package whose native files need React Native gives
 * its plain files.
 */
export function nativePackageFiles(report?: (notice: PlainFileNotice) => void): Plugin {
  let packages: ReturnType<typeof packageReader>;
  const reported = new Set<string>();
  let config: ResolvedConfig;
  let sets: { import: Set<string>; require: Set<string> };

  const tell = ({ dir, manifest }: Package, file: string, browser: string) => {
    reported.add(dir);
    report!({
      name: manifest.name ?? '',
      version: manifest.version ?? '',
      file: file.replace(/^\.\//, ''),
      browser: browser.replace(/^\.\//, ''),
    });
  };

  const takesNative = (found: Package) =>
    (found.native ??= (async () => {
      const both = [sets.import, sets.require];
      const own = typeof found.manifest['react-native'] === 'object' || nativeFiles(found.manifest, both).length > 0;
      return own && !(await needsReactNativeIn(found, both));
    })());

  return {
    name: 'bake-package-files',
    enforce: 'pre',
    configResolved(resolved) {
      config = resolved;
      packages = packageReader(resolved.root);
      const mode = resolved.isProduction ? 'production' : 'development';
      const own = resolved.resolve.conditions.map((name) => (name === 'development|production' ? mode : name));
      sets = { import: new Set([...own, 'import']), require: new Set([...own, 'require']) };
    },
    async resolveId(source, importer, options) {
      if (!importer || source.startsWith('\0')) return null;
      const from = importer.startsWith('\0') ? config.root : dirname(importer.split('?')[0]!);
      const name = packageName(source);
      const isPath = source.startsWith('.') || isAbsolute(source);
      const inside = packages.owner(from);
      const plain = (options as { kind?: string }).kind === 'require-call' ? sets.require : sets.import;
      const native = new Set([...plain, 'react-native']);
      const take = (id: string) => this.resolve(id, importer, { ...options, skipSelf: true });

      if (inside && (await takesNative(inside))) {
        const { dir, manifest } = inside;
        const field = manifest['react-native'];
        if (source.startsWith('#')) {
          const file = importedFile(manifest, source, native);
          return file && file !== importedFile(manifest, source, plain)
            ? take(file.startsWith('.') ? join(dir, file) : file)
            : null;
        }
        if (typeof field === 'object') {
          const key = isPath ? `./${slashed(relative(dir, resolve(from, source)))}` : source;
          const other = mappedModule(field, key);
          if (other === false) return EMPTY_MODULE;
          if (other) return take(other.startsWith('.') ? join(dir, other) : other);
        }
      } else if (inside && report && !reported.has(inside.dir) && typeof inside.manifest.browser === 'object') {
        // The field can also replace a file deeper in the package, or a module that it imports.
        const taken = isPath || source.startsWith('#') ? await take(source) : null;
        const key = taken ? fileIn(inside, taken.id) : source;
        const other = mappedModule(inside.manifest.browser, key);
        if (other && !reported.has(inside.dir)) tell(inside, key, other);
        if (taken) return taken;
      }
      if (inside && report && source.startsWith('#') && !reported.has(inside.dir)) {
        const file = importedFile(inside.manifest, source, plain);
        const browser = importedFile(inside.manifest, source, new Set([...plain, 'browser']));
        if (file && browser && file !== browser) tell(inside, file, browser);
      }

      if (!name) return null;
      const found = packages.installed(name, from);
      if (!found) return null;
      const { dir, manifest } = found;
      const subpath = `.${source.slice(name.length)}`;
      const file = exportedFile(manifest, subpath, plain);
      if (plain.has('bake-native')) {
        const others = new Set(plain);
        others.delete('bake-native');
        if (file !== exportedFile(manifest, subpath, others)) return null;
      }
      if (await takesNative(found)) {
        const field = manifest['react-native'];
        const own = manifest.exports
          ? exportedFile(manifest, subpath, native)
          : typeof field === 'string' && subpath === '.'
            ? field
            : undefined;
        if (own && own !== file) return take(join(dir, own));
        const taken = typeof field === 'object' ? await take(source) : null;
        const other = taken && mappedModule(field, fileIn(found, taken.id));
        return other ? take(join(dir, other)) : taken;
      }
      if (!report || reported.has(dir) || !(manifest.browser || browserFile(manifest, subpath, plain, ''))) return null;
      const taken = await take(source);
      const browser = taken && browserFile(manifest, subpath, plain, fileIn(found, taken.id));
      if (browser && !reported.has(dir)) tell(found, fileIn(found, taken.id), browser);
      return taken;
    },
    load(id) {
      return id === EMPTY_MODULE ? { code: 'export default {};\n', moduleSideEffects: false } : null;
    },
  };
}
