import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { packageConfig } from './package.ts';
import { packagedSwiftFiles } from './packaged-swift.ts';
import { stageModuleSources } from './xcframework.ts';

function folder(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-packaged-swift-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

test('a module folder gives its iOS code, not its tests, its macOS code or its generated contract', () => {
  const root = folder({
    'greeter/Greeter.native.ts': '',
    'greeter/Greeter.swift': '',
    'greeter/Greeter.ios.swift': '',
    'greeter/Greeter.mac.swift': '',
    'greeter/GreeterTests.swift': '',
    'greeter/tests/Helper.swift': '',
    'greeter/parts/Voice.swift': '',
    'greeter/generated/GreeterSpec.swift': '',
    'greeter/Greeter.kt': '',
  });
  assert.deepEqual(
    packagedSwiftFiles([join(root, 'greeter')]).map(({ file }) => file),
    ['greeter/Greeter.ios.swift', 'greeter/Greeter.swift', 'greeter/parts/Voice.swift'],
  );
  assert.throws(() => packagedSwiftFiles([join(root, 'gone')]), /the `modules` folder .*gone does not exist/);
});

test('files of two modules with one name are both compiled, and a file named twice only once', () => {
  const root = folder({ 'pay/Model.swift': 'struct PayModel {}\n', 'cart/Model.swift': 'struct CartModel {}\n' });
  const staged = stageModuleSources([join(root, 'pay'), join(root, 'cart'), join(root, 'pay')], join(root, 'out'));
  assert.deepEqual(
    staged.map((path) => [basename(path), readFileSync(path, 'utf8')]),
    [
      ['Model.swift', 'struct PayModel {}\n'],
      ['Model_2.swift', 'struct CartModel {}\n'],
    ],
  );
});

test('`modules` is one folder or a list', () => {
  const dirs = (modules?: unknown) => {
    const root = folder({ 'package.json': JSON.stringify({ name: 'shop', bakenative: { package: { modules } } }) });
    return packageConfig(root)!.modulesDirs.map((dir) => dir.slice(root.length + 1).replaceAll('\\', '/'));
  };
  assert.deepEqual(dirs('native/ios'), ['native/ios']);
  assert.deepEqual(dirs(['native/pay', 'native/cart']), ['native/pay', 'native/cart']);
  assert.deepEqual(dirs(), []);
});
