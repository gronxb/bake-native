import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, test, vi } from 'vitest';
import { customViewBindings, customViewTypeId } from './views.js';
import { TAG_ID, resolveSignalTag } from './signal/tags.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const create = (name: string) => resolveSignalTag('bake-custom', { customTypeId: customViewTypeId(name) });

test('customViewTypeId returns the numbers every language is checked against', () => {
  const file = resolve(import.meta.dirname, '../../../tests/fixtures/custom-view-type-ids.tsv');
  const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  assert.ok(rows.length > 10);
  for (const row of rows) {
    const [id, name] = row.split('\t');
    assert.equal(customViewTypeId(name), Number(id), name);
  }
});

test('a checked build refuses a view the host did not register, by its name', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  vi.stubGlobal('__bnRegisteredViews', [customViewTypeId('RegisteredView')]);
  customViewBindings({ name: 'MissingView' });
  assert.equal(create('RegisteredView').tag, TAG_ID.Custom);
  assert.throws(() => create('MissingView'), /native view "MissingView" is not registered/);
  assert.throws(() => resolveSignalTag('bake-custom', { customTypeId: 4321 }), /type number 4321 is not registered/);
});

test('a release build logs an unregistered view once and keeps the screen', () => {
  vi.stubGlobal('__BAKE_DEV__', false);
  vi.stubGlobal('__bnRegisteredViews', []);
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  customViewBindings({ name: 'ReleaseMissingView' });
  assert.equal(create('ReleaseMissingView').tag, TAG_ID.Custom);
  create('ReleaseMissingView');
  assert.equal(error.mock.calls.length, 1);
  assert.match(String(error.mock.calls[0]![0]), /native view "ReleaseMissingView" is not registered/);
});

test('a view with its own type number is named by that number', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  vi.stubGlobal('__bnRegisteredViews', []);
  customViewBindings({ name: 'NumberedView', typeId: 777 });
  assert.throws(() => resolveSignalTag('bake-custom', { customTypeId: 777 }), /"NumberedView" is not registered/);
});

test('built-in types and a host that lists no views are not checked', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  assert.equal(create('AnyView').tag, TAG_ID.Custom);
  vi.stubGlobal('__bnRegisteredViews', []);
  assert.equal(resolveSignalTag('bake-custom', { customTypeId: 6 }).customTypeId, 6);
});
