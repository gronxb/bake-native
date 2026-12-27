import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { resolveRouteComponent } from './route-component.js';

const Page = () => null;
const offline = new Error('offline');

test.each([
  ['the module itself', Page],
  ['its default export', { other: 1, default: Page, App: () => null }],
  ['App', { other: 1, App: Page }],
  ['its only component', { other: 1, Page }],
])('the component of a module is %s', async (_, module) => {
  assert.equal(await resolveRouteComponent({ path: '/page', lazy: async () => module }), Page);
  const entry = { path: '/page', lazy: vi.fn(() => module) };
  assert.equal(resolveRouteComponent(entry), Page);
  assert.equal(resolveRouteComponent(entry), Page);
  assert.equal(entry.lazy.mock.calls.length, 1);
});

test('the export that the build names comes before the default one', () => {
  const entry = { path: '/page', __bnExport: 'Page', __bnLoad: () => ({ default: () => null, Page }) };
  assert.equal(resolveRouteComponent(entry), Page);
});

test('nothing to load is null', () => {
  assert.equal(resolveRouteComponent(undefined), null);
  assert.equal(resolveRouteComponent({ path: '/page' }), null);
});

test('a load that failed is asked again', async () => {
  const answers = [Promise.reject(offline), { default: Page }];
  const entry = { path: '/page', lazy: () => answers.shift() };
  await assert.rejects(resolveRouteComponent(entry), offline);
  assert.equal(resolveRouteComponent(entry), Page);
});

test('a module without a component is an error, which tells an earlier failure', async () => {
  const none = /^Error: route\("\/page"\): lazy route chunk did not export a component$/;
  assert.throws(() => resolveRouteComponent({ path: '/page', lazy: () => ({ other: 1 }) }), none);
  await assert.rejects(resolveRouteComponent({ path: '/page', lazy: async () => null }), none);

  const answers = [
    () => {
      throw offline;
    },
    () => ({}),
  ];
  const entry = { path: '/page', lazy: () => answers.shift()!() };
  assert.throws(() => resolveRouteComponent(entry), offline);
  assert.throws(() => resolveRouteComponent(entry), /did not export a component\. An earlier load failed: offline$/);
});

test('an earlier failure without a text does not hide the error', async () => {
  for (const cause of [Object.create(null), Symbol('offline')]) {
    const answers = [Promise.reject(cause), {}];
    const entry = { path: '/page', lazy: () => answers.shift() };
    await assert.rejects(resolveRouteComponent(entry), (error) => error === cause);
    assert.throws(() => resolveRouteComponent(entry), /did not export a component\. An earlier load failed: /);
  }
});
