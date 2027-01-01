// Element handles on native targets (element-api.js): the box reads a headless UI library makes,
// with the types CSSOM View gives them on the web.
import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { installElementApi } from './element-api.js';

/** A handle over one layout record, as __bakeElement's op 0 returns it (17 numbers). */
function handle(geometry: number[]) {
  const g = { __bakeElement: (op: number) => (op === 0 ? geometry : undefined) };
  const { proto } = installElementApi(g, (id: number) => ({ id }));
  return Object.assign(Object.create(proto), { id: 1 });
}

// A 218px box at x 185.43 on a 2.625x screen, laid out at 217.905 CSS px, in a 411.43px page.
const box = [
  185.43,
  40.2,
  217.905,
  96.38,
  185.43,
  40.2,
  217.905,
  96.38,
  1,
  1,
  215.905,
  94.38,
  0,
  12.5,
  411.43,
  300.6,
  NaN,
];

test('offset, client and scroll sizes are integers, as the web rounds them', () => {
  const el = handle(box);
  assert.deepEqual([el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight], [185, 40, 218, 96]);
  assert.deepEqual([el.clientLeft, el.clientTop, el.clientWidth, el.clientHeight], [1, 1, 216, 94]);
  assert.deepEqual([el.scrollWidth, el.scrollHeight], [411, 301]);
});

test('the bounding box and the scroll position keep their fractions', () => {
  const el = handle(box);
  const r = el.getBoundingClientRect();
  assert.deepEqual([r.x, r.y, r.width, r.height], [185.43, 40.2, 217.905, 96.38]);
  assert.equal(el.scrollTop, 12.5);
  assert.equal(el.offsetParent, null);
});

test('offsetParent resolves the cached handle for slot 16 (including root id 0)', () => {
  const handles = new Map<number, { id: number }>();
  const getEl = (id: number) => {
    let el = handles.get(id);
    if (!el) handles.set(id, (el = { id }));
    return el;
  };
  let geom = [...box];
  geom[16] = 42;
  const g = { __bakeElement: (op: number) => (op === 0 ? geom : undefined) };
  const { proto } = installElementApi(g, getEl);
  const el = Object.assign(Object.create(proto), { id: 1 });
  assert.equal(el.offsetParent, getEl(42));
  geom[16] = 0;
  assert.equal(el.offsetParent, getEl(0));
  geom[16] = NaN;
  assert.equal(el.offsetParent, null);
});

test('ownerDocument.documentElement and ownerDocument.body throw TypeError on read and write', () => {
  const g: Record<string, any> = {
    __bakeElement: () => null,
  };
  const api = installElementApi(g, () => null);
  const el = Object.create(api.proto);
  el.id = 1;
  const doc = el.ownerDocument;

  assert.equal(doc.activeElement, null);
  for (const prop of ['documentElement', 'body']) {
    assert.throws(() => doc[prop], {
      name: 'TypeError',
      message: /<View>\/<view>.*Appearance/,
    });
    assert.throws(
      () => {
        doc[prop] = {};
      },
      {
        name: 'TypeError',
        message: /<View>\/<view>.*Appearance/,
      },
    );
  }
  assert.equal(g.__bakePageHtml, undefined);
  assert.equal(g.__bakePageBody, undefined);
});

test('a listener that throws does not stop the next one of its element', () => {
  const { proto, runRefListeners } = installElementApi({ __bakeElement: () => true }, (id: number) => ({ id }));
  const el = Object.assign(Object.create(proto), { id: 1 });
  const seen: string[] = [];
  const logged: unknown[] = [];
  const { error } = console;
  console.error = (...args) => void logged.push(...args);
  onTestFinished(() => void (console.error = error));
  for (const name of ['first', 'second', 'third', 'last']) {
    el.addEventListener('click', (event: any) => {
      seen.push(name);
      if (name === 'third') event.__immediate = true; // What stopImmediatePropagation() sets.
      throw name;
    });
  }
  const run = () => runRefListeners(1, 'click', { currentTarget: el });
  assert.throws(run, (thrown) => thrown === 'first');
  assert.deepEqual(seen, ['first', 'second', 'third']);
  assert.deepEqual(logged, ['Uncaught second', 'Uncaught third']);
});
