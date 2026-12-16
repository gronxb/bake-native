import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import {
  addModules,
  appModules,
  appViewModules,
  buildRegistry,
  classify,
  compareVersions,
  diffModules,
  emptyLock,
  expandHeaders,
  filesFor,
  moduleStatus,
  openRegistry,
  parseIndex,
  parseRequest,
  platformsOf,
  readLock,
  readModuleMeta,
  registryLocation,
  removeModule,
  satisfies,
  sha256,
  specName,
  statusModules,
  upgradeModules,
  verifyModules,
  versionLabel,
  writeLock,
} from '../src/index.ts';

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('registry and module operations', () => {
  test('pure classification, version comparison, range satisfaction, and request parsing', () => {
    assert.deepEqual(classify('Echo.native.ts'), {
      role: 'spec',
      platforms: ['web', 'ios', 'android', 'mac', 'windows'],
    });
    assert.deepEqual(classify('Echo.ios.swift'), { role: 'impl', platforms: ['ios'] });
    assert.deepEqual(classify('EchoTests.swift'), { role: 'test', platforms: ['ios', 'mac'] });
    assert.deepEqual(classify('Echo.portable.ts', 'view'), {
      role: 'impl',
      platforms: ['web', 'ios', 'android', 'mac', 'windows'],
    });
    // A fallback written with renderer elements (JSX) implements the view on every target too.
    assert.deepEqual(classify('markdown.portable.tsx', 'view'), {
      role: 'impl',
      platforms: ['web', 'ios', 'android', 'mac', 'windows'],
    });
    assert.deepEqual(classify('markdown.portable.tsx'), {
      role: 'client',
      platforms: ['web', 'ios', 'android', 'mac', 'windows'],
    });
    assert.deepEqual(
      platformsOf([
        { role: 'impl', platforms: ['android'] },
        { role: 'impl', platforms: ['web'] },
        { role: 'test', platforms: ['ios'] },
      ]),
      ['web', 'android'],
    );
    assert.equal(specName([{ path: 'Echo.native.ts' }]), 'Echo');
    assert.equal(
      filesFor(
        [
          { role: 'impl', platforms: ['ios'] },
          { role: 'spec', platforms: ['web', 'ios'] },
        ],
        ['web'],
      ).length,
      1,
    );

    assert.equal(compareVersions('1.2.3', '1.2.4') < 0, true);
    assert.equal(satisfies('0.7.2', '^0.7.0'), true);
    assert.equal(satisfies('0.8.0', '^0.7.0'), false);
    assert.equal(satisfies('0.7.2-rc.1', '>=0.7.2'), false);
    assert.equal(satisfies('0.7.2-rc.1', '>=0.7.1'), true);
    assert.deepEqual(parseRequest('acme/camera@1.2.3'), { registry: 'acme', name: 'camera', version: '1.2.3' });
    assert.deepEqual(expandHeaders({ Authorization: 'Bearer ${TOKEN}' }, { TOKEN: 'secret' }), {
      Authorization: 'Bearer secret',
    });
    assert.throws(() => expandHeaders({ Authorization: '${MISSING}' }, {}), /MISSING/);
    assert.equal(versionLabel('1.0.0', null), '1.0.0');
    assert.equal(versionLabel('1.0.0', 'abcdef123456'), '1.0.0+dirty.abcdef12');
  });

  test('buildRegistry -> addModules -> status/diff -> upgradeModules -> verifyModules -> removeModule lifecycle', async () => {
    const regRoot = tempDir('bake-codegen-reg-');
    const modSrc = join(regRoot, 'modules/echo');
    mkdirSync(modSrc, { recursive: true });
    writeFileSync(
      join(modSrc, 'module.json'),
      JSON.stringify({ name: 'echo', version: '1.0.0', description: 'Echo module' }),
    );
    writeFileSync(
      join(modSrc, 'Echo.native.ts'),
      "import type { NativeModule } from '@bake-native/core';\nexport interface Echo extends NativeModule { ping(): string; }\n",
    );
    writeFileSync(join(modSrc, 'Echo.web.ts'), 'export const ping = () => "v1";\n');

    const built = buildRegistry(regRoot);
    assert.deepEqual(built.modules, ['echo']);
    assert.deepEqual(buildRegistry(regRoot, { check: true }).stale, []);

    const appRoot = tempDir('bake-codegen-app-');
    const added = await addModules(['echo'], {
      root: appRoot,
      targets: ['web'],
      registry: join(regRoot, 'r'),
    });
    assert.equal(added.added.length, 1);
    assert.equal(readLock(appRoot).modules.echo!.version, '1.0.0');
    assert.equal(moduleStatus(appRoot, 'echo')[0]!.dirty, false);
    assert.deepEqual(verifyModules(appRoot), { errors: [], warnings: [] });

    // Edit local file -> status becomes dirty and diff reports local change
    writeFileSync(join(appRoot, 'native/echo/Echo.web.ts'), 'export const ping = () => "local";\n');
    const st = statusModules('echo', { root: appRoot });
    assert.equal(st.modules[0]!.dirty, true);
    assert.deepEqual(st.modules[0]!.modified, ['Echo.web.ts']);
    const diff = await diffModules('echo', {
      root: appRoot,
      targets: ['web'],
      registry: join(regRoot, 'r'),
    });
    assert.equal(diff.modules[0]!.local.length, 1);

    // Publish 1.1.0 with conflicting edit to Echo.web.ts -> upgrade produces conflict markers & verifyModules fails
    writeFileSync(
      join(modSrc, 'module.json'),
      JSON.stringify({ name: 'echo', version: '1.1.0', description: 'Echo module' }),
    );
    writeFileSync(join(modSrc, 'Echo.web.ts'), 'export const ping = () => "v2";\n');
    buildRegistry(regRoot);

    const upgraded = await upgradeModules('echo', {
      root: appRoot,
      targets: ['web'],
      registry: join(regRoot, 'r'),
    });
    assert.equal(upgraded.conflicts, 1);
    assert.match(readFileSync(join(appRoot, 'native/echo/Echo.web.ts'), 'utf8'), /<<<<<<< local/);
    const verified = verifyModules(appRoot);
    assert.equal(verified.errors.length, 1);
    assert.match(verified.errors[0]!, /merge conflict markers/);

    // Remove requires --force because file is edited
    assert.throws(() => removeModule('echo', { root: appRoot }), /--force/);
    removeModule('echo', { root: appRoot, force: true });
    assert.deepEqual(readLock(appRoot).modules, {});
  });

  test('openRegistry, parseIndex, registryLocation, legacy lock migration, readModuleMeta, and appModules', async () => {
    assert.throws(() => parseIndex(null), /not a registry index/);
    assert.throws(() => parseIndex({ format: 99, modules: {} }), /registry format 99/);
    assert.throws(
      () => parseIndex({ format: 2, modules: { BadName: { latest: '1.0.0', versions: {} } } }),
      /not lowercase letters/,
    );

    // Format-1 registry index + sha256 mismatch detection
    const regDir = tempDir('bake-codegen-reg-v1-');
    const itemObj = {
      format: 1,
      name: 'echo',
      module: 'Echo',
      version: '1.0.0',
      description: 'Echo',
      files: [{ path: 'Echo.web.ts', content: 'export const x = 1;\n', sha256: sha256('export const x = 1;\n') }],
    };
    const itemRaw = JSON.stringify(itemObj);
    mkdirSync(join(regDir, 'echo'), { recursive: true });
    writeFileSync(join(regDir, 'echo/1.0.0.json'), itemRaw);
    writeFileSync(
      join(regDir, 'index.json'),
      JSON.stringify({
        format: 1,
        modules: {
          echo: {
            latest: '1.0.0',
            versions: {
              '1.0.0': {
                sha256: sha256(itemRaw),
                files: [{ path: 'Echo.web.ts', sha256: itemObj.files[0]!.sha256 }],
              },
            },
          },
        },
      }),
    );
    const opened = await openRegistry(regDir);
    const loaded = await opened.item('echo', '1.0.0');
    assert.equal(loaded.module, 'Echo');
    assert.equal(loaded.files[0]!.role, 'impl');

    // Corrupt item file -> fresh openRegistry catches sha256 mismatch
    writeFileSync(join(regDir, 'echo/1.0.0.json'), `${itemRaw} `);
    const reopened = await openRegistry(regDir);
    await assert.rejects(() => reopened.item('echo', '1.0.0'), /does not match its index hash/);

    // registryLocation with env/repo fallback and legacy alias
    const fakeRepo = tempDir('bake-codegen-repo-');
    mkdirSync(join(fakeRepo, 'registry/r'), { recursive: true });
    writeFileSync(join(fakeRepo, 'registry/r/index.json'), '{}');
    assert.equal(registryLocation('bakenative', { repo: fakeRepo }), join(fakeRepo, 'registry/r'));
    assert.equal(
      registryLocation(/* bake-legacy-name */ 'octapus', {
        repo: fakeRepo,
        registries: { bakenative: 'https://example.com/r' },
      }),
      'https://example.com/r',
    );

    // Legacy lock migration -> bake-modules.json and invalid sha256 rejection
    const appDir = tempDir('bake-codegen-lock-');
    const legacyLock = emptyLock();
    legacyLock.modules.echo = {
      registry: /* bake-legacy-name */ 'octapus',
      module: 'Echo',
      version: '1.0.0',
      sha256: sha256('x'),
      files: { 'Echo.web.ts': sha256('y') },
    };
    const legacyLockFile = /* bake-legacy-name */ 'oct-modules.json';
    writeFileSync(join(appDir, legacyLockFile), JSON.stringify(legacyLock));
    assert.equal(readLock(appDir).modules.echo!.version, '1.0.0');
    writeLock(appDir, legacyLock);
    assert.equal(existsSync(join(appDir, 'bake-modules.json')), true);
    assert.equal(existsSync(join(appDir, legacyLockFile)), false);
    assert.equal(readLock(appDir).modules.echo!.registry, 'bakenative');

    writeFileSync(join(appDir, legacyLockFile), JSON.stringify(legacyLock));
    assert.throws(() => readLock(appDir), /Both bake-modules\.json and .* exist/);
    rmSync(join(appDir, legacyLockFile));

    writeFileSync(
      join(appDir, 'bake-modules.json'),
      JSON.stringify({
        format: 1,
        modules: { echo: { registry: 'bake', version: '1.0.0', files: { 'Echo.web.ts': 'not-a-sha' } } },
      }),
    );
    assert.throws(() => readLock(appDir), /not a sha256/);

    // readModuleMeta errors
    const metaDir = tempDir('bake-codegen-meta-');
    assert.throws(() => readModuleMeta(metaDir, 'demo'), /module\.json is missing/);
    writeFileSync(
      join(metaDir, 'module.json'),
      JSON.stringify({ name: 'demo', version: '1.0.0', description: 'Demo', bake: '>=0.7.0', oct: '>=0.7.0' }), // bake-legacy-name
    );
    assert.throws(() => readModuleMeta(metaDir, 'demo'), /remove the legacy oct key/); // bake-legacy-name

    // appModules & appViewModules discovery
    const modApp = tempDir('bake-codegen-discover-');
    mkdirSync(join(modApp, 'native/echo'), { recursive: true });
    writeFileSync(
      join(modApp, 'native/echo/Echo.native.ts'),
      "import type { NativeModule } from '@bake-native/core';\nexport interface Echo extends NativeModule { ping(): void; }\n",
    );
    mkdirSync(join(modApp, 'native/card-view'), { recursive: true });
    writeFileSync(
      join(modApp, 'native/card-view/CardView.native.ts'),
      "import type { NativeView } from '@bake-native/core';\nexport interface CardView extends NativeView { title?: string; }\n",
    );
    const mods = appModules(modApp);
    assert.deepEqual(
      mods.map((m) => [m.name, m.kind]),
      [
        ['card-view', 'view'],
        ['echo', 'module'],
      ],
    );
    assert.deepEqual(
      appViewModules(modApp).map((m) => m.module),
      ['CardView'],
    );
  });
});
