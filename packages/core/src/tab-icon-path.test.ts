import assert from 'node:assert/strict';
import { test } from 'vitest';
import { headerIcons, TAB_ICONS, tabIconPath } from './host.js';

const icons: Record<string, { path: string }> = headerIcons.icons;

test('a tab draws its own path, else a TAB_ICONS one', () => {
  const own = { id: 'a', icon: { sf: 'trash', path: 'M1 1', pathSelected: 'M2 2' } };
  assert.equal(tabIconPath(own, false), 'M1 1');
  assert.equal(tabIconPath(own, true), 'M2 2');
  assert.equal(tabIconPath({ id: 'a', icon: 'home' }, false), TAB_ICONS.home[2]);
  assert.equal(tabIconPath({ id: 'a', systemImage: 'tray' }, true), TAB_ICONS.inbox[3]);
});

test('a tab also draws the names of the header that TAB_ICONS does not have', () => {
  const tabNames = new Set(Object.values(TAB_ICONS).flatMap((row) => row.slice(0, 2)));
  const names = Object.keys(icons).filter((name) => !tabNames.has(name));
  assert.ok(names.length > 30);
  for (const name of names) assert.equal(tabIconPath({ id: 'a', systemImage: name }, false), icons[name].path, name);
  const folder = { id: 'a', icon: { sf: 'folder', sfSelected: 'folder.fill' } };
  assert.equal(tabIconPath(folder, false), icons.folder.path);
  assert.equal(tabIconPath(folder, true), icons['folder.fill'].path);
  // Without an icon for the selected state, the tab keeps the one it has.
  assert.equal(tabIconPath({ id: 'a', systemImage: 'trash' }, true), icons.trash.path);
});

test('a tab without a known icon draws none', () => {
  assert.equal(tabIconPath({ id: 'a' }, true), '');
  assert.equal(tabIconPath({ id: 'a', systemImage: 'sparkles' }, true), '');
});
