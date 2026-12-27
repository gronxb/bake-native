import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { packageXCFramework, writeAppPackages } from './build-package.ts';
import { modulesLeftToHost } from './package-modules.ts';
import { resolveAppPackageConfig } from './package.ts';

const spec = (name: string) =>
  `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface ${name} extends NativeModule { hello(): string }
export const ${name} = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<${name}>('${name}');
`;

/** An app with Greeter (code for both), Contract (a spec alone) and its copy of the built-in Haptics. */
function app(config: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bake-left-modules-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'shop', version: '1.0.0', ...config }),
    'native/greeter/Greeter.native.ts': spec('Greeter'),
    'native/greeter/Greeter.swift': 'final class GreeterModule: GreeterSpec {}\n',
    'native/greeter/Greeter.kt': 'class GreeterModule : GreeterSpec()\n',
    'native/contract/Contract.native.ts': spec('Contract'),
    'native/haptics/Haptics.native.ts': spec('Haptics'),
    'native/haptics/Haptics.swift': 'final class HapticsModule: HapticsSpec {}\n',
    'native/haptics/Haptics.kt': 'class HapticsModule : HapticsSpec()\n',
  };
  for (const target of ['ios', 'android'])
    files[`dist/${target}/manifest.json`] = JSON.stringify({
      hermesBytecode: 96,
      requires: { modules: [], views: {} },
    });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

/** The warnings of a command. The bundle has no app.hbc, so each stops before it needs Xcode or a JDK. */
async function warnings(command: string, root: string): Promise<string[]> {
  const target = command === 'android' ? 'android' : 'ios';
  const result: { ok: boolean; warnings?: string[] } = { ok: true };
  const opts = { root, out: join(root, 'dist'), targets: [target], runtime: join(root, 'BakeNative.xcframework') };
  await assert.rejects(
    async () =>
      command === 'spm'
        ? packageXCFramework(opts, target, opts.runtime, result)
        : writeAppPackages(opts, { [target]: resolveAppPackageConfig(root) }, { targets: { [target]: result } }),
    /app\.hbc is missing/,
  );
  return result.warnings ?? [];
}

for (const command of ['spm', 'ios', 'android'])
  test(`bake package ${command} names the modules it leaves to the host`, async () => {
    const [warning, ...more] = await warnings(command, app());
    assert.deepEqual(more, []);
    assert.ok(
      warning?.startsWith(
        `bake package ${command}: the package does not hold the native code of Greeter. The host app`,
      ),
      warning,
    );
    assert.match(warning, /registerModule/);
    // Only these two packages have a manifest that `bake release check` reads.
    assert.equal(warning.includes('`bake release check` counts Greeter as present'), command !== 'spm');
  });

test('a module in the `modules` folder is in the iOS package, and nothing is said', async () => {
  const root = app({ bakenative: { package: { name: 'Shop', modules: 'native' } } });
  assert.deepEqual(await warnings('ios', root), []);
  assert.equal((await warnings('android', root)).length, 1, 'the folder is for iOS alone');
});

test('a class that the package cannot create stops `bake package ios` and says who can', async () => {
  const build = (config: object) => {
    const root = app({ bakenative: { package: { name: 'Shop', modules: 'native', ...config } } });
    writeFileSync(
      join(root, 'native/greeter/Greeter.swift'),
      'final class GreeterModule: GreeterSpec { init(client: Client) {} }\n',
    );
    return warnings('ios', root);
  };
  await assert.rejects(build({}), (error: Error) => {
    assert.match(error.message, /greeter\/Greeter\.swift: GreeterModule: no `init` of it works without arguments/);
    assert.match(error.message, /"Greeter" in `bakenative\.package\.requires`.*`registerModule` in `configure`/);
    return true;
  });
  assert.deepEqual(await build({ requires: ['Greeter'] }), []);
});

test('a test file in the `modules` folder is not packaged, so it does not count', () => {
  const root = app();
  mkdirSync(join(root, 'swift'));
  writeFileSync(join(root, 'swift/GreeterTests.swift'), 'final class Fake: GreeterSpec {}\n');
  assert.deepEqual(modulesLeftToHost(root, 'ios', join(root, 'swift')), ['Greeter']);
});

test('both hosts have Haptics built in', () => {
  const native = join(import.meta.dirname, '../../../native');
  for (const file of [
    'uikit/Sources/BakeUIKitHost.swift',
    'android/bakenative/src/main/kotlin/com/bakenative/BakeRootBundleLogic.kt',
  ]) {
    const list = readFileSync(join(native, file), 'utf8').match(
      /(?:builtinModuleNames|BUILTIN_MODULES)[^=]*=([^\])]*)/,
    )![1];
    for (const name of ['Clipboard', 'Linking', 'Share', 'Haptics']) assert.ok(list.includes(`"${name}"`), file);
  }
});
