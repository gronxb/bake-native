import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import {
  DEFAULT_WINDOWS_TIMESTAMP_URL,
  expandWindowsSignCommand,
  generateAppxManifestXml,
  isValidMsixIdentityName,
  isValidMsixPublisher,
  macAppEntitlements,
  macCodesignArgs,
  macNestedSignTargets,
  macNotarytoolSubmitArgs,
  macStaplerArgs,
  redactSigningArgs,
  renderDefaultMacEntitlementsPlist,
  resolveMacNotarizeAuth,
  resolveMacSigningPlan,
  resolveWindowsSigningPlan,
  windowsMakeAppxArgs,
  windowsSigntoolArgs,
} from '../src/desktop-signing.ts';

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('resolveMacSigningPlan handles ad-hoc default, Developer ID config/env, and fail-closed notarization rules', () => {
  const adHoc = resolveMacSigningPlan({ env: {} });
  assert.deepEqual(adHoc, {
    identity: '-',
    adHoc: true,
    hardenedRuntime: false,
    timestamp: false,
  });

  const fromEnv = resolveMacSigningPlan({
    env: { BAKE_MAC_SIGN_IDENTITY: 'Developer ID Application: Acme Inc (ABC1234567)' },
  });
  assert.equal(fromEnv.adHoc, false);
  assert.equal(fromEnv.hardenedRuntime, true);
  assert.equal(fromEnv.timestamp, true);
  assert.equal(fromEnv.identity, 'Developer ID Application: Acme Inc (ABC1234567)');

  // Explicit signing without identity fails closed.
  assert.throws(
    () =>
      resolveMacSigningPlan({
        signing: { hardenedRuntime: true, timestamp: true },
        env: {},
      }),
    /requires a signing identity/,
  );

  // Notarization with ad-hoc identity fails closed.
  assert.throws(
    () =>
      resolveMacSigningPlan({
        signing: { identity: '-', hardenedRuntime: true, timestamp: true },
        notarize: { keychainProfile: 'my-profile', passwordEnv: 'BAKE_APPLE_PASSWORD' },
        env: {},
      }),
    /cannot be used with ad-hoc signing/,
  );

  // Notarization without hardened runtime fails closed.
  assert.throws(
    () =>
      resolveMacSigningPlan({
        signing: { identity: 'Developer ID Application: Acme', hardenedRuntime: false, timestamp: true },
        notarize: { keychainProfile: 'my-profile', passwordEnv: 'BAKE_APPLE_PASSWORD' },
        env: {},
      }),
    /requires Hardened Runtime/,
  );

  // Notarization without timestamp fails closed.
  assert.throws(
    () =>
      resolveMacSigningPlan({
        signing: { identity: 'Developer ID Application: Acme', hardenedRuntime: true, timestamp: false },
        notarize: { keychainProfile: 'my-profile', passwordEnv: 'BAKE_APPLE_PASSWORD' },
        env: {},
      }),
    /requires a secure timestamp/,
  );
});

test('audio input requires a purpose and preserves the default hardened runtime grants', () => {
  assert.equal(macAppEntitlements(), renderDefaultMacEntitlementsPlist());
  assert.ok(!macAppEntitlements().includes('com.apple.security.device.audio-input'));
  const recording = macAppEntitlements('Record a message');
  assert.ok(recording.includes('com.apple.security.device.audio-input'));
  assert.ok(recording.includes('com.apple.security.cs.allow-jit'));
});

test('macCodesignArgs, macNestedSignTargets, and renderDefaultMacEntitlementsPlist assemble Apple distribution args', () => {
  const adHocPlan = resolveMacSigningPlan({ env: {} });
  assert.deepEqual(macCodesignArgs({ targetPath: '/tmp/App.app', plan: adHocPlan, deep: true }), [
    '--force',
    '--deep',
    '--sign',
    '-',
    '/tmp/App.app',
  ]);

  const devIdPlan = resolveMacSigningPlan({
    signing: {
      identity: 'Developer ID Application: Acme (TEAM123456)',
      entitlements: '/app/macos/entitlements.plist',
      hardenedRuntime: true,
      timestamp: true,
    },
    env: {},
  });
  // Inside-out signing: no --deep for Developer ID.
  assert.deepEqual(macCodesignArgs({ targetPath: '/tmp/App.app', plan: devIdPlan, includeEntitlements: true }), [
    '--force',
    '--options',
    'runtime',
    '--timestamp',
    '--entitlements',
    '/app/macos/entitlements.plist',
    '--sign',
    'Developer ID Application: Acme (TEAM123456)',
    '/tmp/App.app',
  ]);
  // Nested framework signing omits outer app entitlements.
  assert.deepEqual(macCodesignArgs({ targetPath: '/tmp/App.app/Contents/Frameworks/hermesvm.framework', plan: devIdPlan }), [
    '--force',
    '--options',
    'runtime',
    '--timestamp',
    '--sign',
    'Developer ID Application: Acme (TEAM123456)',
    '/tmp/App.app/Contents/Frameworks/hermesvm.framework',
  ]);

  const plist = renderDefaultMacEntitlementsPlist();
  assert.match(plist, /<key>com\.apple\.security\.cs\.allow-jit<\/key>\s*<true\/>/);
  assert.match(plist, /<key>com\.apple\.security\.network\.client<\/key>\s*<true\/>/);

  const appDir = tempDir('bake-mac-nested-');
  const fwDir = join(appDir, 'Contents/Frameworks');
  mkdirSync(join(fwDir, 'hermesvm.framework'), { recursive: true });
  writeFileSync(join(fwDir, 'libextra.dylib'), 'macho');
  writeFileSync(join(fwDir, 'README.txt'), 'ignore');
  assert.deepEqual(macNestedSignTargets(appDir), [
    join(fwDir, 'hermesvm.framework'),
    join(fwDir, 'libextra.dylib'),
  ]);
});

test('resolveMacNotarizeAuth, macNotarytoolSubmitArgs, and macStaplerArgs support all three Apple auth modes', () => {
  const keychain = resolveMacNotarizeAuth({ keychainProfile: 'acme-notary', passwordEnv: 'BAKE_APPLE_PASSWORD' }, {});
  assert.deepEqual(macNotarytoolSubmitArgs('/tmp/App.dmg', keychain), [
    'notarytool',
    'submit',
    '/tmp/App.dmg',
    '--wait',
    '--keychain-profile',
    'acme-notary',
  ]);

  const appleId = resolveMacNotarizeAuth(
    { appleId: 'dev@acme.com', teamId: 'TEAM123456', passwordEnv: 'MY_APPLE_PW' },
    { MY_APPLE_PW: 'abcd-efgh' },
  );
  const appleIdArgs = macNotarytoolSubmitArgs('/tmp/App.dmg', appleId);
  assert.deepEqual(appleIdArgs, [
    'notarytool',
    'submit',
    '/tmp/App.dmg',
    '--wait',
    '--apple-id',
    'dev@acme.com',
    '--team-id',
    'TEAM123456',
    '--password',
    'abcd-efgh',
  ]);
  assert.deepEqual(redactSigningArgs(appleIdArgs).slice(-2), ['--password', '***']);

  const apiKey = resolveMacNotarizeAuth(
    { apiKey: '/keys/AuthKey.p8', apiKeyId: 'KEY123', apiIssuer: '00000000-0000-0000-0000-000000000000', passwordEnv: 'BAKE_APPLE_PASSWORD' },
    {},
  );
  assert.deepEqual(macNotarytoolSubmitArgs('/tmp/App.zip', apiKey), [
    'notarytool',
    'submit',
    '/tmp/App.zip',
    '--wait',
    '--key',
    '/keys/AuthKey.p8',
    '--key-id',
    'KEY123',
    '--issuer',
    '00000000-0000-0000-0000-000000000000',
  ]);

  assert.deepEqual(macStaplerArgs('/tmp/App.dmg'), ['stapler', 'staple', '/tmp/App.dmg']);
  assert.deepEqual(macStaplerArgs('/tmp/App.dmg', 'validate'), ['stapler', 'validate', '/tmp/App.dmg']);

  assert.throws(
    () => resolveMacNotarizeAuth({ appleId: 'dev@acme.com', passwordEnv: 'BAKE_APPLE_PASSWORD' }, {}),
    /missing: teamId.*BAKE_APPLE_PASSWORD/,
  );
  assert.throws(
    () => resolveMacNotarizeAuth({ passwordEnv: 'BAKE_APPLE_PASSWORD' }, {}),
    /notarization requires credentials/,
  );
});

test('Windows Authenticode signing resolves PFX, thumbprint, subject, custom signCommand, and redacts passwords', () => {
  const pfxPlan = resolveWindowsSigningPlan(
    {
      certificateFile: 'C:\\certs\\app.pfx',
      certificatePasswordEnv: 'WIN_CERT_PASS',
      digestAlgorithm: 'sha256',
      timestampUrl: DEFAULT_WINDOWS_TIMESTAMP_URL,
      description: 'Receipts',
    },
    { WIN_CERT_PASS: 's3cr3t' },
  );
  assert.equal(pfxPlan.mode, 'signtool');
  const pfxArgs = windowsSigntoolArgs('C:\\out\\Receipts.exe', pfxPlan);
  assert.deepEqual(pfxArgs, [
    'sign',
    '/fd',
    'sha256',
    '/f',
    'C:\\certs\\app.pfx',
    '/p',
    's3cr3t',
    '/tr',
    DEFAULT_WINDOWS_TIMESTAMP_URL,
    '/td',
    'sha256',
    '/d',
    'Receipts',
    'C:\\out\\Receipts.exe',
  ]);
  assert.ok(!redactSigningArgs(pfxArgs).includes('s3cr3t'));
  assert.ok(redactSigningArgs(pfxArgs).includes('***'));

  const sha1Plan = resolveWindowsSigningPlan(
    {
      certificatePasswordEnv: 'BAKE_WINDOWS_CERT_PASSWORD',
      certificateSha1: '0123456789abcdef0123456789abcdef01234567',
      digestAlgorithm: 'sha384',
    },
    {},
  );
  assert.equal(sha1Plan.mode, 'signtool');
  assert.deepEqual(windowsSigntoolArgs('C:\\out\\setup.exe', sha1Plan), [
    'sign',
    '/fd',
    'sha384',
    '/sha1',
    '0123456789abcdef0123456789abcdef01234567',
    'C:\\out\\setup.exe',
  ]);

  const customPlan = resolveWindowsSigningPlan(
    {
      certificatePasswordEnv: 'BAKE_WINDOWS_CERT_PASSWORD',
      digestAlgorithm: 'sha256',
      signCommand: ['azuresigntool', 'sign', '-du', 'https://acme.com', '{file}'],
    },
    {},
  );
  assert.equal(customPlan.mode, 'custom');
  assert.deepEqual(expandWindowsSignCommand(customPlan.command, 'C:\\out\\app.msix'), {
    cmd: 'azuresigntool',
    args: ['sign', '-du', 'https://acme.com', 'C:\\out\\app.msix'],
  });

  // Fail closed when no certificate source is provided.
  assert.throws(
    () =>
      resolveWindowsSigningPlan(
        { certificatePasswordEnv: 'BAKE_WINDOWS_CERT_PASSWORD', digestAlgorithm: 'sha256' },
        {},
      ),
    /requires a certificate source/,
  );
});

test('Windows MSIX publisher validation, AppxManifest.xml generation, and makeappx args', () => {
  assert.equal(isValidMsixPublisher('CN=Example Studio, O=Example LLC, C=US'), true);
  assert.equal(isValidMsixPublisher('Example Studio'), false);
  assert.equal(isValidMsixIdentityName('com.example.receipts'), true);
  assert.equal(isValidMsixIdentityName('a'), false);

  const manifest = generateAppxManifestXml({
    identityName: 'com.example.receipts',
    publisher: 'CN=Example Studio',
    publisherDisplayName: 'Example Studio',
    version: '1.2.3',
    displayName: 'Receipts & Notes',
    executable: 'Receipts.exe',
  });
  assert.match(manifest, /Name="com\.example\.receipts"/);
  assert.match(manifest, /Publisher="CN=Example Studio"/);
  assert.match(manifest, /Version="1\.2\.3\.0"/);
  assert.match(manifest, /ProcessorArchitecture="x64"/);
  assert.match(manifest, /<DisplayName>Receipts &amp; Notes<\/DisplayName>/);
  assert.match(manifest, /Executable="Receipts\.exe"/);
  assert.match(manifest, /<rescap:Capability Name="runFullTrust" \/>/);

  assert.deepEqual(windowsMakeAppxArgs({ stageDir: 'C:\\stage', outMsix: 'C:\\out\\Receipts.msix' }), [
    'pack',
    '/d',
    'C:\\stage',
    '/p',
    'C:\\out\\Receipts.msix',
    '/o',
  ]);
});
