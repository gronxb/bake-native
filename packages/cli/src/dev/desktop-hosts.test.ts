import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { WINDOWS_DESKTOP_INTL_FILE } from '../desktop-intl-build.ts';
import { WINDOWS_DESKTOP_PLUGIN_FILE } from '../desktop-plugin-build.ts';
import {
  type DesktopHostDeps,
  extractMacAppExecutableName,
  isCheckoutStagingPackagedTool,
  macHost,
  needsHermesBridgeDll,
  shouldCopyStagedFile,
  windowsHost,
} from './desktop-hosts.ts';

interface MemFile {
  content: Buffer;
  mtimeMs: number;
}

function createMemoryHostFs(initial: Record<string, { content: string | Buffer; mtimeMs?: number }> = {}) {
  const files = new Map<string, MemFile>();
  const dirs = new Set<string>();
  const copies: [string, string][] = [];
  for (const [p, entry] of Object.entries(initial)) {
    const buf = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    files.set(p, { content: buf, mtimeMs: entry.mtimeMs ?? 1000 });
  }
  const fs: NonNullable<DesktopHostDeps['fs']> = {
    existsSync: (p) => files.has(p) || dirs.has(p),
    mkdirSync: (p) => {
      dirs.add(p);
    },
    readFileUtf8: (p) => {
      const f = files.get(p);
      if (!f) throw new Error(`ENOENT: ${p}`);
      return f.content.toString('utf8');
    },
    readFileBytes: (p) => {
      const f = files.get(p);
      if (!f) throw new Error(`ENOENT: ${p}`);
      return f.content;
    },
    statSync: (p) => {
      const f = files.get(p);
      if (!f) throw new Error(`ENOENT: ${p}`);
      return { size: f.content.length, mtimeMs: f.mtimeMs };
    },
    copyFileSync: (src, dest) => {
      const f = files.get(src);
      if (!f) throw new Error(`ENOENT: ${src}`);
      copies.push([src, dest]);
      files.set(dest, { content: Buffer.from(f.content), mtimeMs: f.mtimeMs });
    },
  };
  return { files, dirs, copies, fs };
}

describe('desktop host pure helpers', () => {
  test('extractMacAppExecutableName reads CFBundleExecutable and falls back to bundle basename', () => {
    const plist = `<dict><key>CFBundleExecutable</key>\n  <string>BakeApp</string></dict>`;
    assert.equal(extractMacAppExecutableName(plist, '/apps/MyApp.app'), 'BakeApp');
    assert.equal(extractMacAppExecutableName('<dict></dict>', '/apps/MyApp.app'), 'MyApp');
    assert.equal(extractMacAppExecutableName(null, '/apps/MyApp.app'), 'MyApp');
  });

  test('needsHermesBridgeDll skips separate bridge DLL only for statically linked hermesvm hosts', () => {
    const staticBridgeImage = Buffer.from('...hermesvm.dll...');
    const dynamicBridgeImage = Buffer.from('...hermesvm.dll...bakenative_hermes.dll...');
    const unknownImage = Buffer.from('opaque');

    assert.equal(needsHermesBridgeDll(staticBridgeImage, 'hermesvm.dll'), true);
    assert.equal(needsHermesBridgeDll(staticBridgeImage, 'bakenative_hermes.dll'), false);
    assert.equal(needsHermesBridgeDll(dynamicBridgeImage, 'bakenative_hermes.dll'), true);
    assert.equal(needsHermesBridgeDll(unknownImage, 'bakenative_hermes.dll'), true);
  });

  test('isCheckoutStagingPackagedTool detects binaries under checkout packages/', () => {
    assert.equal(isCheckoutStagingPackagedTool('/repo/packages/toolchain/bin/app', true, '/repo'), true);
    assert.equal(isCheckoutStagingPackagedTool('/repo/packages/toolchain/bin/app', false, '/repo'), false);
    assert.equal(isCheckoutStagingPackagedTool('/repo/packages-extra/toolchain/bin/app', true, '/repo'), false);
    assert.equal(isCheckoutStagingPackagedTool('/opt/node_modules/toolchain/app', true, '/repo'), false);
  });

  test('shouldCopyStagedFile checks missing dest, size change, and optional newer mtime', () => {
    assert.equal(shouldCopyStagedFile({ size: 10, mtimeMs: 100 }, null), true);
    assert.equal(shouldCopyStagedFile({ size: 10, mtimeMs: 100 }, { size: 10, mtimeMs: 50 }, false), false);
    assert.equal(shouldCopyStagedFile({ size: 12, mtimeMs: 100 }, { size: 10, mtimeMs: 100 }, false), true);
    assert.equal(shouldCopyStagedFile({ size: 10, mtimeMs: 200 }, { size: 10, mtimeMs: 100 }, true), true);
    assert.equal(shouldCopyStagedFile({ size: 10, mtimeMs: 100 }, { size: 10, mtimeMs: 100 }, true), false);
  });
});

describe('macHost in-memory resolution', () => {
  test('resolves explicit .app via Info.plist and throws when explicit host is missing', () => {
    const appDir = '/apps/Demo.app';
    const binPath = join(appDir, 'Contents/MacOS/CustomBin');
    const mem = createMemoryHostFs({
      [join(appDir, 'Contents/Info.plist')]: {
        content: '<plist><dict><key>CFBundleExecutable</key><string>CustomBin</string></dict></plist>',
      },
      [binPath]: { content: 'macho' },
    });

    assert.equal(macHost({ host: appDir }, { env: {}, repoRoot: '/repo', fs: mem.fs }), binPath);
    assert.throws(
      () => macHost({ host: '/apps/Missing.app' }, { env: {}, repoRoot: '/repo', fs: mem.fs }),
      /Mac host executable not found/,
    );
  });

  test('prefers BAKE_MAC_HOST, ignores checkout-staged packaged tool, and reports checkout vs npm errors', () => {
    const repoRoot = '/repo';
    const envHost = '/custom/MacHost';
    const checkoutBin = join(repoRoot, 'native/rust/target/release/bakenative-app');
    const stagingPkgBin = join(repoRoot, 'packages/toolchain-darwin-arm64/bin/bakenative-app');
    const installedPkgBin = '/opt/node_modules/@bake-native/toolchain-darwin-arm64/bin/bakenative-app';

    const memEnv = createMemoryHostFs({
      [envHost]: { content: 'bin' },
      [checkoutBin]: { content: 'bin' },
      [join(repoRoot, 'native/rust/Cargo.toml')]: { content: '[workspace]' },
    });
    assert.equal(
      macHost({}, { env: { BAKE_MAC_HOST: envHost }, repoRoot, fs: memEnv.fs, packagedTool: () => undefined }),
      envHost,
    );

    // In a checkout, a packaged tool located inside repo/packages is ignored as staging.
    const memCheckoutMissing = createMemoryHostFs({
      [join(repoRoot, 'native/rust/Cargo.toml')]: { content: '[workspace]' },
      [stagingPkgBin]: { content: 'bin' },
    });
    assert.throws(
      () => macHost({}, { env: {}, repoRoot, fs: memCheckoutMissing.fs, packagedTool: () => stagingPkgBin }),
      /build bakenative-app/,
    );

    // Outside a checkout, the installed optional dependency binary is selected.
    const memNpm = createMemoryHostFs({
      [installedPkgBin]: { content: 'bin' },
    });
    assert.equal(
      macHost({}, { env: {}, repoRoot, fs: memNpm.fs, packagedTool: () => installedPkgBin }),
      installedPkgBin,
    );

    const memNpmMissing = createMemoryHostFs({});
    assert.throws(
      () => macHost({}, { env: {}, repoRoot, fs: memNpmMissing.fs, packagedTool: () => undefined }),
      /@bake-native\/toolchain-darwin-arm64/,
    );
  });
});

describe('windowsHost in-memory discovery and staging', () => {
  test('stages explicit exe alongside sibling runtime, Hermes, and plugin/Intl DLLs without touching disk', () => {
    const binDir = '/win/bin';
    const root = '/win/project';
    const exe = join(binDir, 'bakenative-app.exe');
    const mem = createMemoryHostFs({
      [exe]: { content: 'MZ...hermesvm.dll...', mtimeMs: 5000 },
      [join(binDir, 'hermesvm.dll')]: { content: 'hermes' },
      [join(binDir, 'vcruntime140.dll')]: { content: 'vcrt' },
      [join(binDir, WINDOWS_DESKTOP_PLUGIN_FILE)]: { content: 'plugin-v1', mtimeMs: 1000 },
      [join(binDir, WINDOWS_DESKTOP_INTL_FILE)]: { content: 'intl-v1', mtimeMs: 1000 },
    });

    const staged = windowsHost({ root, host: exe }, { env: {}, repoRoot: '/repo', fs: mem.fs });
    const stageDir = join(root, '.bake/dev-host');
    assert.equal(staged, join(stageDir, `bakenative-app-${'MZ...hermesvm.dll...'.length}-5000.exe`));
    assert.equal(mem.files.get(join(stageDir, 'hermesvm.dll'))?.content.toString('utf8'), 'hermes');
    assert.equal(mem.files.get(join(stageDir, 'vcruntime140.dll'))?.content.toString('utf8'), 'vcrt');
    assert.equal(mem.files.get(join(stageDir, WINDOWS_DESKTOP_PLUGIN_FILE))?.content.toString('utf8'), 'plugin-v1');
    assert.equal(mem.files.get(join(stageDir, WINDOWS_DESKTOP_INTL_FILE))?.content.toString('utf8'), 'intl-v1');

    // Second call with unchanged files performs zero extra copies.
    const copiesBefore = mem.copies.length;
    windowsHost({ root, host: exe }, { env: {}, repoRoot: '/repo', fs: mem.fs });
    assert.equal(mem.copies.length, copiesBefore);

    // Updating plugin mtime triggers re-copy of the sibling plugin DLL.
    mem.files.set(join(binDir, WINDOWS_DESKTOP_PLUGIN_FILE), { content: Buffer.from('plugin-v2'), mtimeMs: 2000 });
    windowsHost({ root, host: exe }, { env: {}, repoRoot: '/repo', fs: mem.fs });
    assert.equal(mem.files.get(join(stageDir, WINDOWS_DESKTOP_PLUGIN_FILE))?.content.toString('utf8'), 'plugin-v2');
  });

  test('picks newest checkout binary, resolves BAKE_HERMES_ARTIFACTS, and errors when dynamic bridge DLL is missing', () => {
    const repoRoot = '/repo';
    const root = '/win/project';
    const stagedExe = join(repoRoot, 'examples/windows/dist/BakeNative/bakenative-app.exe');
    const cargoExe = join(repoRoot, 'native/rust/target/release/bakenative-app.exe');
    const artifactsDir = '/hermes-cache';

    const mem = createMemoryHostFs({
      [join(repoRoot, 'native/rust/Cargo.toml')]: { content: '[workspace]' },
      [stagedExe]: { content: 'MZ...hermesvm.dll...', mtimeMs: 1000 },
      [cargoExe]: { content: 'MZ...hermesvm.dll...bakenative_hermes.dll...', mtimeMs: 9000 },
      [join(artifactsDir, 'hermesvm.dll')]: { content: 'hermes' },
      [join(artifactsDir, 'bakenative_hermes.dll')]: { content: 'bridge' },
    });

    const selected = windowsHost(
      { root },
      { env: { BAKE_HERMES_ARTIFACTS: artifactsDir }, repoRoot, fs: mem.fs, packagedTool: () => undefined },
    );
    assert.match(selected, /-9000\.exe$/);
    assert.equal(mem.files.get(join(root, '.bake/dev-host/bakenative_hermes.dll'))?.content.toString('utf8'), 'bridge');

    // Removing bakenative_hermes.dll fails because the exe dynamically imports it.
    mem.files.delete(join(artifactsDir, 'bakenative_hermes.dll'));
    assert.throws(
      () =>
        windowsHost(
          { root },
          { env: { BAKE_HERMES_ARTIFACTS: artifactsDir }, repoRoot, fs: mem.fs, packagedTool: () => undefined },
        ),
      /bakenative_hermes\.dll is not next to/,
    );
  });
});
