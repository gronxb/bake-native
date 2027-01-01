import assert from 'node:assert/strict';
import { createMockHost } from '@bake-native/core/host';
import { test } from 'vitest';
import { type BakedScreen, emptyFirstScreens, emptyScreenMessage, screenOf, unbakeWay } from './first-screen-empty.ts';

const screen = (name: string, readsColorScheme = false): BakedScreen => {
  const mockBn: any = createMockHost({ platform: 'ios' });
  mockBn._stats.readsColorScheme = readsColorScheme;
  return {
    preview: { mockBn, css: `.${name} { color: red; }` },
    at: { file: `src/${name}.tsx`, line: 3, column: 8 },
    prefix: `screen "${name}": `,
  };
};

test('the core gets every screen in one call, and its answer becomes an error at the component', () => {
  const calls: Buffer[] = [];
  const found = emptyFirstScreens(
    [screen('home'), screen('about', true), screen('more')],
    'ios',
    [800, 600],
    (input) => {
      calls.push(input);
      return '[[],["light"],["light","dark"]]';
    },
  );
  assert.equal(calls.length, 1);
  const end = calls[0]!.indexOf('\n');
  const head = JSON.parse(calls[0]!.subarray(0, end).toString());
  assert.deepEqual([head.width, head.height, head.insets], [393, 852, [59, 0, 34, 0]]);
  assert.deepEqual(
    head.screens.map((s: any) => s.lightOnly),
    [false, true, false],
  );
  let from = end + 1;
  for (const [i, name] of ['home', 'about', 'more'].entries()) {
    const file = calls[0]!.subarray(from, (from += head.screens[i].bytes));
    assert.ok(file.includes(`.${name} {`), name);
  }
  assert.equal(from, calls[0]!.length);
  assert.deepEqual(
    found.map((e) => [e.id, e.file, e.line, e.column]),
    [
      ['first-screen-empty', 'src/about.tsx', 3, 8],
      ['first-screen-empty', 'src/more.tsx', 3, 8],
    ],
  );
  assert.match(found[0]!.message, /^screen "about": no visible first frame on ios in light mode:/);
  assert.match(found[1]!.message, /in light and dark mode:/);
});

test('an app without a baked screen does not start the tool', () => {
  assert.deepEqual(
    emptyFirstScreens([], 'ios', [800, 600], () => assert.fail('started')),
    [],
  );
});

test('a desktop screen has the size of the window', () => {
  assert.deepEqual(screenOf('mac', [1024, 700]), { width: 1024, height: 700, dpr: 1, insets: [0, 0, 0, 0] });
  assert.equal(screenOf('android', [1024, 700]).width, 393);
  assert.match(emptyScreenMessage('windows', ['dark'], { prefix: '' }), /on windows in dark mode/);
});

test('the error names only the ways out that this app has', () => {
  const way = (given: Partial<Parameters<typeof unbakeWay>[0]>) =>
    unbakeWay({ declared: false, route: false, router: false, strong: false, ...given });
  assert.equal(way({ strong: true }), undefined, 'React or Strong Octane without a router');
  assert.equal(way({ router: true }), undefined, 'the notFound screen of a router');
  assert.equal(way({}), 'bake: false in bake.config.ts');
  assert.match(way({ route: true, router: true, strong: true })!, /createRouter/);
  assert.match(way({ declared: true, route: true, router: true, strong: true })!, /in screens of bake\.config\.ts/);
  const none = emptyScreenMessage('ios', ['light'], { prefix: '' });
  assert.doesNotMatch(none, /bake: false/);
  assert.match(none, /allowEmptyFirstScreen: true in bake\.config\.ts/);
  assert.match(
    emptyScreenMessage('ios', ['light'], { prefix: '', unbake: way({}) }),
    /, or set bake: false in bake\.config\.ts\./,
  );
});
