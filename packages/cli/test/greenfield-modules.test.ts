import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { linkModules } from '../src/build-modules.ts';
import {
  appModuleSources,
  appModuleSpecs,
  appModules,
  greenfieldModuleFiles,
  writeRegistration,
} from '@bake-native/codegen';

const root = fileURLToPath(new URL('../../../tests/registry-modules/', import.meta.url));
const specs = appModuleSpecs(root);

for (const target of ['ios', 'android']) {
  test(`${target} registers bake add modules only for a scaffolded host`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'bake-host-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const fixture = join(root, '../native-modules/apps/share');
    for (const file of ['bake-modules.json', 'native'])
      cpSync(join(fixture, file), join(dir, file), { recursive: true });
    const build = () => linkModules(dir, target, [], [], undefined, appModules(dir));
    const out = join(dir, '.bake/native', target, 'greenfield');
    build();
    assert.ok(!existsSync(out), 'a brownfield bundle leaves registration to the host');

    const project = target === 'ios' ? 'ios/project.yml' : 'android/app/build.gradle.kts';
    const templates = fileURLToPath(new URL('../../create-bake-app/templates/base/', import.meta.url));
    cpSync(join(templates, project), join(dir, project));
    build();
    const registry = join(out, target === 'ios' ? 'Registry.swift' : 'Registry.kt');
    assert.match(readFileSync(registry, 'utf8'), /ShareModule\(/);
  });

  test(`${target} greenfield hosts register linked implementations and drop stale sources`, () => {
    const out = mkdtempSync(join(tmpdir(), 'bake-greenfield-'));
    onTestFinished(() => rmSync(out, { recursive: true, force: true }));
    const modules = appModuleSources(appModules(root), root, target);
    const linked = modules
      .filter((m) => ['AppInfo', 'Crypto', 'StoreReview'].includes(m.module))
      .map((m) => (m.module === 'Crypto' ? { ...m, locked: false } : m));
    const files = greenfieldModuleFiles(target, linked, specs);
    writeRegistration(out, files);
    const ios = target === 'ios';
    const ext = ios ? 'swift' : 'kt';
    const registry = () => readFileSync(join(out, `Registry.${ext}`), 'utf8');
    assert.match(registry(), ios ? /AppInfoModule\(\)/ : /bakenative\.app\.appinfo\.AppInfoModule\(context\)/);
    assert.match(registry(), /StoreReviewModule\(/);
    assert.match(registry(), /CryptoModule\(/);
    assert.doesNotMatch(registry(), /ClipboardModule/);
    assert.ok(!files.some((f) => /Test[s]?\.|Clipboard/.test(f.path)));
    // A scaffolded implementation compiles alongside its generated contract.
    assert.ok(existsSync(join(out, `app/crypto/CryptoSpec.${ext}`)));
    assert.ok(existsSync(join(out, `app/crypto/Crypto.${ext}`)));
    const spec = join(out, `app/app-info/AppInfoSpec.${ext}`);
    const impl = join(out, `app/app-info/AppInfo.${ext}`);
    assert.ok(existsSync(spec) && existsSync(impl));
    if (!ios) assert.match(readFileSync(join(out, 'maven.txt'), 'utf8'), /com.google.android.play:review:/);

    writeRegistration(out, greenfieldModuleFiles(target, [], specs));
    assert.doesNotMatch(registry(), /AppInfoModule|StoreReviewModule/);
    assert.ok(!existsSync(spec) && !existsSync(impl));
    if (!ios) assert.equal(readFileSync(join(out, 'maven.txt'), 'utf8'), '');
  });
}
