import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { isWebModule, webModules } from './web-modules.ts';

const spec = (name: string) => `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface ${name} extends NativeModule {
  ping(text: string): string;
}
export const ${name} = NativeModuleRegistry.getEnforcing<${name}>('${name}');
`;

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-web-modules-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

test('a module with a web side gives its glue, then its implementation; one without gives nothing', () => {
  const root = project({
    'native/echo/Echo.native.ts': spec('Echo'),
    'native/echo/Echo.web.ts': '',
    'native/phone/Phone.native.ts': spec('Phone'),
    'native/phone/Phone.kt': '',
  });
  const modules = webModules(root);
  assert.deepEqual(
    modules.map((m) => m.path),
    ['./native/web/EchoSpec.js', '../native/echo/Echo.web.ts'],
  );
  assert.match(modules[0].code!, /webSpec\("Echo"/);
  assert.equal(modules[1].code, undefined);
  assert.deepEqual(webModules(project({ 'src/App.tsx': '' })), []);
});

test("isWebModule knows the bundler's ids of exactly these files", () => {
  const root = project({ 'native/echo/Echo.native.ts': spec('Echo'), 'native/echo/Echo.web.ts': '' });
  const gen = join(root, '.bake');
  const is = isWebModule([{ path: '../native/echo/Echo.web.ts' }], gen);
  const id = (file: string) => join(root, file).replaceAll('\\', '/');
  assert.equal(is(id('native/echo/Echo.web.ts')), true);
  assert.equal(is(id('native/echo/Echo.web.ts') + '?v=1'), true);
  assert.equal(is(id('native/echo/Echo.native.ts')), false);
  assert.equal(is(id('src/Echo.web.ts')), false);
});
