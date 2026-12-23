import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/** `dir` and the folders above it. */
function* upwards(dir: string) {
  for (let at = resolve(dir); ; at = dirname(at)) {
    yield at;
    if (dirname(at) === at) return;
  }
}

function packageDir(root: string, name: string): string | undefined {
  // Yarn Plug'n'Play has no node_modules; its own resolver answers inside `yarn bake build`.
  if (process.versions.pnp) {
    try {
      return dirname(createRequire(join(resolve(root), 'package.json')).resolve(name + '/package.json'));
    } catch (error: any) {
      if (error?.code === 'MODULE_NOT_FOUND') return;
      throw error;
    }
  }
  // Not require.resolve: it remembers its answers, and `bake dev` runs on while packages are installed.
  for (const at of upwards(root)) {
    const dir = join(at, 'node_modules', name);
    if (existsSync(join(dir, 'package.json'))) return dir;
  }
}

/** The command that adds exactly `spec`, for the package manager whose lockfile is nearest to the app. */
export function installCommand(root: string, spec: string): string {
  const managers = [
    ['pnpm-lock.yaml', 'pnpm add --save-dev --save-exact'],
    ['yarn.lock', 'yarn add --dev --exact'],
    ['bun.lock', 'bun add --dev --exact'],
    ['bun.lockb', 'bun add --dev --exact'],
    ['package-lock.json', 'npm install --save-dev --save-exact'],
  ];
  for (const at of upwards(root))
    for (const [lockfile, command] of managers) if (existsSync(join(at, lockfile))) return `${command} ${spec}`;
  return `npm install --save-dev --save-exact ${spec}`;
}

/** Reads one file of the package `name` the app installed itself. Undefined when it is not installed. */
export function installedPackage(root: string, name: string, version: string) {
  const dir = packageDir(root, name);
  if (!dir) return;
  const spec = `${name}@${version}`;
  const again = `Install it again: run \`${installCommand(root, spec)}\``;
  const found = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  if (found !== version)
    throw new Error(`${name}@${found} is installed, but this bake-native needs ${version}. ${again}.`);
  const broken = (file: string, state: string) =>
    new Error(`${file} in the installed ${spec} is ${state}. ${again} (folder: ${dir}).`);
  return {
    read(file: string): Buffer {
      if (!existsSync(join(dir, file))) throw broken(file, 'missing');
      return readFileSync(join(dir, file));
    },
    damaged: (file: string) => broken(file, 'damaged'),
  };
}
