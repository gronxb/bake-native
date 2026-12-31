import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { hasArchive, hosts, prebuildTag } from './hermes-prebuild.ts';

test('VM changes invalidate only the host that ships that VM, compiler and pin changes invalidate every host', () => {
  const hosts = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'];
  const tags = (changed = '', pin = 'pin', compiler = 'compiler', recipe = 'recipe') =>
    hosts.map((key) => prebuildTag(key, pin, compiler, recipe, (target) => (target === changed ? 'new' : 'old')));
  const base = tags();
  const affected = (next: string[]) => hosts.filter((_, i) => next[i] !== base[i]);
  assert.equal(new Set(base).size, hosts.length);
  assert.deepEqual(affected(tags('apple')), ['darwin-arm64']);
  assert.deepEqual(affected(tags('android')), ['linux-x64']);
  assert.deepEqual(affected(tags('windows')), ['win32-x64']);
  assert.deepEqual(affected(tags('', 'new')), hosts);
  assert.deepEqual(affected(tags('', 'pin', 'new')), hosts);
  assert.deepEqual(affected(tags('', 'pin', 'compiler', 'new')), hosts);
});

test('only a published, complete archive can satisfy a release, and API errors do not trigger builds', async () => {
  const check = (status: number, draft = false, state = 'uploaded') =>
    hasArchive('tag', async () => Response.json({ draft, assets: [{ name: 'hermes.tar.gz', state }] }, { status }));
  assert.equal(await check(200), true);
  assert.equal(await check(200, true), false);
  assert.equal(await check(200, false, 'open'), false);
  assert.equal(await check(404), false);
  await assert.rejects(check(403), /HTTP 403/);
});

test('every release host has a Hermes producer and the npm release never compiles Hermes', () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  assert.deepEqual(
    Object.keys(hosts).sort(),
    Object.keys(JSON.parse(read('packages/core/compat.json')).toolchain).sort(),
  );
  assert.doesNotMatch(read('.github/workflows/release.yml'), /tools\/build-hermes/);
});
