import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, test } from 'vitest';
import { appFolderProblem } from '@bake-native/codegen';
import { defaultAppId, desktopAppId } from './app-id.ts';

const dir = mkdtempSync(join(tmpdir(), 'bake-app-id-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function project(folder: string, packageJson?: string): string {
  const root = join(dir, folder);
  mkdirSync(root, { recursive: true });
  if (packageJson !== undefined) writeFileSync(join(root, 'package.json'), packageJson);
  return root;
}

test('the id of the platform wins over the id of the app, and that over the package name', () => {
  const root = project('named', '{ "name": "@acme/my-app" }');
  const app = { appId: 'com.example.app', mac: { appId: 'com.example.mac' } };
  assert.equal(desktopAppId('mac', app, root), 'com.example.mac');
  assert.equal(desktopAppId('windows', app, root), 'com.example.app');
  assert.equal(desktopAppId('mac', {}, root), 'com.bakenative.app.myapp');
  assert.equal(desktopAppId('windows', undefined, root), 'com.bakenative.app.myapp');
});

test('a project without a usable package name takes the name of its folder', () => {
  for (const packageJson of [undefined, '{}', '{ "name": "" }', 'not json'])
    assert.equal(desktopAppId('mac', undefined, project('The Folder 2', packageJson)), 'com.bakenative.app.thefolder2');
});

test('every default is a folder name, and names without a plain letter stay apart', () => {
  const names = ['한글', '日本', '..', 'con', 'NUL', '2048', 'bakenative-app', 'a.b'];
  const ids = names.map(defaultAppId);
  for (const id of ids) for (const target of ['mac', 'windows']) assert.equal(appFolderProblem(target, id), null, id);
  assert.equal(new Set(ids).size, names.length);
});
