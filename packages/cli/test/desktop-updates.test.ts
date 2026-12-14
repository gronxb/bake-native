import assert from 'node:assert/strict';
import { test } from 'vitest';
import { bundleRequires, releaseCheck } from '../src/bundle-compat.ts';
import { COMPAT } from '../src/compat.js';
import { buildDesktopPackageManifest, buildDesktopUpdateManifest } from '../src/desktop-updates.ts';

test('buildDesktopPackageManifest produces a BakeNativePackage.json compatible with bake release check', () => {
  const bundleManifest = {
    hostProtocol: COMPAT.hostProtocol,
    batchDigest: COMPAT.batchDigest,
    hermesBytecode: COMPAT.hermes.bytecode,
    requires: bundleRequires({
      events: ['click'],
      style: ['display', 'color'],
      modules: ['Clipboard', 'Linking'],
    }),
  };

  const pkgManifest = buildDesktopPackageManifest({
    id: 'com.example.receipts',
    name: 'Receipts',
    version: '1.2.0',
    target: 'mac',
    arch: 'arm64',
    bundleManifest,
  });

  assert.equal(pkgManifest.format, 2);
  assert.equal(pkgManifest.platform, 'mac');
  assert.equal(pkgManifest.arch, 'arm64');
  assert.deepEqual(pkgManifest.provides.modules, ['Clipboard', 'Linking']);

  // Matching bundle passes OTA compatibility gate.
  const ok = releaseCheck(bundleManifest, pkgManifest);
  assert.equal(ok.ok, true, ok.reasons.join('; '));

  // Bytecode mismatch is caught fail-closed.
  const badBytecode = releaseCheck({ ...bundleManifest, hermesBytecode: COMPAT.hermes.bytecode + 1 }, pkgManifest);
  assert.equal(badBytecode.ok, false);
  assert.match(badBytecode.reasons.join('\n'), /Hermes bytecode/);

  // New native module not present in shipped binary is caught fail-closed.
  const missingModule = releaseCheck(
    {
      ...bundleManifest,
      requires: bundleRequires({
        events: ['click'],
        style: ['display'],
        modules: ['Clipboard', 'Linking', 'Share'],
      }),
    },
    pkgManifest,
  );
  assert.equal(missingModule.ok, false);
  assert.match(missingModule.reasons.join('\n'), /module `Share`/);
});

test('buildDesktopUpdateManifest emits OTA and native installer contracts cleanly', () => {
  const manifest = buildDesktopUpdateManifest({
    appId: 'com.example.receipts',
    name: 'Receipts',
    version: '1.4.2',
    target: 'windows',
    arch: 'x64',
    updates: {
      url: 'https://releases.example.com/receipts',
      channel: 'beta',
      pubKey: 'ed25519:abc123',
      manifest: 'latest-windows.json',
    },
    bundleSha256: 'aaaa',
    manifestSha256: 'bbbb',
    nativeArtifacts: [
      { filePath: '/out/Receipts_1.4.2_x64-setup.exe', format: 'nsis', sha256: 'cccc', size: 12345 },
      { filePath: '/out/Receipts_1.4.2_x64.msix', format: 'msix', sha256: 'dddd', size: 23456 },
    ],
    pubDate: '2026-12-15T00:00:00.000Z',
  });

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.channel, 'beta');
  assert.equal(manifest.pubKey, 'ed25519:abc123');
  assert.equal(manifest.ota.manifestUrl, 'https://releases.example.com/receipts/ota/windows/1.4.2/manifest.json');
  assert.equal(manifest.ota.bundleSha256, 'aaaa');
  assert.equal(manifest.ota.manifestSha256, 'bbbb');
  assert.deepEqual(manifest.native, {
    fileName: 'Receipts_1.4.2_x64-setup.exe',
    format: 'nsis',
    sha256: 'cccc',
    size: 12345,
    url: 'https://releases.example.com/receipts/Receipts_1.4.2_x64-setup.exe',
  });
  assert.equal(manifest.artifacts?.length, 2);
  assert.equal(manifest.artifacts?.[1].format, 'msix');
});
