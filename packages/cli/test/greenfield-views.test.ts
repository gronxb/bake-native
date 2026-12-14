import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { addModules, appCustomViewUnits, removeModule } from '@bake-native/codegen';
import { linkModules } from '../src/build-modules.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

for (const target of ['ios', 'android']) {
  test(`${target} rejects different custom view names that would overwrite the same factory`, () => {
    const view = (name: string) => ({
      name,
      module: name,
      files: [{ path: `${name}.${target === 'ios' ? 'swift' : 'kt'}`, text: `class ${name}` }],
    });
    const link = (...names: string[]) => appCustomViewUnits(target, names.map(view));
    assert.throws(() => link('NewView', 'DarkTab'), /DarkTab.*NewView.*43700/);
    assert.throws(() => link('Badge8755'), /CameraView.*Badge8755.*51575/);
    assert.doesNotThrow(() => link('NewView', 'NewView', 'CameraView'));
  });

  test(`${target} registers app-owned and installed views only in greenfield hosts and preserves built-ins`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-views-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    execFileSync(process.execPath, [
      join(repo, 'packages/cli/dist/bake.js'),
      'view',
      'new',
      'GreetingView',
      '--root',
      root,
    ]);
    await addModules(['enriched-markdown', 'web-view', 'camera-view'], {
      root,
      targets: [target],
      registry: join(repo, 'registry/r'),
    });
    const out = join(root, '.bake/native', target, 'greenfield');
    linkModules(root, target, []);
    assert.equal(existsSync(out), false, 'a brownfield app owns its view registration');

    const ios = target === 'ios';
    const host = join(root, '.bake/native', target, ios ? 'Sources/BakeNativeAppModules' : 'src/main/kotlin');
    const manual = readFileSync(
      join(host, ios ? 'BakeNativeAppModules.swift' : 'com/bakenative/generated/BakeNativeAppModules.kt'),
      'utf8',
    );
    assert.match(manual, /registerCustomViews\(\)/);
    assert.match(manual, /EnrichedMarkdownView\(/);
    assert.doesNotMatch(manual, /WebViewView|CameraViewView/);
    const project = ios ? 'ios/project.yml' : 'android/app/build.gradle.kts';
    cpSync(join(repo, 'packages/create-bake-app/templates/base', project), join(root, project));
    linkModules(root, target, []);
    const ext = ios ? 'swift' : 'kt';
    const registry = () => readFileSync(join(out, `Registry.${ext}`), 'utf8');
    assert.match(
      registry(),
      ios
        ? /register\(name: "EnrichedMarkdown"\) \{ EnrichedMarkdownView\(\) \}/
        : /register\("EnrichedMarkdown"\) \{ ctx -> bakenative\.app\.enrichedmarkdown\.EnrichedMarkdownView\(ctx\) \}/,
    );
    assert.doesNotMatch(registry(), /WebViewView|CameraViewView/);
    assert.match(
      registry(),
      ios
        ? /"GreetingView"\) \{ BakeGreetingView\(\)/
        : /"GreetingView"\) \{ ctx -> bakenative\.app\.greeting_view\.BakeGreetingView\(ctx\)/,
    );
    const view = join(out, `app/enriched-markdown/EnrichedMarkdown.${ext}`);
    assert.ok(existsSync(view));

    removeModule('enriched-markdown', { root });
    linkModules(root, target, []);
    assert.doesNotMatch(registry(), /EnrichedMarkdown/);
    assert.match(registry(), /GreetingView/);
    assert.equal(existsSync(view), false);
    assert.equal(existsSync(join(host, ios ? 'CustomViews' : 'app-custom-views', 'enriched-markdown')), false);
  });
}

test('macOS registration leaves UIKit custom views out of the Swift package', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-mac-views-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  await addModules(['enriched-markdown'], { root, targets: ['ios'], registry: join(repo, 'registry/r') });
  linkModules(root, 'mac', []);
  const host = join(root, '.bake/native/mac/Sources/BakeNativeAppModules');
  assert.doesNotMatch(readFileSync(join(host, 'BakeNativeAppModules.swift'), 'utf8'), /BakeNativeCustomViewRegistry/);
  assert.equal(existsSync(join(host, 'CustomViews')), false);
});
