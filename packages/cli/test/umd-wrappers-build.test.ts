// pnpm exec vitest run packages/cli/test/umd-wrappers-build.test.ts
// `bake check` with packages that look up the global object (#700), on every native target. The
// shapes and the rule itself: packages/compiler/test/umd-wrappers.test.ts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, onTestFinished, test } from 'vitest';
import { FAILS, RUNS } from '../../compiler/test/umd-wrappers.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const TARGETS = ['ios', 'mac', 'android', 'windows'];

const APPS = {
  react: ['src/App.tsx', (use: string) => `export default function App() { return <Text>{String(${use})}</Text>; }`],
  octane: ['src/App.tsrx', (use: string) => `export function App() @{ <text>{String(${use})}</text> }`],
} as const;

/** The `global-self` findings of `bake check` per target, as package names, and all other errors. */
async function check(renderer: keyof typeof APPS, packages: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-umd-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const names = Object.keys(packages);
  for (const name of names) {
    write(`src/node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
    write(`src/node_modules/${name}/index.js`, packages[name]);
  }
  const [file, app] = APPS[renderer];
  const imports = names.map((name, i) => `import p${i} from '${name}';`);
  if (renderer === 'react') imports.unshift(`import { Text } from '@bake-native/react';`);
  write(file, `${imports.join('\n')}\n${app(`typeof [${names.map((_, i) => `p${i}`).join(', ')}]`)}\n`);
  const dependencies = { [`@bake-native/${renderer}`]: '*', [renderer]: '*', vite: '*' };
  write('package.json', JSON.stringify({ name: 'app', private: true, type: 'module', dependencies }));
  write('bake.config.ts', `export default { targets: ${JSON.stringify(TARGETS)} };\n`);
  const child = spawn(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), 'check', '--root', root, '--json'], {
    cwd: repo,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  for await (const chunk of child.stdout) out += chunk;
  const { targets } = JSON.parse(out);
  return TARGETS.map((target) => {
    const errors: any[] = targets[target].errors ?? [];
    return {
      target,
      ok: targets[target].ok,
      self: [...new Set(errors.filter((e) => e.id === 'global-self').map((e) => e.file.split('/').at(-2)))].sort(),
      others: errors.filter((e) => e.id !== 'global-self').map((e) => `${e.id} ${e.file}`),
    };
  });
}

describe.concurrent.each(['react', 'octane'] as const)('%s', (renderer) => {
  test('packages that work without `self` build on every native target', async () => {
    const packages = { ...RUNS };
    // esbuild's file is for a <script>: it sets a global variable and exports nothing.
    packages.esbuild += '\nmodule.exports = lib;';
    for (const found of await check(renderer, packages))
      assert.deepEqual(found, { target: found.target, ok: true, self: [], others: [] });
  });

  test('packages that need `self` are refused on every native target, each at its file', async () => {
    for (const found of await check(renderer, FAILS)) assert.deepEqual(found.self, Object.keys(FAILS).sort());
  });
});

/** Builds an app for `target` whose first screen shows `value`; the texts of its prepared screen, or its errors. */
function build(renderer: keyof typeof APPS, target: string, head: string, value: string) {
  const root = mkdtempSync(join(tmpdir(), 'bake-global-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  mkdirSync(join(root, 'node_modules'));
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  symlinkSync(join(repo, 'packages/cli/node_modules/lodash'), join(root, 'node_modules/lodash'), 'junction');
  mkdirSync(join(root, 'src'));
  const [file, app] = APPS[renderer];
  const text = renderer === 'react' ? `import { Text } from '@bake-native/react';\n` : '';
  writeFileSync(join(root, file), `${text}${head}\n${app(value)}\n`);
  const run = spawnSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', target, '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  const report = JSON.parse(run.stdout).targets[target];
  const frame = join(root, 'dist', target, 'frame.baked');
  return {
    errors: (report.errors ?? []).map((e: any) => `${e.id} ${e.file}:${e.line} ${e.message.split('\n')[0]}`),
    frame: existsSync(frame) ? readFileSync(frame).toString('utf8') : '',
  };
}

// With React, lodash's `Date.now()` while it loads still stops the first screen (#701).
test('octane: the real lodash builds for Android and its result is on the first screen', () => {
  const r = build('octane', 'android', `import _ from 'lodash';`, `_.kebabCase('Hello World') + _.VERSION`);
  assert.deepEqual(r.errors, []);
  assert.match(r.frame, /hello-world4\.17\.21/);
}, 60_000);

// A browser has no `global`: there the same app code throws (`global is not defined`).
test.each(['react', 'octane'] as const)(
  '%s: `global` in app code is refused, naming globalThis',
  (renderer) => {
    const { errors, frame } = build(renderer, 'android', 'const max = global.Math.max(41, 42);', 'max');
    const place = renderer === 'react' ? 'src/App.tsx:2' : 'src/App.tsrx:1';
    assert.deepEqual(
      errors.map((e: string) => e.split(' the global ')[0]),
      [`global-global ${place}`],
    );
    assert.match(errors[0], /a browser does not have it, so the web build throws\. Instead: globalThis/);
    assert.equal(frame, '');
  },
  60_000,
);

test.each(['react', 'octane'] as const)(
  '%s: `typeof global` and what it guards stay allowed',
  (renderer) => {
    const guarded = `const root = typeof global !== 'undefined' ? global : globalThis;\nconst kind = typeof global;`;
    const r = build(renderer, 'android', guarded, 'root.Math.max(41, 42) + kind');
    assert.deepEqual(r.errors, []);
    assert.match(r.frame, /42object/);
  },
  60_000,
);
