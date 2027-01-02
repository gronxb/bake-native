import assert from 'node:assert/strict';
import { createMockHost } from '@bake-native/core/host';
import { test } from 'vitest';
import { type BakedScreen, emptyFirstScreens, emptyScreenMessage, unbakeWay } from './first-screen-empty.ts';

const screen = (name: string, readsColorScheme = false, css = 'home'): BakedScreen => {
  const mockBn: any = createMockHost({ platform: 'ios' });
  mockBn._stats.readsColorScheme = readsColorScheme;
  return {
    preview: { mockBn, css: `.${css} { color: réd; }` },
    at: { file: `src/${name}.tsx`, line: 3, column: 8 },
    prefix: `screen "${name}": `,
  };
};

test('the core gets every screen in one call, and its answer becomes an error at the component', () => {
  const calls: Buffer[] = [];
  const screens = [screen('home'), screen('about', false, 'about'), screen('more')];
  const found = emptyFirstScreens(screens, 'ios', (input) => {
    calls.push(input);
    return '[false,true,true]';
  });
  assert.equal(calls.length, 1);
  const end = calls[0]!.indexOf('\n');
  const [sheets, files]: [number[], [number, number][]] = JSON.parse(calls[0]!.subarray(0, end).toString());
  let from = end + 1;
  const next = (size: number) => calls[0]!.subarray(from, (from += size));
  // Two screens have the same styles, which the tool gets once.
  assert.deepEqual(
    sheets.map((size) => next(size).toString()),
    ['.home { color: réd; }', '.about { color: réd; }'],
  );
  assert.deepEqual(
    files.map(([, sheet]) => sheet),
    [0, 1, 0],
  );
  for (const [size] of files) assert.equal(next(size).readUInt32LE(64), 0, 'no CSS in the file');
  assert.equal(from, calls[0]!.length);
  assert.deepEqual(
    found.map((e) => [e.id, e.file, e.line, e.column]),
    [
      ['first-screen-empty', 'src/about.tsx', 3, 8],
      ['first-screen-empty', 'src/more.tsx', 3, 8],
    ],
  );
  assert.match(found[0]!.message, /^screen "about": no visible first frame on ios:/);
});

test('without a screen that is the same on every device the tool does not start', () => {
  const start = () => assert.fail('started');
  assert.deepEqual(emptyFirstScreens([], 'ios', start), []);
  // The render asked for the color scheme, so dark mode can have another tree.
  assert.deepEqual(emptyFirstScreens([screen('home', true)], 'ios', start), []);
  const found = emptyFirstScreens([screen('home', true), screen('about')], 'ios', () => '[true]');
  assert.deepEqual(
    found.map((e) => e.file),
    ['src/about.tsx'],
  );
});

test('the error names only the ways out that this app has', () => {
  const way = (given: Partial<Parameters<typeof unbakeWay>[0]>) =>
    unbakeWay({ declared: false, route: false, router: false, strong: false, ...given });
  assert.equal(way({ strong: true }), undefined, 'React or Strong Octane without a router');
  assert.equal(way({ router: true }), undefined, 'the notFound screen of a router');
  assert.equal(way({}), 'bake: false in bake.config.ts');
  assert.match(way({ route: true, router: true, strong: true })!, /createRouter/);
  assert.match(way({ declared: true, route: true, router: true, strong: true })!, /in screens of bake\.config\.ts/);
  const none = emptyScreenMessage('ios', { prefix: '' });
  assert.doesNotMatch(none, /bake: false/);
  assert.match(none, /allowEmptyFirstScreen: true in bake\.config\.ts/);
  assert.match(
    emptyScreenMessage('ios', { prefix: '', unbake: way({}) }),
    /, or set bake: false in bake\.config\.ts\./,
  );
});
