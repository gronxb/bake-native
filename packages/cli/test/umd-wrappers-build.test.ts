// pnpm exec vitest run packages/cli/test/umd-wrappers-build.test.ts
// `bake check` with packages that look up the global object (#700), on every native target. The
// shapes and the rule itself: packages/compiler/test/umd-wrappers.test.ts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    // lodash also calls Function('return this')(), which cannot run while the first screen is baked.
    const { lodash: _, ...packages } = RUNS;
    // esbuild's file is for a <script>: it sets a global variable and exports nothing.
    packages.esbuild += '\nmodule.exports = lib;';
    for (const found of await check(renderer, packages))
      assert.deepEqual(found, { target: found.target, ok: true, self: [], others: [] });
  });

  test('packages that need `self` are refused on every native target, each at its file', async () => {
    for (const found of await check(renderer, FAILS)) assert.deepEqual(found.self, Object.keys(FAILS).sort());
  });
});
