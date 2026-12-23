// Whether a built page uses the BakeNative packages of this checkout, not ones from npm.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const norm = (path) => path.split(sep).join('/');

function files(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** The folder a package name resolves to from `from`, as Node looks it up. */
function packageFolder(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name);
    if (existsSync(found)) return realpathSync(found);
    if (dir === dirname(dir)) return undefined;
  }
}

/** Throws unless `page` resolves both packages to `root`/packages. For before the build. */
export function assertInstalled(root, page) {
  const octane = packageFolder('@bake-native/octane', page);
  const core = octane && packageFolder('@bake-native/core', octane);
  for (const [name, at] of [
    ['octane', octane],
    ['core', core],
  ])
    if (at !== realpathSync(join(root, 'packages', name)))
      throw new Error(
        `@bake-native/${name} is ${at ?? 'not installed'}, not packages/${name} of this checkout: run pnpm install --frozen-lockfile`,
      );
}

/**
 * Throws when a source map in `symbols` names a published BakeNative package, or none of `root`/packages.
 * The sources are relative to `page`. Returns how many files of packages/ the page uses.
 */
export function assertBuilt(root, page, symbols) {
  const own = norm(realpathSync(join(root, 'packages'))).toLowerCase() + '/';
  const used = new Set();
  for (const file of files(symbols).filter((name) => name.endsWith('.map'))) {
    const map = JSON.parse(readFileSync(file, 'utf8'));
    for (const source of map.sources ?? []) {
      const at = norm(resolve(page, source));
      if (/\/node_modules\/(\.pnpm\/)?@bake-native[+/]/.test(at))
        throw new Error(`the page has a published package in it: ${at}`);
      if (at.toLowerCase().startsWith(own)) used.add(at.slice(own.length));
    }
  }
  if (!used.has('core/src/signal/svg-text-notice.js'))
    throw new Error(
      `the page was not built from packages/core of this checkout (${used.size} files of packages/ found)`,
    );
  return used.size;
}
