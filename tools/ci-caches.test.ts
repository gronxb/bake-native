// Only main saves caches. A cache saved by a pull request or another branch can be read there only, and it
// pushes main's out of the repository's 10 GB.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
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
