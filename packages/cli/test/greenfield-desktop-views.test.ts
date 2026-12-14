import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test, vi } from 'vitest';
import {
  addModules,
  appViewModules,
  buildRegistry,
  greenfieldDesktopViewFiles,
} from '@bake-native/codegen';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');

test('GPUI warns instead of linking a placeholder or an Apple-only source as a desktop view', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  const files = greenfieldDesktopViewFiles([
    {
      name: 'placeholder',
      module: 'Placeholder',
      locked: true,
      files: [{ path: 'placeholder.rs', text: 'pub struct Placeholder;' }],
    },
    { name: 'apple', module: 'Apple', locked: true, files: [{ path: 'Apple.swift', text: 'class Apple {}' }] },
  ]);
  assert.deepEqual(
    warn.mock.calls.map(([message]) => message.split(':')[0]),
    ['native/placeholder', 'native/apple'],
  );
  assert.equal(files.length, 1);
  assert.match(files[0]!.text, /vec!\[\]/);
});

for (const target of ['mac', 'windows']) {
  test(`${target} links app-owned and installed GPUI views only in scaffolded hosts`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-desktop-views-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    execFileSync(process.execPath, [bake, 'view', 'new', 'GreetingView', '--root', root]);
    const registry = join(root, 'registry');
    const source = join(registry, 'modules/badge');
    mkdirSync(source, { recursive: true });
    writeFileSync(
      join(source, 'module.json'),
      JSON.stringify({ name: 'badge', version: '1.0.0', description: 'Badge', kind: 'view' }),
    );
    const badge = (file: string) =>
      readFileSync(join(root, 'native/greeting-view', file), 'utf8').replaceAll('GreetingView', 'Badge');
    writeFileSync(join(source, 'Badge.native.ts'), badge('GreetingView.native.ts'));
    writeFileSync(join(source, 'badge.rs'), badge('greeting_view.rs'));
    buildRegistry(registry);
    await addModules(['badge'], { root, targets: [target], registry: join(registry, 'r') });
    assert.deepEqual(appViewModules(root).find((v) => v.module === 'Badge')?.platforms, ['mac', 'windows']);
    const bundle = join(root, 'dist', target);
    mkdirSync(bundle, { recursive: true });
    writeFileSync(join(bundle, 'manifest.json'), JSON.stringify({ target, requires: { modules: [] } }));
    const link = () => execFileSync(process.execPath, [bake, 'native', 'link', '--root', root, '--target', target]);
    const gpui = join(root, '.bake/native', target, 'gpui');
    link();
    assert.ok(!existsSync(gpui));
    const host = target === 'mac' ? 'macos' : 'windows';
    cpSync(join(repo, 'packages/create-bake-app/templates/base', host), join(root, host), { recursive: true });
    link();
    const read = (path: string) => readFileSync(join(gpui, path), 'utf8');
    assert.match(read('views.rs'), /vec!\[view_0::definition\(\), view_1::definition\(\)\]/);
    assert.match(read('view_0/badge.rs'), /new\("Badge"/);
    assert.match(read('view_1/greeting_view.rs'), /new\("GreetingView"/);
    rmSync(join(root, 'native/greeting-view'), { recursive: true });
    link();
    assert.ok(!existsSync(join(gpui, 'view_1/greeting_view.rs')));
    assert.doesNotMatch(read('views.rs'), /view_1/);
  });
}
