// A React or Octane app in a temp directory, built through the built CLI, and what its bundle does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

export const repo = fileURLToPath(new URL('../../', import.meta.url));

export function app(t: any, renderer: string, locales?: string[], dependencies: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), `bake-native-${renderer}-`));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const name = `@bake-native/${renderer}`;
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const dependency of [name, '@bake-native/core', renderer, 'vite']) {
    symlinkSync(join(repo, 'node_modules', dependency), join(root, 'node_modules', dependency), 'junction');
  }
  for (const dependency of dependencies)
    symlinkSync(
      join(import.meta.dirname, 'node_modules', dependency),
      join(root, 'node_modules', dependency),
      'junction',
    );
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'test-screen',
      private: true,
      type: 'module',
      dependencies: {
        [name]: '*',
        [renderer]: '*',
        vite: '*',
        ...Object.fromEntries(dependencies.map((name) => [name, '*'])),
      },
    }),
  );
  const config = renderer === 'octane' ? { compiler: { strong: true } } : {};
  const configure = (locales?: string[]) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ ...config, targets: ['ios', 'android'], locales })};`,
    );
  configure(locales);
  const bin = join(repo, 'packages/cli/dist/bake.js');
  const run = (...args) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 16 << 20 });
  const source = (text) => writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), text);
  const build = (target) => {
    const result = run('build', '--target', target, '--json');
    assert.ok(result.stdout, `no output, exit ${result.status ?? result.signal ?? result.error}: ${result.stderr}`);
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, report.ok ? 0 : 1, result.stderr);
    return report.targets[target];
  };
  return { root, run, source, build, configure };
}

export function firstFrame(result: any) {
  assert.ok(result.ok, JSON.stringify(result));
  const manifest = JSON.parse(readFileSync(result.artifacts['manifest.json'], 'utf8'));
  const frame = manifest.frame;
  const expectedName = 'frame.baked';
  assert.equal(frame.file, expectedName);
  const file = result.artifacts[expectedName];
  const bytes = readFileSync(file);
  assert.equal(manifest.files[expectedName], createHash('sha256').update(bytes).digest('hex'));
  assert.equal(frame.hbcFnv, result.hbcFnv);
  return { file, bytes };
}

export function mainSource(result) {
  const main = result.chunks?.find(({ id }) => id.startsWith('chunks/app-main-'));
  return readFileSync(join(result.dir, main ? main.id.replace(/\.hbc$/, '.js') : 'app.js'), 'utf8');
}

// A native bundle run as a device runs it: no bake flag is set, and the host fires the timers the
// bundle asks for. Gives the batches it sent and what its timers threw.
export async function deviceRun(result) {
  const batches = [],
    thrown = [];
  let pending = 0;
  const context = createContext({
    __host: {
      post(channel, json) {
        if (channel === 'batch') batches.push(JSON.parse(json));
        if (channel !== 'timer') return;
        const { id, ms } = JSON.parse(json);
        pending++;
        setTimeout(() => {
          pending--;
          try {
            context.__bakeTimer(id, 0);
          } catch (error) {
            thrown.push(error);
          }
        }, ms);
      },
    },
    console,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Math,
    Date,
    JSON,
    Intl,
    performance: { now: () => 0 },
  });
  context.globalThis = context;
  // Register the split entry before its bootstrap mounts the app. Leave the
  // recording host in place for the renderer's JSON commit fallback.
  if (result.chunks?.some(({ id }) => id.startsWith('chunks/app-main-'))) {
    context.__bn = {
      evalChunk() {
        delete context.__bn;
        for (const { id } of result.chunks) {
          const file = join(result.dir, id.replace(/\.hbc$/, '.js'));
          runInContext(readFileSync(file, 'utf8'), context, { filename: id });
        }
      },
    };
  }
  runInContext(readFileSync(join(dirname(result.artifacts['app.css']), 'app.js'), 'utf8'), context, {
    filename: 'app.js',
  });
  for (let turn = 0; turn < 200 && (pending || turn < 2); turn++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  return { batches, thrown };
}
// Builds with an environment variable set for the `bake` process.
export function withEnv(name, value, run) {
  const before = process.env[name];
  process.env[name] = value;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

export const created = (batch) =>
  (batch?.commands ?? []).filter((c) => c.op === 'create' && c.type !== '#text').map((c) => [c.type, c.props]);
