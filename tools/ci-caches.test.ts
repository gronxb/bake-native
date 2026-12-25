// Only main saves caches. A cache saved by a pull request or another branch can be read there only, and it
// pushes main's out of the repository's 10 GB.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { repoRoot, runGit } from './ci-github.ts';
import { HERMES_INPUTS, type HermesTarget, hermesInputsHash } from './ci-hermes-inputs.ts';
import { robolectricSdks } from './ci-robolectric-sdks.ts';

const github = resolve(fileURLToPath(import.meta.url), '../../.github');
const read = (path: string) => readFileSync(join(github, path), 'utf8').replaceAll('\r\n', '\n');
const files = [
  ...readdirSync(join(github, 'workflows'))
    .filter((name) => name.endsWith('.yml'))
    .map((name) => 'workflows/' + name)
    .filter((path) => /^ {2}pull_request:/m.test(read(path)) || path === 'workflows/macos.yml'),
  ...readdirSync(join(github, 'actions')).map((name) => `actions/${name}/action.yml`),
];
/** The steps of a workflow or action, without comments. */
const steps = (path: string) =>
  read(path)
    .replaceAll(/^ *#.*\n/gm, '')
    .split(/\n(?= +- (?:uses|name|run|id|if):)/)
    .map((step) => ({ path, step }));
const all = files.flatMap(steps);

test('no step saves a cache by itself', () => {
  assert.ok(files.includes('workflows/parity.yml'));
  for (const { path, step } of all) {
    assert.doesNotMatch(step, /uses: actions\/cache@/, `${path}: use actions/cache/restore and actions/cache/save`);
    assert.doesNotMatch(step, /^ +cache: /m, `${path}: use ./.github/actions/node-and-pnpm`);
    if (step.includes('uses: Swatinem/rust-cache@')) {
      assert.match(
        step,
        /save-if: (?:'false'|false|\$\{\{ env\.SAVE_CACHES == 'true' \}\})(?:\n|$)/,
        `${path}: ${step}`,
      );
    }
  }
});

test('every saved cache is for main, except Hermes, which the jobs of one run share', () => {
  const saves = all.filter(({ step }) => step.includes('uses: actions/cache/save@'));
  assert.ok(saves.length >= 6);
  for (const { path, step } of saves) {
    if (step.includes('path: native/hermes/artifacts\n')) continue;
    assert.match(
      step,
      /if: (?:env\.SAVE_CACHES == 'true'|github\.ref == 'refs\/heads\/main') && .*cache-hit != 'true'/,
      `${path}: ${step}`,
    );
  }
});

test('SAVE_CACHES means main, also for a run by hand of a branch', () => {
  for (const path of ['workflows/parity.yml', 'workflows/macos.yml']) {
    assert.match(read(path), /^ {2}SAVE_CACHES: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}$/m, path);
  }
});

test('a saved key is also restored, and no key has the commit in it', () => {
  const keys = (kind: string) =>
    new Set(
      all
        .filter(({ step }) => step.includes(`actions/cache/${kind}@`))
        .map(({ step }) => /^ +key: (.+)$/m.exec(step)![1]!),
    );
  const restored = keys('restore');
  for (const key of keys('save')) {
    assert.ok(restored.has(key), key);
    assert.doesNotMatch(key, /github\.(?:sha|run_id|ref)/);
  }
});

test('the levels of the Robolectric tests, sorted and once each', () => {
  const file = (text: string) => 'import org.robolectric.annotation.Config\n' + text;
  assert.deepEqual(
    robolectricSdks([
      file('@Config(sdk = [34, 28])\n@Config(\n  sdk = [\n    34,\n    35,\n  ],\n)'),
      file('@Config(sdk = [Build.VERSION_CODES.P], qualifiers = "xhdpi")'),
      'val sdk = 99',
    ]),
    ['28', '34', '35', 'Build.VERSION_CODES.P'],
  );
});

const targets = Object.keys(HERMES_INPUTS) as HermesTarget[];

test('one changed byte in our Intl code gives each target another Hermes', () => {
  const changed = (file: string) => (path: string) => {
    const bytes = readFileSync(join(repoRoot, path));
    if (path === file) bytes[0] ^= 1;
    return bytes;
  };
  const now = new Map(targets.map((target) => [target, hermesInputsHash(target)]));
  const differ = (file: string) => targets.filter((t) => hermesInputsHash(t, changed(file)) !== now.get(t));
  for (const file of runGit(['ls-files', '--', 'tools/build-hermes/intl']).split('\n')) {
    assert.deepEqual(differ(file), targets, file);
  }
  assert.deepEqual(differ('tools/build-hermes/Plugins/BuildHermes/plugin.swift'), targets);
  assert.deepEqual(differ('tools/build-hermes/windows/CMakeLists.txt'), ['windows']);
  assert.deepEqual(differ('native/hermes/HermesBridge/HermesBridge.cpp'), ['windows', 'android']);
  assert.deepEqual(differ('tools/android-abis.ts'), ['android']);
  assert.deepEqual(differ('tools/build-hermes/hermesc.ts'), []);
});

test('each file in tools/build-hermes is an input of a Hermes build, or named here', () => {
  // hermesc.ts builds the compiler alone and has a key of its own in release.yml; run.ts only starts the builds.
  const others = ['tools/build-hermes/.gitignore', 'tools/build-hermes/hermesc.ts', 'tools/build-hermes/run.ts'];
  const inputs = targets.flatMap((target) => HERMES_INPUTS[target]);
  const covers = (path: string) => inputs.some((i) => (i.endsWith('/') ? path.startsWith(i) : path === i));
  const files = runGit(['ls-files', '--', 'tools/build-hermes']).split('\n');
  assert.deepEqual(
    files.filter((path) => !covers(path)),
    others,
  );
});

test('each cached Hermes has its key from ci-hermes-inputs.ts', () => {
  const found: string[] = [];
  for (const name of readdirSync(join(github, 'workflows'))) {
    // One job, because the outputs of its steps are read there.
    for (const job of read(`workflows/${name}`).split(/\n(?= {2}[\w-]+:\n)/)) {
      for (const [, key] of job.matchAll(/path: native\/hermes\/artifacts\n +key: (.+)/g)) {
        found.push(name);
        if (key === '${{ needs.plan.outputs.hermes_key }}') continue; // ci-parity-plan.ts
        const step = key === '${{ steps.key.outputs.key }}' ? 'apple' : '\\S.*';
        assert.match(job, new RegExp(`inputs=\\$\\(node tools/ci-hermes-inputs\\.ts ${step}\\)`), `${name}: ${key}`);
        if (step !== 'apple') assert.match(key, /-\$\{\{ steps\.pin\.outputs\.inputs \}\}$/, `${name}: ${key}`);
      }
    }
  }
  assert.deepEqual([...new Set(found)].sort(), ['e2e.yml', 'macos.yml', 'release.yml']);
});

test('each job that builds Hermes sets up Node first, not the one that the runner happens to have', () => {
  const found: string[] = [];
  for (const name of readdirSync(join(github, 'workflows'))) {
    for (const job of read(`workflows/${name}`).split(/\n(?= {2}[\w-]+:\n)/)) {
      const build = job.search(/ build-hermes --platforms |build-hermes\/(?:windows\.ps1 |android\.sh )/);
      if (build < 0) continue;
      found.push(name);
      const node = job.search(/uses: (?:actions\/setup-node@|\.\/\.github\/actions\/node-and-pnpm\n)/);
      assert.ok(node >= 0 && node < build, `${name}: ${job.split('\n', 1)[0]}`);
    }
  }
  assert.deepEqual([...new Set(found)].sort(), ['android-abis.yml', 'e2e.yml', 'macos.yml', 'release.yml']);
});
