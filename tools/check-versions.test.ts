import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { beyondZero, versionIssues } from './check-versions.ts';
import { APPLE_SLICES, appleFiles, packageFiles, verifyAppleRuntime, zipEntries } from './release/stage-toolchain.ts';

test('the version table agrees with the runtime, the hosts, the Hermes pin and the packages', () => {
  assert.deepEqual(versionIssues(), []);
});

test('a release tag must name the table version', () => {
  assert.match(versionIssues({ tag: 'v999.0.0' }).join('\n'), /release tag v999\.0\.0/);
});

test('a version from 1.0.0 on is refused', () => {
  for (const version of ['0.12.0', '0.13.0', '0.100.2', '0.13.0-rc.1'])
    assert.deepEqual(beyondZero('core', version), []);
  for (const version of ['1.0.0', '1.0.0-rc.1', '10.2.0'])
    assert.deepEqual(beyondZero('core', version), [
      `core is ${version}: BakeNative stays on 0.x, so use a minor version`,
    ]);
});

/** A zip of stored files: [name, Buffer][] (what the staged-runtime check reads, on any host). */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(n.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    central.push(entry, n);
    offset += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

test("the Apple runtime of a toolchain package: its files, and a staged one must be this table's", (t) => {
  const compat = JSON.parse(readFileSync(new URL('../packages/core/compat.json', import.meta.url), 'utf8'));
  assert.deepEqual(appleFiles('darwin-arm64'), ['BakeNative.xcframework.zip', 'runtime.json']);
  assert.deepEqual(appleFiles('linux-x64'), []);
  assert.deepEqual(packageFiles('linux-x64'), ['THIRD_PARTY_NOTICES.txt', 'bin']);
  assert.deepEqual(packageFiles('darwin-arm64'), ['THIRD_PARTY_NOTICES.txt', 'bin', 'apple']);
  assert.deepEqual(
    JSON.parse(readFileSync(new URL('../packages/toolchain-darwin-arm64/package.json', import.meta.url), 'utf8')).files,
    packageFiles('darwin-arm64'),
  );

  const dir = mkdtempSync(join(tmpdir(), 'bake-apple-runtime-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const macho = (cpu) => {
    const b = Buffer.alloc(32);
    b.writeUInt32LE(0xfeedfacf, 0);
    b.writeUInt32LE(cpu, 4);
    return b;
  };
  const triple = {
    'ios-arm64': 'arm64-apple-ios',
    'ios-arm64-simulator': 'arm64-apple-ios-simulator',
    'macos-arm64': 'arm64-apple-macos',
  };
  const notices = (names) => Buffer.from(JSON.stringify({ format: 1, components: names.map((name) => ({ name })) }));
  const runtimeNames = ['BakeNative', 'Hermes JavaScript engine (with JSI)', 'Rust standard library'];
  const stage = ({
    table = compat,
    cpu = 0x0100000c,
    version = table['@bake-native/core'].split('-')[0],
    build = version.replace(/^0(?=\.)/, '1'),
    skip,
    stamp = {},
    listed = runtimeNames,
    noNotices,
  }: Record<string, any> = {}) => {
    const files = [['BakeNative.xcframework/Info.plist', Buffer.from('<plist/>')]];
    for (const [slice, module] of Object.entries(APPLE_SLICES)) {
      if (slice === skip) continue;
      const mac = slice.startsWith('macos');
      const at = `BakeNative.xcframework/${slice}/${module}.framework/${mac ? 'Versions/A/' : ''}`;
      files.push(
        [`${at}${module}`, macho(cpu)],
        [
          `${at}${mac ? 'Resources/' : ''}Info.plist`,
          Buffer.from(
            `<key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleVersion</key><string>${build}</string>`,
          ),
        ],
        [
          `${at}Modules/${module}.swiftmodule/${triple[slice]}.swiftinterface`,
          Buffer.from('// swift-interface-format-version: 1.0'),
        ],
      );
      if (slice !== noNotices)
        files.push(
          [`${at}${mac ? 'Resources/' : ''}THIRD_PARTY_NOTICES.txt`, Buffer.from('THIRD-PARTY NOTICES')],
          [`${at}${mac ? 'Resources/' : ''}THIRD_PARTY_NOTICES.json`, notices(listed)],
        );
    }
    const archive = zip(files);
    writeFileSync(join(dir, 'BakeNative.xcframework.zip'), archive);
    writeFileSync(
      join(dir, 'runtime.json'),
      JSON.stringify({
        '@bake-native/core': table['@bake-native/core'],
        runtime: table.runtime,
        hostProtocol: compat.hostProtocol,
        hermes: compat.hermes,
        schemaDigest: compat.schemaDigest,
        batchDigest: compat.batchDigest,
        archive: 'BakeNative.xcframework.zip',
        sha256: createHash('sha256').update(archive).digest('hex'),
        slices: APPLE_SLICES,
        ...stamp,
      }),
    );
    return verifyAppleRuntime('pkg', dir, appleFiles('darwin-arm64'), table);
  };
  assert.deepEqual(stage(), []);
  const prerelease = {
    ...compat,
    '@bake-native/core': '0.1.0-rc.2',
    runtime: { version: '0.1.0-rc.2', series: '0.1' },
  };
  assert.deepEqual(stage({ table: prerelease, version: '0.1.0', build: '1.1.0' }), []);
  assert.match(
    stage({ table: prerelease, version: '0.1.0-rc.2' }).join('\n'),
    /CFBundleShortVersionString 0\.1\.0-rc\.2, expected 0\.1\.0/,
  );
  assert.match(stage({ table: prerelease, build: '0.1.0' }).join('\n'), /CFBundleVersion 0\.1\.0, expected 1\.1\.0/);
  assert.match(
    stage({ table: prerelease, stamp: { '@bake-native/core': '0.1.0-rc.1' } }).join('\n'),
    /runtime\.json says @bake-native\/core "0\.1\.0-rc\.1", compat\.json "0\.1\.0-rc\.2"/,
  );

  assert.equal(
    zipEntries(readFileSync(join(dir, 'BakeNative.xcframework.zip')))
      .get('BakeNative.xcframework/Info.plist')()
      .toString(),
    '<plist/>',
  );
  assert.match(
    stage({ stamp: { '@bake-native/core': '9.9.9' } }).join('\n'),
    /runtime\.json says @bake-native\/core "9\.9\.9", compat\.json /,
  );
  assert.match(stage({ stamp: { schemaDigest: '0x0' } }).join('\n'), /says schemaDigest "0x0"/);
  assert.match(stage({ stamp: { sha256: '00' } }).join('\n'), /has SHA-256 [0-9a-f]{64}, apple\/runtime\.json says 00/);
  assert.match(
    stage({ version: '9.9.9' }).join('\n'),
    /the ios-arm64 BakeNativeKit\.framework has CFBundleShortVersionString 9\.9\.9, expected /,
  );
  assert.match(
    stage({ cpu: 0x01000007 }).join('\n'),
    /the ios-arm64 BakeNativeKit is a mach-o x64 binary, not Mach-O arm64/,
  );
  assert.match(
    stage({ skip: 'ios-arm64-simulator' }).join('\n'),
    /has no ios-arm64-simulator BakeNativeKit\.framework/,
  );
  // Every framework carries the third-party notices of what it links.
  assert.match(
    stage({ noNotices: 'ios-arm64' }).join('\n'),
    /the ios-arm64 BakeNativeKit\.framework has no THIRD_PARTY_NOTICES\.txt/,
  );
  assert.match(
    stage({ listed: ['BakeNative', 'Rust standard library'] }).join('\n'),
    /THIRD_PARTY_NOTICES\.json does not list Hermes JavaScript engine/,
  );
  writeFileSync(join(dir, 'BakeNative.xcframework.zip'), 'not a zip');
  assert.match(
    verifyAppleRuntime('pkg', dir, appleFiles('darwin-arm64')).join('\n'),
    /BakeNative\.xcframework\.zip is not a zip archive/,
  );
});
