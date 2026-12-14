import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { addModules } from '@bake-native/codegen';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');

for (const target of ['mac', 'windows']) {
  test(`${target} links used registry and app modules into the generated desktop host`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-desktop-link-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    await addModules(['app-info'], { root, targets: [target], registry: join(repo, 'registry/r') });
    execFileSync(process.execPath, [bake, 'native', 'new', 'Greeting', '--root', root, '--platform', target]);

    const bundle = join(root, 'dist', target);
    mkdirSync(bundle, { recursive: true });
    const gpui = join(root, '.bake/native', target, 'gpui');
    const link = (nativeModules: string[]) => {
      const manifest = { target, requires: { modules: [], nativeModules } };
      writeFileSync(join(bundle, 'manifest.json'), JSON.stringify(manifest));
      execFileSync(process.execPath, [bake, 'native', 'link', '--root', root, '--target', target]);
    };
    const host = target === 'mac' ? 'macos' : 'windows';
    mkdirSync(join(root, host, 'src'), { recursive: true });
    writeFileSync(join(root, host, 'Cargo.toml'), '[package]\nname = "my_host"\n');
    writeFileSync(join(root, host, 'src/main.rs'), 'fn main() {}');
    link(['AppInfo', 'Greeting']);
    assert.ok(!existsSync(gpui), 'a brownfield host chooses which modules to register');

    cpSync(join(repo, 'packages/create-bake-app/templates/base', host), join(root, host), { recursive: true });
    link(['AppInfo', 'Greeting']);
    const registry = () => readFileSync(join(gpui, 'registry.rs'), 'utf8');
    assert.match(registry(), /fn registry_modules\(/);
    assert.match(registry(), /AppInfo/);
    assert.match(registry(), /Greeting/);
    const greetingSpec = join(gpui, target === 'mac' ? 'swift/GreetingSpec.swift' : 'greeting_spec.rs');
    assert.ok(existsSync(greetingSpec));

    link(['AppInfo']);
    assert.match(registry(), /AppInfo/);
    assert.doesNotMatch(registry(), /Greeting/, 'unused implementations are no longer linked');
    assert.ok(!existsSync(greetingSpec), 'unused specs are removed on relink');

    link([]);
    assert.match(registry(), /fn registry_modules\(/);
    assert.doesNotMatch(registry(), /AppInfo/);
    assert.ok(!existsSync(join(gpui, target === 'mac' ? 'swift' : 'modules.rs')));
  });
}
