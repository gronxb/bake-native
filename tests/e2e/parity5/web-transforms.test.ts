import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { exactGeometry } from './exact-geometry.ts';
import { MEASURE } from './web.ts';

afterEach(() => vi.unstubAllGlobals());

// Exercise the self-contained page callback with a parent and child, without a browser install.
function measure(style: Record<string, string>) {
  const element = {
    tagName: 'DIV',
    childNodes: [],
    matches: () => false,
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
  };
  const root = { children: [] as unknown[] };
  const parent = { ...element, parentElement: root, children: [] as unknown[] };
  root.children.push(parent);
  parent.children.push({ ...element, parentElement: parent, children: [] });
  const css = {
    color: 'black',
    backgroundColor: 'transparent',
    textShadow: 'none',
    overflowX: 'visible',
    overflowY: 'visible',
    getPropertyValue: () => '',
  };
  vi.stubGlobal('window', { scrollX: 0, scrollY: 0 });
  vi.stubGlobal('innerWidth', 100);
  vi.stubGlobal('innerHeight', 100);
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('document', {
    documentElement: { scrollWidth: 100, scrollHeight: 100 },
    body: {
      children: [root],
      querySelectorAll: () => [],
      style: { getPropertyValue: () => '', getPropertyPriority: () => '' },
    },
    getElementById: () => root,
    querySelectorAll: () => [],
    createElement: () => ({ getContext: () => null }),
  });
  vi.stubGlobal('getComputedStyle', (el: unknown) =>
    el === parent ? { ...css, ...style } : { ...css, transform: 'none' },
  );
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      is2D = true;
      isIdentity: boolean;
      constructor(value?: string) {
        this.isIdentity = !value;
      }
    },
  );
  return MEASURE().nodes;
}

test.each([
  ['transform', 'matrix(1, 0, 0, 1, 0, 2)'],
  ['translate', '0px 2px'],
  ['rotate', '45deg'],
  ['scale', '1.1'],
])('%s marks the box and its descendants for paint and exact geometry', (property, value) => {
  const web = measure({ transform: 'none', [property]: value });
  assert.deepEqual(
    web.map((n) => n.transformed),
    [true, true],
  );
  const native = web.map(({ path, rect }) => ({ path, rect, transformed: true }));
  assert.deepEqual(exactGeometry(native, web, new Set()).differences, []);
});

test.each(['none', '', undefined])('inactive transform values (%s) leave both boxes untransformed', (value) => {
  const web = measure(value === undefined ? {} : { transform: value, translate: value, rotate: value, scale: value });
  assert.deepEqual(
    web.map((n) => !!n.transformed || n.hasTransform),
    [false, false],
  );
});

test('explicit identity values affect paint snapping but leave native geometry unchanged', () => {
  const web = measure({ transform: 'none', translate: '0px', rotate: '0deg', scale: '1' });
  assert.deepEqual(
    web.map((n) => [n.transformed, n.hasTransform]),
    [
      [true, false],
      [true, false],
    ],
  );
});
