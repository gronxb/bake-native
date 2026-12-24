// The rule against CSS `filter` must not stop what the shadcn/ui catalog and the starters ship:
// tw-animate-css has `filter: blur(var(--tw-enter-blur,0))` in its keyframes, which draws nothing
// until a class such as `blur-in` sets the variable (#574). The rule does not read `minSdk`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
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
  const results = await check(root, NATIVE);
  assert.deepEqual(Object.keys(results).sort(), [...NATIVE].sort());
  for (const [target, result] of Object.entries(results)) {
    assert.ok(result.ok, `${target}: ${JSON.stringify(result, null, 1)}`);
  }
};

const targets: BakeTarget[] = ['web', 'ios', 'android', 'mac', 'windows'];

async function starter(renderer: (typeof RENDERERS)[number], template: (typeof TEMPLATES)[number]): Promise<string> {
  const dir = temporary(`${renderer}-${template}`);
  createApp({ dir, name: 'sample', renderer, template, targets });
  await addDefaultModules(dir, { targets });
  linkDependencies(dir);
  return dir;
}

function edit(path: string, from: string, to: string) {
  const source = readFileSync(path, 'utf8');
  assert.ok(source.includes(from), `${path} has no ${from}`);
  writeFileSync(
    path,
    source.replace(from, () => to),
  );
}

/** The React shadcn starter with tw-animate-css, as `shadcn init` adds it, and one element with `classes`. */
async function animated(classes: string): Promise<string> {
  const dir = await starter('react', 'shadcn');
  const link = join(dir, 'node_modules/tw-animate-css');
  symlinkSync(realpathSync(join(catalog, 'node_modules/tw-animate-css')), link, 'junction');
  edit(
    join(dir, 'src/styles.css'),
    '@import "tailwindcss/utilities.css"',
    '@import "tw-animate-css";\n@import "tailwindcss/utilities.css"',
  );
  writeFileSync(
    join(dir, 'src/App.tsx'),
    `import './styles.css';\n\nexport default function App() {\n  return <view className="${classes}" />;\n}\n`,
  );
  return dir;
}

/** Each native target must report exactly these classes, all on the element's line. Gives the messages. */
async function refuses(root: string, names: string[]): Promise<string[]> {
  const all: string[] = [];
  for (const [target, result] of Object.entries(await check(root, NATIVE))) {
    const found = result.errors ?? [];
    assert.deepEqual(
      found.map((e) => `${e.id} ${e.file}:${e.line}`),
      names.map(() => 'css-filter-function src/App.tsx:4'),
      `${target}: ${JSON.stringify(result)}`,
    );
    for (const name of names)
      assert.ok(
        found.some((e) => e.message.includes(`\`${name}\``)),
        `${target}: ${name}`,
      );
    all.push(...found.map((e) => e.message));
  }
  return all;
}

test('the shadcn catalog builds for every native target', () => passes(catalog), TIMEOUT);

test(
  'tw-animate-css builds while no class sets a blur',
  async () => passes(await animated('animate-in fade-in zoom-in-95 slide-in-from-top-2 animate-out blur-in-0')),
  TIMEOUT,
);

test(
  '`blur-in` is an error at the class',
  async () => void (await refuses(await animated('animate-in blur-in'), ['blur-in'])),
  TIMEOUT,
);

// shadcn's Base UI drawer dims itself under a nested one with this class.
test(
  "the filter of shadcn's drawer builds after the one line the error names",
  async () => {
    const drawer = 'data-nested-drawer-open:brightness-95';
    const root = await animated(`animate-in ${drawer}`);
    // The line names the variable: `filter` itself comes from a rule every filter class shares.
    for (const message of await refuses(root, [drawer])) {
      assert.match(message, /add this line to css\.webOnly in bake\.config\.ts: `'--tw-brightness',`$/);
    }
    edit(join(root, 'bake.config.ts'), 'webOnly: [', "webOnly: [\n      '--tw-brightness',");
    await passes(root);
    // Only brightness is left out: every other filter class stays an error.
    edit(join(root, 'src/App.tsx'), 'animate-in', 'animate-in blur-in grayscale');
    await refuses(root, ['blur-in', 'grayscale']);
  },
  TIMEOUT,
);

for (const renderer of RENDERERS) {
  for (const template of TEMPLATES) {
    test(
      `the ${renderer} ${template} starter builds for every native target`,
      async () => passes(await starter(renderer, template)),
      TIMEOUT,
    );
  }
}
