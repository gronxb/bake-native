// Puts the shared T3 Code packages this app reuses under vendor/t3code (not committed) and links
// them as `@t3tools/*`. They are workspace source without a release, so one commit is pinned.
//
//   node scripts/fetch-source.ts                 # from GitHub
//   T3_SOURCE=/path/to/clone node scripts/fetch-source.ts
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'https://github.com/pingdotgg/t3code.git';
const COMMIT = '75d6e3a06e2d2035a5d5ea665cd58f85ec1ee40b';
const ROOT_PACKAGES = ['client-runtime', 'contracts', 'shared'];

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(app, 'vendor', 't3code');
const packagesDirectory = join(vendor, 'packages');
const stamp = join(vendor, 'COMMIT');
// The packages' own tsconfig files extend these.
const ROOT_FILES = ['LICENSE', 'tsconfig.base.json', 'tsconfig.effect.json'];

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function clone(): string {
  const local = process.env.T3_SOURCE;
  if (local) {
    const head = git(local, 'rev-parse', 'HEAD');
    if (head !== COMMIT) throw new Error(`T3_SOURCE is at ${head}, expected ${COMMIT}`);
    if (git(local, 'status', '--porcelain', '--', 'packages')) throw new Error('T3_SOURCE has local changes');
    return local;
  }
  const checkout = join(app, 'vendor', '.checkout');
  rmSync(checkout, { recursive: true, force: true });
  mkdirSync(checkout, { recursive: true });
  git(checkout, 'init', '-q');
  git(checkout, 'config', 'core.longpaths', 'true');
  git(checkout, 'sparse-checkout', 'set', 'packages');
  git(checkout, 'fetch', '-q', '--depth', '1', '--filter=blob:none', REPOSITORY, COMMIT);
  git(checkout, 'checkout', '-q', 'FETCH_HEAD');
  return checkout;
}

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
}

function workspacePackages(source: string): Map<string, { directory: string; manifest: Manifest }> {
  const found = new Map<string, { directory: string; manifest: Manifest }>();
  for (const directory of readdirSync(join(source, 'packages'))) {
    const file = join(source, 'packages', directory, 'package.json');
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
    found.set(manifest.name, { directory, manifest });
  }
  return found;
}

const linked = join(app, 'node_modules', '@t3tools');
if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== COMMIT) {
  const source = clone();
  const packages = workspacePackages(source);
  rmSync(vendor, { recursive: true, force: true });
  const queue = ROOT_PACKAGES.map((name) => `@t3tools/${name}`);
  const copied = new Set<string>();
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (copied.has(name)) continue;
    copied.add(name);
    const found = packages.get(name);
    if (!found) throw new Error(`${name} is not in the pinned source`);
    cpSync(join(source, 'packages', found.directory), join(packagesDirectory, found.directory), {
      recursive: true,
      filter: (path) => !/[\\/](node_modules|dist|testkit|benchmarks|stories)$|\.test\.tsx?$/.test(path),
    });
    // Each package needs the text next to it for the app's third-party notices.
    cpSync(join(source, 'LICENSE'), join(packagesDirectory, found.directory, 'LICENSE'));
    queue.push(...Object.keys(found.manifest.dependencies ?? {}).filter((entry) => packages.has(entry)));
  }
  for (const file of ROOT_FILES) cpSync(join(source, file), join(vendor, file));
  writeFileSync(stamp, COMMIT);
  rmSync(join(app, 'vendor', '.checkout'), { recursive: true, force: true });
}

rmSync(linked, { recursive: true, force: true });
mkdirSync(linked, { recursive: true });
for (const directory of readdirSync(packagesDirectory)) {
  const { name } = JSON.parse(readFileSync(join(packagesDirectory, directory, 'package.json'), 'utf8')) as Manifest;
  symlinkSync(join(packagesDirectory, directory), join(app, 'node_modules', name), 'junction');
}
console.log(`T3 Code packages at ${COMMIT.slice(0, 12)}: ${readdirSync(linked).length} linked`);
