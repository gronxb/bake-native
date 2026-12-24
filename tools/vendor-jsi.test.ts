import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { gitBlob, jsiVersionHeader, repositoryJsiIssues, vendoredJsiIssues } from './vendor-jsi.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const commit = 'a'.repeat(40);
const jsi = Buffer.from('// jsi\n');
const copy = {
  commit,
  upstream: { repository: '', commit, files: { 'jsi/jsi.h': { path: 'API/jsi/jsi/jsi.h', blob: gitBlob(jsi) } } },
  names: ['upstream.json', 'jsi/jsi.h'],
  header: jsiVersionHeader(commit),
  read: () => jsi as Buffer | null,
};

test('the JSI files of bake-native are the ones of the pinned Hermes commit', () => {
  assert.deepEqual(repositoryJsiIssues(repo), []);
});

test('a file id is the one git gives', () => {
  assert.equal(gitBlob(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('a moved pin, an edited, a missing and an extra file are each reported', () => {
  assert.deepEqual(vendoredJsiIssues(copy), []);
  const issues = (change: Partial<typeof copy>) => vendoredJsiIssues({ ...copy, ...change }).join('\n');
  const moved = issues({ commit: 'b'.repeat(40) });
  assert.match(moved, /is the JSI of Hermes a{40}; compat\.json pins b{40}/);
  assert.match(moved, /bake_jsi_version\.h does not name JSI b{12}/);
  assert.match(
    issues({ read: () => Buffer.from('// jsi, edited\n') }),
    /jsi\/jsi\.h differs from Hermes a{40}: do not/,
  );
  assert.match(issues({ read: () => null }), /jsi\/jsi\.h is missing/);
  assert.match(issues({ names: ['jsi/jsi.h', 'jsi/JSIDynamic.h'] }), /JSIDynamic\.h is not a file of the copy/);
});

test('bake-native packs the JSI files and the wrapper, and @bake-native/core and the compiler do not', () => {
  const files = (name: string): string[] =>
    JSON.parse(readFileSync(join(repo, 'packages', name, 'package.json'), 'utf8')).files;
  assert.ok(files('cli').includes('vendor') && files('cli').includes('native'));
  for (const name of ['core', 'compiler'])
    assert.ok(!files(name).includes('vendor') && !files(name).includes('native'));
});
