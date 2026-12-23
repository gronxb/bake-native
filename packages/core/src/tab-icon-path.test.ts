import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import headerIcons from './header-icons.json' with { type: 'json' };
import { TAB_ICONS } from './tab-icons.js';

const icons: Record<string, { path: string }> = headerIcons.icons;
const tabNames = new Set(Object.values(TAB_ICONS).flatMap((row) => row.slice(0, 2)));

async function load(target: string) {
  vi.stubGlobal('__BAKE_TARGET__', target);
  vi.resetModules();
  return (await import('./tab-icon-path.js')).tabIconPath;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test('a tab draws its own path, or none without a known icon', async () => {
  for (const target of ['web', 'mac', 'windows']) {
    const tabIconPath = await load(target);
    const own = { id: 'a', icon: { sf: 'trash', path: 'M1 1', pathSelected: 'M2 2' } };
    assert.equal(tabIconPath(own, false), 'M1 1');
    assert.equal(tabIconPath(own, true), 'M2 2');
    assert.equal(tabIconPath({ id: 'a' }, true), '');
    assert.equal(tabIconPath({ id: 'a', systemImage: 'sparkles' }, true), '');
  }
});

test('on macOS a tab also draws the names of the header that TAB_ICONS does not have', async () => {
  const names = Object.keys(icons).filter((name) => !tabNames.has(name));
  assert.ok(names.length > 30);
  const mac = await load('mac');
  for (const name of names) assert.equal(mac({ id: 'a', systemImage: name }, false), icons[name].path, name);
  const folder = { id: 'a', icon: { sf: 'folder', sfSelected: 'folder.fill' } };
  assert.equal(mac(folder, false), icons.folder.path);
  assert.equal(mac(folder, true), icons['folder.fill'].path);
  // Without an icon for the selected state, the tab keeps the one it has.
  assert.equal(mac({ id: 'a', systemImage: 'trash' }, true), icons.trash.path);
  for (const target of ['web', 'windows']) {
    const tabIconPath = await load(target);
    for (const name of names) assert.equal(tabIconPath({ id: 'a', systemImage: name }, false), '', `${target} ${name}`);
  }
});
