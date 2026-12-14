import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { download, member, npmArchive } from './assets.ts';

export type WebIntlCatalog = Record<string, { version: string; files: Record<string, string> }>;

// The catalog pins every executable file, including transitive imports.
// Keep normal package paths for Vite's resolution and third-party notices.
export function webPackages(root: string, catalog: WebIntlCatalog) {
  const cache = join(
    root,
    '.bake',
    'formatjs',
    'web',
    createHash('sha256').update(JSON.stringify(catalog)).digest('hex').slice(0, 16),
    'node_modules',
  );
  const pending = new Map<string, Promise<string>>();
  const archives = new Map<string, Promise<Buffer>>();
  function ensure(name: string, file: string): Promise<string> {
    const path = join(cache, name, file);
    let promise = pending.get(path);
    if (!promise) {
      promise = load(name, file, path).catch((error) => {
        pending.delete(path);
        throw error;
      });
      pending.set(path, promise);
    }
    return promise;
  }
  async function load(name: string, file: string, path: string) {
    const { version, files } = catalog[name];
    const hash = files[file];
    if (!hash) throw new Error(`Unknown FormatJS file ${name}/${file}`);
    const valid = (bytes: Buffer) => createHash('sha256').update(bytes).digest('base64') === hash;
    if (existsSync(path) && valid(readFileSync(path))) return path;
    let bytes = await download(`https://unpkg.com/${name}@${version}/${file}`).catch(() => undefined);
    if (!bytes || !valid(bytes)) {
      let archive = archives.get(name);
      if (!archive) {
        archive = npmArchive(name, version).catch((error) => {
          archives.delete(name);
          throw error;
        });
        archives.set(name, archive);
      }
      bytes = member(await archive, file);
    }
    if (!valid(bytes)) throw new Error(`Invalid FormatJS checksum for ${name}/${file}`);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = mkdtempSync(join(dirname(path), '.part-'));
    try {
      writeFileSync(join(tmp, 'data'), bytes);
      renameSync(join(tmp, 'data'), path);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    return path;
  }
  async function prepare(name: string, file: string): Promise<string> {
    const [path, manifest] = await Promise.all([
      ensure(name, file),
      ensure(name, 'package.json'),
      ensure(name, 'LICENSE.md'),
    ]);
    const deps = JSON.parse(readFileSync(manifest, 'utf8')).dependencies ?? {};
    await Promise.all(Object.keys(deps).map((dep) => prepare(dep, 'index.js')));
    return path.replaceAll('\\', '/');
  }
  return {
    has: (name: string, file: string) => Object.hasOwn(catalog[name].files, file),
    prepare,
  };
}
