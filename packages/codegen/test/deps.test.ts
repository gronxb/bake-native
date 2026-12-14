import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import {
  NativeDepsError,
  declaredPaths,
  depsFile,
  mergeNativeDeps,
  nativeDepComponents,
  nativeDepLibraries,
  packageDepIssues,
  packageIdentity,
  readNativeDeps,
  unitPath,
  unpinnedPackages,
} from '../src/index.ts';

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('native dependencies', () => {
  test('pure helpers: depsFile, packageIdentity, unitPath', () => {
    assert.equal(depsFile('/app/native/foo/Foo.native.ts'), '/app/native/foo/Foo.native.json');
    assert.equal(packageIdentity('https://github.com/apple/swift-collections.git'), 'swift-collections');
    const dir = tempDir('bake-codegen-deps-');
    const sub = join(dir, 'a/b');
    assert.equal(unitPath(sub, join(dir, 'c/lib')), '../../c/lib');
  });

  test('readNativeDeps validates Apple, Android, and Windows manifests and rejects bad entries', () => {
    const root = tempDir('bake-codegen-deps-');
    const modDir = join(root, 'native/pay');
    mkdirSync(join(modDir, 'frameworks/Core.xcframework'), { recursive: true });
    mkdirSync(join(modDir, 'jni'), { recursive: true });
    mkdirSync(join(modDir, 'extra-kt'), { recursive: true });
    writeFileSync(join(modDir, 'LICENSE.txt'), 'MIT text');
    const specFile = join(modDir, 'Pay.native.ts');
    writeFileSync(
      depsFile(specFile),
      JSON.stringify({
        apple: {
          packages: [
            {
              url: 'https://github.com/apple/swift-collections.git',
              from: '1.1.0',
              products: ['Collections'],
              license: 'Apache-2.0',
            },
          ],
          binaryTargets: [
            { name: 'Core', path: 'frameworks/Core.xcframework', license: 'MIT', licenseFile: 'LICENSE.txt' },
          ],
          frameworks: ['StoreKit'],
        },
        android: {
          maven: [{ coordinate: 'com.example:sdk:1.2.3@aar', license: 'Apache-2.0' }],
          jniLibs: { name: 'core-jni', path: 'jni', license: 'MIT' },
          sources: ['extra-kt'],
        },
        windows: {
          crates: {
            serde_json: { version: '1.0.140', features: ['raw_value'], license: 'MIT' },
          },
        },
      }),
    );

    const parsed = readNativeDeps(root, specFile)!;
    assert.equal(parsed.apple.packages[0]!.identity, 'swift-collections');
    assert.equal(parsed.apple.binaryTargets[0]!.licenseText, 'MIT text');
    assert.equal(parsed.android.maven[0]!.key, 'com.example:sdk');
    assert.equal(parsed.windows.crates[0]!.version, '1.0.140');
    assert.deepEqual(declaredPaths(modDir, 'Pay'), ['frameworks/Core.xcframework', 'jni', 'extra-kt']);

    // Registry mode refuses local binary paths
    assert.throws(
      () => readNativeDeps(root, specFile, { registry: true }),
      (err: unknown) => err instanceof NativeDepsError && err.findings.some((f) => /registry item holds text only/.test(f.message)),
    );

    // unpinnedPackages checks Package.resolved for `from` ranges
    const mergedApple = mergeNativeDeps([parsed], 'apple');
    const missingPin = unpinnedPackages(root, mergedApple, '.bake/native/ios');
    assert.equal(missingPin.length, 1);
    writeFileSync(
      join(root, 'Package.resolved'),
      JSON.stringify({ pins: [{ identity: 'swift-collections', state: { version: '1.1.4' } }] }),
    );
    assert.deepEqual(unpinnedPackages(root, mergedApple, '.bake/native/ios'), []);

    // Libraries, packageDepIssues, and notices components
    const libs = nativeDepLibraries(mergedApple, 'apple');
    assert.equal(libs.length, 2);
    const issues = packageDepIssues(
      libs,
      [{ name: 'swift-collections', version: '>=1.0.0', mode: 'shared' }],
      () => true,
    );
    assert.equal(issues.length, 1);
    assert.match(issues[0]!.message, /Core is not in package\.json/);
    assert.equal(nativeDepComponents(libs, 'ios').length, 2);
  });

  test('mergeNativeDeps unions products and rejects conflicting versions', () => {
    const root = tempDir('bake-codegen-merge-');
    const aDir = join(root, 'native/a');
    const bDir = join(root, 'native/b');
    mkdirSync(aDir, { recursive: true });
    mkdirSync(bDir, { recursive: true });
    writeFileSync(
      join(aDir, 'A.native.json'),
      JSON.stringify({
        apple: {
          packages: [{ url: 'https://github.com/org/lib.git', exact: '1.0.0', products: ['P1'], license: 'MIT' }],
        },
        android: { maven: [{ coordinate: 'com.x:lib:1.0.0', license: 'MIT' }] },
      }),
    );
    writeFileSync(
      join(bDir, 'B.native.json'),
      JSON.stringify({
        apple: {
          packages: [{ url: 'https://github.com/org/lib.git', exact: '1.0.0', products: ['P2'], license: 'MIT' }],
        },
        android: { maven: [{ coordinate: 'com.x:lib:2.0.0', license: 'MIT' }] },
      }),
    );
    const a = readNativeDeps(root, join(aDir, 'A.native.ts'));
    const b = readNativeDeps(root, join(bDir, 'B.native.ts'));
    const apple = mergeNativeDeps([a, b], 'apple');
    assert.deepEqual(apple.packages[0]!.products, ['P1', 'P2']);
    assert.throws(() => mergeNativeDeps([a, b], 'android'), NativeDepsError);
  });
});
