import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import type { IntlUse } from './build-checks.ts';
import { packageXCFramework, writeAppPackages } from './build-package.ts';
import { packageNatives } from './package-modules.ts';
import { resolveAppPackageConfig } from './package.ts';

const spec = (name: string) =>
  `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface ${name} extends NativeModule { hello(): string }
export const ${name} = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<${name}>('${name}');
`;

const view = (name: string) =>
  `import type { NativeView } from '@bake-native/core';\nexport interface ${name} extends NativeView {}\n`;
const GREETER = {
  'native/greeter/Greeter.native.ts': spec('Greeter'),
  'native/greeter/Greeter.swift': 'final class GreeterModule: GreeterSpec {}\n',
  'native/greeter/Greeter.kt': 'class GreeterModule : GreeterSpec()\n',
};
const GAUGE = {
  'native/gauge/Gauge.native.ts': view('Gauge'),
  'native/gauge/Gauge.swift': 'final class GaugeView: UIView {}\n',
  'native/gauge/Gauge.kt': 'class GaugeView\n',
};

/** An app with a copy of the built-in Haptics, and `files`. */
function app(files: Record<string, string> = {}, config: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bake-package-modules-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'shop', version: '1.0.0', ...config }),
    'native/haptics/Haptics.native.ts': spec('Haptics'),
    'native/haptics/Haptics.swift': 'final class HapticsModule: HapticsSpec {}\n',
    'native/haptics/Haptics.kt': 'class HapticsModule : HapticsSpec()\n',
    ...files,
  };
  for (const target of ['ios', 'android'])
    all[`dist/${target}/manifest.json`] = JSON.stringify({ hermesBytecode: 96, requires: { modules: [], views: {} } });
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
const packaged = (config: object) => ({ bakenative: { package: { name: 'Shop', ...config } } });

/** The error of a command. The bundle has no app.hbc, so a command that finds nothing missing stops there. */
async function errorOf(command: string, root: string, intlUses?: IntlUse[]): Promise<string> {
  const target = command === 'android' ? 'android' : 'ios';
  const opts = { root, out: join(root, 'dist'), targets: [target], runtime: join(root, 'BakeNative.xcframework') };
  try {
    if (command === 'spm') await packageXCFramework(opts, target, opts.runtime, intlUses);
    else
      await writeAppPackages(
        opts,
        { [target]: resolveAppPackageConfig(root) },
        { targets: { [target]: { ok: true, intlUses } } },
      );
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('the command did not stop');
}
const PASSED = /app\.hbc is missing/;

for (const command of ['spm', 'ios', 'android']) {
  test(`bake package ${command} stops for a module and a view that nobody brings`, async () => {
    const root = app({ ...GREETER, ...GAUGE });
    const old = join(root, 'dist', command === 'spm' ? 'ios-spm' : `${command}-package`, 'old.txt');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, '');
    const error = await errorOf(command, root);
    assert.ok(
      error.startsWith(`bake package ${command}: the package does not hold the native code of Greeter, Gauge, and`),
      error,
    );
    assert.match(error, /"package": \{ "id": "com\.[^"]+", "requires": \["Greeter", "Gauge"\] \}/);
    assert.match(error, /Greeter with `registerModule`.* and Gauge with `BakeNativeCustomViewRegistry`/);
    assert.equal(
      error.includes('Or compile Greeter into the package, in the same block: "modules": ["native/greeter"]'),
      command === 'ios',
    );
    assert.ok(existsSync(old), 'the package of the last build is still there');
  });

  test(`bake package ${command} takes what package.json leaves to the host`, async () => {
    const files = { ...GREETER, ...GAUGE };
    assert.match(await errorOf(command, app(files, packaged({ requires: ['Greeter', 'Gauge'] }))), PASSED);
    // The names that are there already stay in the example, and so does the id.
    const error = await errorOf(command, app(files, packaged({ requires: ['Gauge'] })));
    assert.match(error, /"package": \{ "requires": \["Gauge", "Greeter"\] \}/);
  });

  test(`bake package ${command}: a spec without code counts, a module of the built-in ones does not`, async () => {
    assert.match(await errorOf(command, app()), PASSED);
    assert.match(await errorOf(command, app({ 'native/pay/Pay.native.ts': spec('Pay') })), /native code of Pay,/);
    const written = JSON.stringify({ version: 1, modules: [{ name: 'Cart', members: [] }] });
    assert.match(await errorOf(command, app({ 'native-modules.json': written })), /native code of Cart,/);
  });
}

for (const command of ['ios', 'spm'])
  test(`bake package ${command} stops for an app whose \`intl\` names an API, because the package cannot hold it`, async () => {
    const root = app();
    const old = join(root, 'dist', command === 'spm' ? 'ios-spm' : 'ios-package', 'old.txt');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, '');
    const manifest = { hermesBytecode: 96, requires: { modules: [], views: {} } };
    const intl = {
      version: '2.3.3-bake.1',
      locales: ['ko'],
      apis: ['PluralRules', 'ListFormat'],
      uses: ['PluralRules'],
    };
    writeFileSync(join(root, 'dist/ios/manifest.json'), JSON.stringify({ ...manifest, intl }));
    const error = await errorOf(command, root, [{ api: 'PluralRules', file: 'src/App.tsx', line: 12, column: 5 }]);
    assert.ok(error.startsWith(`bake package ${command}: \`intl\` in bake.config.ts names`), error);
    assert.match(error, /Intl\.PluralRules \(src\/App\.tsx:12:5\)/);
    assert.match(error, /Intl\.PluralRules: choose the plural form/);
    assert.match(error, /Intl\.ListFormat: join the items/);
    assert.ok(existsSync(old), 'the package of the last build is still there');
    writeFileSync(join(root, 'dist/ios/manifest.json'), JSON.stringify(manifest));
    assert.match(await errorOf(command, root), PASSED);
  });

test('only bake package ios has the modules of the `modules` folder in the package', async () => {
  const root = app(GREETER, packaged({ modules: ['native/greeter'] }));
  assert.match(await errorOf('ios', root), PASSED);
  assert.match(await errorOf('spm', root), /native code of Greeter,/);
  assert.match(await errorOf('android', root), /native code of Greeter,/);
  // One list for all three commands: the iOS package has the module, and its manifest does not ask the host for it.
  const both = app(GREETER, packaged({ modules: 'native', requires: ['Greeter', 'Cart'] }));
  const natives = (command: 'bake package ios' | 'bake package android') =>
    packageNatives(command, both, resolveAppPackageConfig(both));
  assert.deepEqual(natives('bake package ios').requires, ['Cart']);
  assert.deepEqual(natives('bake package android').requires, ['Greeter', 'Cart']);
});

test('examples/norrow names who brings its share module for all three commands', () => {
  const root = join(import.meta.dirname, '../../../examples/norrow');
  const requires = (command: 'ios' | 'android' | 'spm') =>
    packageNatives(`bake package ${command}`, root, resolveAppPackageConfig(root)).requires;
  assert.deepEqual(requires('ios'), [], 'the iOS package has the module itself');
  assert.deepEqual(requires('android'), ['NorrowShare']);
  assert.deepEqual(requires('spm'), ['NorrowShare']);
});

test('a class that the package cannot create stops `bake package ios` and says who can', async () => {
  const swift = {
    'native/greeter/Greeter.swift': 'final class GreeterModule: GreeterSpec { init(client: Client) {} }\n',
  };
  const build = (config: object) =>
    errorOf('ios', app({ ...GREETER, ...swift }, packaged({ modules: 'native', ...config })));
  const error = await build({});
  assert.match(error, /greeter\/Greeter\.swift: GreeterModule: no `init` of it works without arguments/);
  assert.match(error, /"Greeter" in `bakenative\.package\.requires`.*`registerModule` in `configure`/);
  assert.match(await build({ requires: ['Greeter'] }), PASSED);
});

test('a test file in the `modules` folder is not packaged, so it does not count', async () => {
  const fake = { 'swift/GreeterTests.swift': 'final class Fake: GreeterSpec {}\n' };
  const root = app({ ...GREETER, ...fake }, packaged({ modules: 'swift' }));
  assert.match(await errorOf('ios', root), /native code of Greeter,/);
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
