// The rule about `bake build` and the `Intl` library of an Android feature, through the real command: when the
// build calls the rule wrongly, only this is red. `Intl.Locale` has no language data, so an empty FormatJS
// library in the app's cache is enough, and nothing is downloaded or compiled.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function buildAndroid(packageJson: object) {
  const root = mkdtempSync(join(tmpdir(), 'bake-android-intl-build-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'checkout', private: true, type: 'module', ...packageJson }),
  );
  writeFileSync(
    join(root, 'bake.config.ts'),
    "export default { targets: ['android'], locales: ['ko', 'en'], intl: ['Locale'] };\n",
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { useState } from 'react';
import { Pressable, Text } from '@bake-native/react';
export default function App() {
  const [label, setLabel] = useState('none');
  return (
    <Pressable onPress={() => setLabel(new Intl.Locale('ko-KR').language)}>
      <Text>{label}</Text>
    </Pressable>
  );
}
`,
  );
  const files = {
    'THIRD_PARTY_NOTICES.html': '',
    'THIRD_PARTY_NOTICES.json': JSON.stringify({ format: 1, components: [] }),
    'index.json': JSON.stringify({
      schema: 1,
      version: '2.3.3',
      sdk: { android: { file: 'sdk-android.tar.gz', sha256: sha('') } },
      packs: {},
    }),
  };
  const cache = join(root, '.bake/formatjs/2.3.3-bake.1/android');
  mkdirSync(join(cache, 'sdk'), { recursive: true });
  const digest = createHash('sha256');
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(cache, 'sdk', name), text);
    digest.update(name).update('\0').update(sha(text));
  }
  writeFileSync(join(cache, 'digest'), digest.digest('hex'));
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [bake, 'build', '--target', 'android', '--root', root, '--json'],
    { cwd: repo, encoding: 'utf8' },
  );
  return { status, output: stdout + stderr, android: JSON.parse(stdout).targets.android };
}

test('`bake build --target android` stops in a declared feature package whose code needs the Intl library', () => {
  const { status, output, android } = buildAndroid({ bakenative: { package: { name: 'Checkout' } } });
  assert.equal(status, 1, output);
  assert.match(
    android.diagnostics.join('\n'),
    /Intl\.Locale: `bake build` cannot build this feature for Android.*`bake package android`/,
  );
});

test('`bake build --target android` warns any other project whose code needs the Intl library', () => {
  const { status, output, android } = buildAndroid({});
  assert.equal(status, 0, output);
  assert.match(
    (android.warnings ?? []).join('\n'),
    /Intl\.Locale: this bundle does not name an Intl library.*`bake package android`/,
  );
});
