import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { readPublished, servedIndex, waitingModules } from '../docs/scripts/served-registry.ts';
import { addModules, buildRegistry, compareVersions, readLock, satisfies } from '../packages/codegen/src/index.ts';
import core from '../packages/core/package.json' with { type: 'json' };
import registry from '../registry/r/index.json' with { type: 'json' };

/** What the site serves of `index` with these lines. */
const serve = <I extends Parameters<typeof servedIndex>[0]>(
  index: I,
  bake: string,
  modules: Record<string, string | null>,
) => servedIndex(index, { bake, modules }, (range) => satisfies(bake, range));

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

test('a module version waits until published.json names it', () => {
  const { index } = recorderRegistry(VERSIONS);

  const before = serve<typeof index>(index, '0.12.0', { recorder: '1.1.2' }).modules.recorder;
  assert.equal(before.latest, '1.1.2');
  assert.equal(before.description, 'Recorder 1.1.2');
  assert.deepEqual(Object.keys(before.versions), ['1.1.1', '1.1.2']);

  assert.deepEqual(serve(index, '1.0.0', { recorder: '1.1.3' }), index);
});

test('a range that promises too much does not make a version the latest, and its address stays', () => {
  // As audio 1.1.3: the range says 0.12.0, the code needs the next release, and the site served it.
  const { index } = recorderRegistry([...VERSIONS.slice(0, 2), { version: '1.1.3', bake: '>=0.12.0' }]);
  const { recorder } = serve<typeof index>(index, '0.12.0', { recorder: '1.1.2' }).modules;
  assert.equal(recorder.latest, '1.1.2');
  assert.deepEqual(recorder.versions, index.modules.recorder.versions);
});

test('bake add takes the version the site offers, also in place of a newer one', async () => {
  const { dir, index } = recorderRegistry([...VERSIONS.slice(0, 2), { version: '1.1.3', bake: '>=0.12.0' }]);
  const app = join(dir, 'app');
  mkdirSync(app);
  const add = (request: string, overwrite = false) =>
    addModules([request], {
      root: app,
      targets: ['web'],
      registry: join(dir, 'r'),
      bakeVersion: '0.12.0',
      overwrite,
    });
  const installed = () => readLock(app).modules.recorder!.version;

  await add('recorder');
  assert.equal(installed(), '1.1.3');
  writeFileSync(join(dir, 'r/index.json'), JSON.stringify(serve(index, '0.12.0', { recorder: '1.1.2' })));
  await add('recorder@1.1.3');
  assert.equal(installed(), '1.1.3', 'an installed version can still be read');
  await add('recorder@1.1.2', true);
  assert.equal(installed(), '1.1.2');
  rmSync(app, { recursive: true });
  mkdirSync(app);
  await add('recorder');
  assert.equal(installed(), '1.1.2');
});

test('the build stops at a list that does not fit the modules', () => {
  const { index } = recorderRegistry(VERSIONS);
  assert.throws(() => serve(index, '0.12.0', {}), /has no line for recorder: add "recorder": "<version>"/);
  assert.throws(
    () => serve(index, '0.12.0', { recorder: '1.1.2', player: '1.0.0' }),
    /names player, which is no module/,
  );
  assert.throws(
    () => serve(index, '0.12.0', { recorder: 1 as unknown as string }),
    /names 1 for recorder: write a version like "1\.0\.0", or null/,
  );
  assert.throws(() => serve(index, '0.12.0', { recorder: '1.1.9' }), /recorder@1\.1\.9, which does not exist/);
  assert.throws(
    () => serve(index, '0.12.0', { recorder: '1.1.3' }),
    /recorder@1\.1\.3, which needs BakeNative >=1\.0\.0/,
  );
});

test('a module that waits for a release is left out and named, and none that is offered may depend on it', () => {
  const { index } = recorderRegistry([{ version: '1.0.0', bake: '>=1.0.0' }]);
  assert.throws(() => serve(index, '0.12.0', { recorder: '1.0.0' }), /needs BakeNative >=1\.0\.0/);
  assert.deepEqual(serve(index, '0.12.0', { recorder: null }).modules, {});
  assert.deepEqual(waitingModules(index, { bake: '0.12.0', modules: { recorder: null } }), [
    'recorder@1.0.0 waits: the site offers no version',
  ]);

  const player = {
    latest: '1.0.0',
    description: '',
    versions: { '1.0.0': { description: '', bake: '>=0.0.1', dependencies: ['recorder'] } },
  };
  const both = { modules: { ...index.modules, player } };
  assert.throws(
    () => serve(both, '0.12.0', { recorder: null, player: '1.0.0' }),
    /offers player@1\.0\.0, but not recorder, which it depends on/,
  );
  assert.throws(
    () => serve(both, '0.12.0', { recorder: null, player: null }),
    /says that player waits for a release, but 1\.0\.0 can be used on BakeNative 0\.12\.0: name one that compiles there .*, or raise "bake" in the module\.json of a version that is not merged yet/,
    'null would remove the address of a version that apps may have',
  );
  assert.deepEqual(serve(both, '1.0.0', { recorder: '1.0.0', player: '1.0.0' }), both);
});

test('a newer version without a raised line does not stop the build, and is named', () => {
  const { index } = recorderRegistry(VERSIONS);
  assert.deepEqual(waitingModules(index, { bake: '0.12.0', modules: { recorder: '1.1.2' } }), [
    'recorder@1.1.3 waits: the site offers 1.1.2',
  ]);
  assert.deepEqual(waitingModules(index, { bake: '1.0.0', modules: { recorder: '1.1.3' } }), []);
});

test('the build stops when it cannot tell what is published or needed', () => {
  const good = { bake: '0.12.0', modules: { recorder: '1.0.0' } };
  assert.deepEqual(readPublished(JSON.stringify(good)), good);
  assert.throws(() => readPublished(null), /published\.json is missing: add it/);
  assert.throws(() => readPublished('{'), /published\.json: /);
  for (const text of ['{}', 'null', '{ "bake": "" }', '{ "bake": "latest" }', '{ "bake": 1 }']) {
    assert.throws(() => readPublished(text), /published\.json: "bake" must be a version like 1\.0\.0/, text);
  }
  for (const modules of ['null', '[]', '"1.0.0"']) {
    const text = `{ "bake": "0.12.0", "modules": ${modules} }`;
    assert.throws(() => readPublished(text), /published\.json: "modules" must name a version for each module/, text);
  }
  for (const bake of [undefined, '*']) {
    const recorder = { latest: '1.0.0', description: '', versions: { '1.0.0': { description: '', bake } } };
    assert.throws(
      () => serve({ modules: { recorder } }, '0.12.0', { recorder: '1.0.0' }),
      /recorder@1\.0\.0 does not say which BakeNative it needs/,
    );
  }
});

test('AppInfo 1.1.0 requires the first Bake parser with nullIfMissing', () => {
  const versions = registry.modules['app-info'].versions;
  assert.ok(satisfies('0.14.0', versions['1.0.4'].bake));
  assert.ok(!satisfies('0.14.0', versions['1.1.0'].bake));
  assert.ok(satisfies('0.14.1', versions['1.1.0'].bake));
});

test('published.json has one good line for every official module', () => {
  const text = readFileSync(new URL('../registry/published.json', import.meta.url), 'utf8');
  // JSON.parse keeps the last of two equal keys, so a second line for a module shows only here.
  assert.equal(text, JSON.stringify(JSON.parse(text), null, 2) + '\n', 'one line for each module');
  const published = readPublished(text);
  assert.ok(compareVersions(published.bake, core.version) <= 0, 'registry/published.json is ahead of this checkout');
  const served = serve(registry, published.bake, published.modules);
  const offered = Object.keys(registry.modules).filter((name) => published.modules[name] !== null);
  assert.deepEqual(Object.keys(served.modules), offered);
});
