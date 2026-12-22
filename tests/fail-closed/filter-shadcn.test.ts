// The rule against CSS `filter` must not stop what the shadcn/ui catalog and the starters ship:
// tw-animate-css has `filter: blur(var(--tw-enter-blur,0))` in its keyframes, which draws nothing
// until a class such as `blur-in` sets the variable (#574). The rule does not read `minSdk`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { addDefaultModules, createApp, type BakeTarget } from '../../packages/create-bake-app/src/create.ts';
import { RENDERERS, TEMPLATES } from '../../packages/create-bake-app/src/templates.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const catalog = join(repo, 'examples/react-shadcn-base');
const NATIVE = ['ios', 'android', 'mac', 'windows'];
// Vitest's `test` would make Tailwind write CSS that no `bake` command of an app sees.
const { NODE_ENV: _, ...env } = process.env;
const TIMEOUT = 300_000;

interface Finding {
  id: string;
  file: string;
  line: number;
  message: string;
}

function check(root: string, targets: string[]): Promise<Record<string, { ok: boolean; errors?: Finding[] }>> {
  return new Promise((done, fail) => {
    const args = [join(repo, 'packages/cli/dist/bake.js'), 'check', '--root', root, '--target', targets.join()];
    const child = spawn(process.execPath, [...args, '--json'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', () => {
      try {
        done(JSON.parse(out).targets);
      } catch {
        fail(new Error(`no JSON report:\n${out}\n${err}`));
      }
    });
  });
}

function temporary(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `bake-filter-${name}-`));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Links what a new app would install to the packages of this checkout. */
function linkDependencies(dir: string) {
  const { dependencies, devDependencies } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const installed = [catalog, join(repo, 'examples/shadcn'), repo, join(repo, 'node_modules/.pnpm')];
  for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
    const own = name === 'bake-native' ? 'cli' : name.replace(/^@bake-native\//, '');
    const found = (
      own === name ? installed.map((at) => join(at, 'node_modules', name)) : [join(repo, 'packages', own)]
    ).find((path) => existsSync(path));
    assert.ok(found, `${name} is not installed in this checkout`);
    const link = join(dir, 'node_modules', name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(realpathSync(found), link, 'junction');
  }
}

const passes = async (root: string) => {
  const targets = await check(root, NATIVE);
  assert.deepEqual(Object.keys(targets).sort(), [...NATIVE].sort());
  for (const [target, result] of Object.entries(targets)) {
    assert.ok(result.ok, `${target}: ${JSON.stringify(result, null, 1)}`);
  }
};

/** The catalog as an app of its own, with one edit. Gives the edited file's text back. */
function changedCatalog(name: string, file: string, from: string, to: string): { root: string; changed: string } {
  const root = temporary(name);
  symlinkSync(join(catalog, 'node_modules'), join(root, 'node_modules'), 'junction');
  cpSync(catalog, root, { recursive: true, filter: (path) => !path.includes('node_modules') });
  const source = readFileSync(join(root, file), 'utf8');
  const changed = source.replace(from, to);
  assert.notEqual(changed, source);
  writeFileSync(join(root, file), changed);
  return { root, changed };
}

test('the shadcn catalog with tw-animate-css builds for every native target', () => passes(catalog), TIMEOUT);

test(
  '`blur-in` on a catalog dialog is an error at the class',
  async () => {
    const file = 'src/components/ui/dialog.tsx';
    const { root, changed } = changedCatalog(
      'blur-in',
      file,
      'data-open:animate-in',
      'data-open:blur-in data-open:animate-in',
    );
    const line = changed.slice(0, changed.indexOf('data-open:blur-in')).split('\n').length;
    for (const [target, result] of Object.entries(await check(root, NATIVE))) {
      assert.deepEqual(
        result.errors?.map((e) => `${e.id} ${e.file}:${e.line}`),
        [`css-filter-function ${file}:${line}`],
        target,
      );
    }
  },
  TIMEOUT,
);

// shadcn's own Base UI drawer dims itself under a nested one with `brightness-95`.
test(
  "shadcn's own drawer is an error that names its class and the way out",
  async () => {
    const { root } = changedCatalog('drawer', 'bake.config.ts', "      '--tw-brightness',\n", '');
    const name = 'data-nested-drawer-open:brightness-95';
    const file = 'src/components/ui/drawer.tsx';
    const source = readFileSync(join(root, file), 'utf8');
    const line = source.slice(0, source.indexOf(name)).split('\n').length;
    for (const [target, result] of Object.entries(await check(root, NATIVE))) {
      assert.deepEqual(
        result.errors?.map((e) => `${e.id} ${e.file}:${e.line}`),
        [`css-filter-function ${file}:${line}`],
        target,
      );
      const { message } = result.errors![0]!;
      // The entry that works is the variable: `filter` itself comes from a rule every filter class shares.
      for (const part of [name, 'css.webOnly', '--tw-brightness']) assert.ok(message.includes(part), message);
    }
  },
  TIMEOUT,
);

for (const renderer of RENDERERS) {
  for (const template of TEMPLATES) {
    test(
      `the ${renderer} ${template} starter builds for every native target`,
      async () => {
        const targets: BakeTarget[] = ['web', 'ios', 'android', 'mac', 'windows'];
        const dir = temporary(`${renderer}-${template}`);
        createApp({ dir, name: 'sample', renderer, template, targets });
        await addDefaultModules(dir, { targets });
        linkDependencies(dir);
        await passes(dir);
      },
      TIMEOUT,
    );
  }
}
