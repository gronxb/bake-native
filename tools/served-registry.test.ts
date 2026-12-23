import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { publishedVersion, servedIndex } from '../docs/scripts/served-registry.ts';
import { addModules, buildRegistry, compareVersions, readLock, satisfies } from '../packages/codegen/src/index.ts';
import core from '../packages/core/package.json' with { type: 'json' };
import published from '../registry/published.json' with { type: 'json' };
import registry from '../registry/r/index.json' with { type: 'json' };

const at = (bake: string) => (range: string) => satisfies(bake, range);

/** The real registry build, with one `recorder` version after the other. */
function recorderRegistry(versions: { version: string; bake: string; dependencies?: string[] }[]) {
  const dir = mkdtempSync(join(tmpdir(), 'served-registry-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put('modules/recorder/Recorder.native.ts', 'export interface Recorder {}\n');
  put('modules/recorder/Recorder.web.ts', '\n');
  for (const meta of versions) {
    put(
      'modules/recorder/module.json',
      JSON.stringify({ name: 'recorder', description: `Recorder ${meta.version}`, ...meta }),
    );
    buildRegistry(dir);
  }
  return { dir, put, index: JSON.parse(readFileSync(join(dir, 'r/index.json'), 'utf8')) };
}

const VERSIONS = [
  { version: '1.1.1', bake: '>=0.0.1' },
  { version: '1.1.2', bake: '>=0.0.1' },
  { version: '1.1.3', bake: '>=1.0.0' },
];

test('a module version waits until the BakeNative it needs is on npm', () => {
  const { index } = recorderRegistry(VERSIONS);

  const before = servedIndex<typeof index>(index, at('0.12.0')).modules.recorder;
  assert.equal(before.latest, '1.1.2');
  assert.equal(before.description, 'Recorder 1.1.2');
  assert.deepEqual(Object.keys(before.versions), ['1.1.1', '1.1.2']);

  assert.deepEqual(servedIndex(index, at('1.0.0')), index, 'the release raises only the published version');
});

test('bake add on the published version installs what the site serves', async () => {
  const { dir, index } = recorderRegistry(VERSIONS);
  const app = join(dir, 'app');
  mkdirSync(app);
  const add = () =>
    addModules(['recorder'], { root: app, targets: ['web'], registry: join(dir, 'r'), bakeVersion: '0.12.0' });

  await assert.rejects(add(), /recorder@1\.1\.3 needs bake >=1\.0\.0/);
  writeFileSync(join(dir, 'r/index.json'), JSON.stringify(servedIndex(index, at('0.12.0'))));
  await add();
  assert.equal(readLock(app).modules.recorder!.version, '1.1.2');
});

test('a module with no usable version is not served, and none may depend on it', () => {
  const { index } = recorderRegistry([{ version: '1.0.0', bake: '>=1.0.0' }]);
  assert.deepEqual(servedIndex(index, at('0.12.0')).modules, {});

  const player = {
    latest: '1.0.0',
    description: '',
    versions: { '1.0.0': { description: '', bake: '>=0.0.1', dependencies: ['recorder'] } },
  };
  const both = { modules: { ...index.modules, player } };
  assert.throws(() => servedIndex(both, at('0.12.0')), /player@1\.0\.0 is served, but no version of recorder/);
  assert.deepEqual(servedIndex(both, at('1.0.0')), both);
});

test('the build stops when it cannot tell what is published or needed', () => {
  assert.equal(publishedVersion('{ "bake": "0.12.0" }'), '0.12.0');
  assert.throws(() => publishedVersion(null), /published\.json is missing: add it/);
  assert.throws(() => publishedVersion('{'), /published\.json: /);
  for (const text of ['{}', 'null', '{ "bake": "" }', '{ "bake": "latest" }', '{ "bake": 1 }']) {
    assert.throws(() => publishedVersion(text), /published\.json: "bake" must be a version like 1\.0\.0/, text);
  }
  for (const bake of [undefined, '*']) {
    const recorder = { latest: '1.0.0', description: '', versions: { '1.0.0': { description: '', bake } } };
    assert.throws(
      () => servedIndex({ modules: { recorder } }, at('0.12.0')),
      /recorder@1\.0\.0 does not say which BakeNative it needs/,
    );
  }
});

test('every official module has a version for the published BakeNative', () => {
  assert.ok(compareVersions(published.bake, core.version) <= 0, 'registry/published.json is ahead of this checkout');
  const served = servedIndex(registry, at(published.bake));
  assert.deepEqual(Object.keys(served.modules), Object.keys(registry.modules));
});
