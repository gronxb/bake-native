import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { uiScope } from './build-plugins.ts';

/** What the plugin reports for one module of an app, when the bundler's filter gives it the module. */
function found(code: string, name = 'App.tsrx') {
  const root = mkdtempSync(join(tmpdir(), 'ui-scope-'));
  try {
    const file = join(root, name);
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

test('the build reads a module that writes a control of the root as a lowercase tag', () => {
  expect(found('const s = <view><slider maximumValue={9} /></view>;')).toEqual([['ui-prop', 'maximumValue', 1]]);
  expect(found('const s = <switch label="a" />;')).toEqual([['ui-prop', 'label', 1]]);
  // React reads no .tsrx: in its .tsx files the React check sees the same tag.
  expect(found('const s = <slider maximumValue={9} />;', 'App.tsx')).toEqual([]);
});

test('a repeated transform warns once per appearance without suppressing invalid props', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ui-scope-'));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  t.onTestFinished(() => warn.mockRestore());
  const file = join(root, 'App.tsrx');
  const source = `import { Picker as Choose } from '@bake-native/octane/ui'; const demo = "import { Slider as Choose } from '@bake-native/octane/ui';";
const a = <Choose appearance="native" />;
const b = <slider appearance={'native'} />;
const c = <slider appearance="wheel" />;`;
  writeFileSync(file, source);
  const { plugin, errors } = uiScope(root, 'android');
  plugin.transform.handler(source, file);
  expect(errors.map((e) => [e.id, e.line])).toEqual([['ui-prop-value', 4]]);
  plugin.transform.handler(source, file + '?again');
  expect(warn.mock.calls.map(([message]) => message)).toEqual([
    expect.stringMatching(/App\.tsrx:2:19: warning: .*Picker.*web/),
    expect.stringMatching(/App\.tsrx:3:19: warning: .*Slider.*web/),
  ]);
});
