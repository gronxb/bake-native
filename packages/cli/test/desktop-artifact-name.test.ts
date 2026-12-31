import assert from 'node:assert/strict';
import { test } from 'vitest';
import { desktopArtifactName } from '../cli/desktop-artifact-name.ts';

for (const target of ['mac', 'windows'] as const) {
  test(`${target} keeps the Cargo binary independent of the packaged name`, () => {
    assert.deepEqual(desktopArtifactName(target, 'B3Code Studio', 'mobile', 'native-host'), {
      binary: 'native-host',
      product: 'B3Code Studio',
    });
    assert.equal(desktopArtifactName(target, undefined, 'mobile', 'native-host').product, 'native-host');
    assert.equal(desktopArtifactName(target, undefined, '@example/mobile-app', undefined).product, 'MobileApp');
  });

  test(`${target} rejects paths before staging the desktop app`, () => {
    for (const name of ['.', '..', '../outside', 'parent/child', 'parent\\child', 'C:relative']) {
      assert.throws(() => desktopArtifactName(target, name, 'mobile', 'native-host'), /app\.name/, name);
    }
  });
}

test('Windows keeps the uninstaller and reserved device names unavailable to the app', () => {
  for (const name of ['Uninstall', 'NUL', 'COM1.txt']) {
    assert.throws(() => desktopArtifactName('windows', name, 'mobile', undefined), /app\.name/);
  }
});
