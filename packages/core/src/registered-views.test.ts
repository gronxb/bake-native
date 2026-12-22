import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, test, vi } from 'vitest';
import { BUILTIN_VIEWS, customViewBindings } from './host.js';
import { customViewTypeId } from './views.js';
import { TAG_ID, resolveSignalTag } from './signal/tags.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A host whose app may register views while the bundle runs. Records the questions it gets. */
function stubHost(...names: string[]) {
  const registered = new Set(names.map(customViewTypeId));
  const asked: number[] = [];
  vi.stubGlobal('__bn', {
    invokeModule(module: string, method: string, [typeId]: [number]) {
      assert.equal(`${module}.${method}`, 'BakeViews.isRegistered');
      asked.push(typeId);
      return registered.has(typeId);
    },
  });
  return { asked, register: (name: string) => registered.add(customViewTypeId(name)) };
}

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
  stubHost('RegisteredView');
  customViewBindings({ name: 'MissingView' });
  assert.equal(create('RegisteredView').tag, TAG_ID.Custom);
  assert.throws(() => create('MissingView'), /native view "MissingView" is not registered/);
  assert.throws(() => resolveSignalTag('bake-custom', { customTypeId: 4321 }), /type number 4321 is not registered/);
});

test('a release build logs an unregistered view once and keeps the screen', () => {
  vi.stubGlobal('__BAKE_DEV__', false);
  stubHost();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  customViewBindings({ name: 'ReleaseMissingView' });
  assert.equal(create('ReleaseMissingView').tag, TAG_ID.Custom);
  create('ReleaseMissingView');
  assert.equal(error.mock.calls.length, 1);
  assert.match(String(error.mock.calls[0]![0]), /native view "ReleaseMissingView" is not registered/);
});

// A desktop host: it registered the app's own view and has none of the built-in ones. The build lets an
// app use `WebView` there when the app implements it, so the text names the missing registration.
test('a built-in view the host does not have is not registered, and BakeNative brings none', () => {
  const text = (name: string) =>
    `The native view "${name}" is not registered on this host. Register it under the same name before it is ` +
    `first shown. In a starter app, rebuild the app. BakeNative brings no ${name} of its own on this host.`;
  stubHost('AppView');
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  assert.deepEqual(BUILTIN_VIEWS, ['CameraView', 'WebView']);
  for (const name of BUILTIN_VIEWS) {
    vi.stubGlobal('__BAKE_DEV__', true);
    assert.throws(() => create(name), { message: 'BakeNative fail-closed: ' + text(name) });
    vi.stubGlobal('__BAKE_DEV__', false);
    assert.equal(create(name).tag, TAG_ID.Custom);
    create(name);
  }
  assert.deepEqual(
    error.mock.calls.map(([text]) => text),
    BUILTIN_VIEWS.map((name) => '[BakeNative] ' + text(name)),
  );
  vi.stubGlobal('__BAKE_DEV__', true);
  customViewBindings({ name: 'UnknownAppView' });
  assert.equal(create('AppView').tag, TAG_ID.Custom);
  assert.throws(() => create('UnknownAppView'), {
    message:
      'BakeNative fail-closed: The native view "UnknownAppView" is not registered on this host. ' +
      'Register it under the same name before it is first shown. In a starter app, rebuild the app.',
  });
});

test('a view registered after the bundle loaded and before its first use works', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  const host = stubHost();
  customViewBindings({ name: 'LateView' });
  host.register('LateView');
  assert.equal(create('LateView').tag, TAG_ID.Custom);
  create('LateView');
  create('LateView');
  assert.deepEqual(host.asked, [customViewTypeId('LateView')], 'the host is asked once per view');
});

test('a view used before it is registered fails, and works once it is registered', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  const host = stubHost();
  customViewBindings({ name: 'TooLateView' });
  assert.throws(
    () => create('TooLateView'),
    /"TooLateView" is not registered on this host\. Register it .* before it is first shown\./,
  );
  host.register('TooLateView');
  assert.equal(create('TooLateView').tag, TAG_ID.Custom);
});

test('in release a view used before it is registered is logged once, and its next node works', () => {
  vi.stubGlobal('__BAKE_DEV__', false);
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const host = stubHost();
  customViewBindings({ name: 'ReleaseTooLateView' });
  create('ReleaseTooLateView');
  host.register('ReleaseTooLateView');
  assert.equal(create('ReleaseTooLateView').customTypeId, customViewTypeId('ReleaseTooLateView'));
  assert.equal(error.mock.calls.length, 1);
});

test('a view with its own type number is named by that number', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  stubHost();
  customViewBindings({ name: 'NumberedView', typeId: 777 });
  assert.throws(() => resolveSignalTag('bake-custom', { customTypeId: 777 }), /"NumberedView" is not registered/);
});

test('built-in types and a host that does not answer are not checked', () => {
  vi.stubGlobal('__BAKE_DEV__', true);
  assert.equal(create('AnyView').tag, TAG_ID.Custom);
  vi.stubGlobal('__bn', { invokeModule: () => null });
  assert.equal(create('AnyView').tag, TAG_ID.Custom);
  vi.stubGlobal('__bn', {
    invokeModule() {
      throw new Error('unknown module call: BakeViews.isRegistered');
    },
  });
  assert.equal(create('AnyView').tag, TAG_ID.Custom);
  const host = stubHost();
  assert.equal(resolveSignalTag('bake-custom', { customTypeId: 6 }).customTypeId, 6);
  assert.deepEqual(host.asked, []);
});
