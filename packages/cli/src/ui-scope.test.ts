import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { uiScope } from './build-plugins.ts';

/** What the plugin reports for one module of an app, when the bundler's filter gives it the module. */
function found(code: string) {
  const root = mkdtempSync(join(tmpdir(), 'ui-scope-'));
  try {
    const file = join(root, 'App.tsrx');
    writeFileSync(file, code);
    const { errors, plugin } = uiScope(root, 'ios');
    if (plugin.transform.filter.code.test(code)) plugin.transform.handler(code, file);
    return errors.map(({ id, subject, line }) => [id, subject, line]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the build reads a module that takes Slider from the root of the package', () => {
  for (const from of ['@bake-native/octane', '@bake-native/octane/ui'])
    expect(found(`import { Slider } from '${from}';\nconst s = <Slider maximumValue={9} />;`)).toEqual([
      ['ui-prop', 'maximumValue', 2],
    ]);
  assert.deepEqual(found("import { View } from '@bake-native/octane';\nconst s = <View nonsense />;"), []);
});
