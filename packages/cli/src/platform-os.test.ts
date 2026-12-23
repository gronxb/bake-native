import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { inlinePlatformOs, platformOs } from './platform-os.ts';

const inline = (code: string, os = 'ios') => inlinePlatformOs(code, os, parseAst);
const IMPORT = "import { Platform } from '@bake-native/core';\n";

test('writes the value of the target and keeps every other position', () => {
  const code = `${IMPORT}export const a = Platform.OS === 'ios' ? 1 : 2;\nexport const b = [Platform.OS, Platform.Version];`;
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const out = inline(code, platformOs(target))!;
    assert.equal(out.length, code.length);
    assert.equal(out.indexOf('Platform.Version'), code.indexOf('Platform.Version'));
    assert.equal(out.match(new RegExp(`"${platformOs(target)}"`, 'g'))?.length, 2);
    assert.doesNotMatch(out, /Platform\.OS/);
  }
  assert.equal(platformOs('mac'), 'macos');
});

test('follows the name the module gives the import', () => {
  assert.match(inline("import { Platform as Host } from '@bake-native/react';\nf(Host.OS);")!, /f\("ios" {0,2}\)/);
  assert.equal(inline("import { Platform as P } from '@bake-native/react';\nf(P.OS);", 'windows'), null, 'no room');
});

test('leaves a Platform that is not the import alone', () => {
  for (const code of [
    "import { Platform } from './mine';\nimport '@bake-native/core';\nf(Platform.OS);",
    `${IMPORT}function g(Platform) { return Platform.OS; }`,
    `${IMPORT}{ const { Platform } = other; f(Platform.OS); }`,
    `${IMPORT}f(Platform['OS'], Platform.select({ ios: 1 }), 'Platform.OS');`,
    `${IMPORT}Platform.OS = 'x'; delete Platform.OS;`,
  ])
    assert.equal(inline(code), null, code);
});
