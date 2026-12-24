// What a removed node leaves behind. Shown again, it is equal to a page that was built with its last
// props: the model is that second page, so a value kept from before the removal is a difference.
// Destroyed, it holds nothing: the garbage collector is asked.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const page = () => {
  const session = createSignalSession({ ...createMockHost(), platform: 'ios' });
  const root = { dispatchEvent() {}, eventScope: (_, fn) => fn() };
  return { session, run: (...commands) => session.applyBatch({ commands }, root, (id) => ({ id })) };
};
type Page = ReturnType<typeof page>;

/** Everything the native tree shows, without the identity of its views. */
const shown = ({ _key, parent, children, ...view }) => ({ ...view, children: children.map(shown) });
const screen = (p: Page) => shown(p.session.rootRec.handle);

const create = (id, type, props, parent = null) => [
  { op: 'create', id, type, props },
  { op: 'insert', id, parent },
];
const move = (x) => ({ transform: { $$bakeTransform: [1, x, 0] } });
const points = (n) => new Float32Array([n, n + 1]);

// [type, the props before, the props after]. Each node sits in the row that is taken out.
const CASES: Record<string, [string, object, object]> = {
  style: ['View', { style: { width: 10, color: 'red' } }, { style: { height: 20 } }],
  'no style': ['View', { style: { width: 10 }, className: 'old', role: 'button' }, {}],
  class: ['View', { className: 'old' }, { className: 'new' }],
  attributes: ['View', { role: 'button', 'aria-label': 'old' }, { 'aria-label': 'new' }],
  text: ['#text', { value: 'old' }, { value: 'new' }],
  lines: ['Text', { numberOfLines: 3 }, { numberOfLines: 1 }],
  image: ['bake-image', { src: 'https://a.test/old.png' }, { src: 'https://a.test/new.png' }],
  field: ['bake-textinput', { value: 'old', placeholder: 'old' }, { value: 'new' }],
  'list settings': [
    'bake-list',
    { listItemCount: 100, listItemHeight: 40, listHorizontal: 1, listFlags: 3 },
    { listItemCount: 5, listItemHeight: 20 },
  ],
  'no list settings': ['bake-list', { listItemCount: 100, listItemHeight: 40 }, {}],
  'signal style': ['View', { style: move(5) }, { style: move(9) }],
};

const build = (type, props) => {
  const p = page();
  p.run(
    ...create(1, 'View', {}),
    ...create(2, type === '#text' ? 'Text' : 'View', {}, 1),
    ...create(3, type, props, 2),
  );
  return p;
};
const out = { op: 'remove', id: 1, parent: null };
const back = { op: 'insert', id: 1, parent: null };

for (const [name, [type, before, after]] of Object.entries(CASES)) {
  const update = { op: 'update', id: 3, props: after };
  test('a node that is shown again has no old ' + name, () => {
    const expected = screen(build(type, after));
    // The case shows something, so an old value would be seen.
    expect(screen(build(type, before))).not.toEqual(expected);
    for (const batches of [
      [[out, update, back]],
      [[out], [update], [back]],
      [[out, back, update]],
      [[update, out, back]],
      [[out], [back], [update]],
    ]) {
      const p = build(type, before);
      for (const commands of batches) p.run(...commands);
      expect(screen(p)).toEqual(expected);
    }
  });

  test('a new node with the id of a destroyed one has no old ' + name, () => {
    const destroy = [3, 2, 1].map((id) => ({ op: 'destroy', id }));
    const again = [
      ...create(1, 'View', {}),
      ...create(2, type === '#text' ? 'Text' : 'View', {}, 1),
      ...create(3, type, after, 2),
    ];
    for (const batches of [[[out, ...destroy, ...again]], [[out, ...destroy], again]]) {
      const p = build(type, before);
      for (const commands of batches) p.run(...commands);
      expect(screen(p)).toEqual(screen(build(type, after)));
    }
  });
}

test('a node that is shown again takes a direct write with its new value, not with the old one', () => {
  const p = build('bake-custom', { customTypeId: 1, points: points(1), lineColor: 'red' });
  p.run(out, back);
  const { hostMutations, nodes } = p.session;
  const props = { customTypeId: 1, points: points(1), lineColor: 'red', className: 'direct' };
  expect(hostMutations.commitPropUpdate(3, 'bake-custom', 'className', 'direct', props, {})).toBe(1);
  expect(nodes.get(3).handle.className).toBe('direct');
});

test('a handler that is taken away while the node is out is not asked for again', () => {
  const press = () => {};
  const p = build('View', {});
  const none = p.session.nodes.get(3).handle.handlers;
  p.session.registerRefListener(3, 'click', press);
  p.run(out, back);
  expect(p.session.nodes.get(3).handle.handlers).not.toBe(none);
  p.run(out);
  p.session.unregisterRefListener(3, 'click', press);
  p.run(back);
  expect(p.session.nodes.get(3).handle.handlers).toBe(none);
});

test('after an error in the middle of a batch, the next batch shows a removed node as new', () => {
  const [type, before, after] = CASES.style;
  for (const next of [[back], [{ op: 'destroy', id: 99 }], []]) {
    const p = build(type, before);
    const { bn } = p.session;
    const real = bn.create;
    bn.create = () => {
      throw new Error('no view');
    };
    // The node is out, and the batch stops before its end.
    const broken = [{ op: 'create', id: 9, type: 'View', props: {} }, out, { op: 'insert', id: 9, parent: null }];
    expect(() => p.run(...broken)).toThrow('no view');
    bn.create = real;
    p.run({ op: 'destroy', id: 9 }, ...next);
    if (next[0] !== back) p.run(back);
    expect(screen(p)).toEqual(screen(build(type, before)));
    p.run({ op: 'update', id: 3, props: after });
    expect(screen(p)).toEqual(screen(build(type, after)));
  }
});

test('an error right after a removal does not keep the old view either', () => {
  const p = build('View', { style: { width: 10 } });
  p.session.bn.insert = () => {
    throw new Error('no place');
  };
  expect(() => p.run(out, ...create(9, 'View', {}))).toThrow('no place');
  p.run(...[3, 2, 1, 9].map((id) => ({ op: 'destroy', id })));
  expect([...p.session.nodes.keys()]).toEqual([0]);
  expect(p.session.byKey.size).toBe(1);
});

setFlagsFromString('--expose-gc');
const collect: () => void = runInNewContext('gc');

/** Builds a row with large props and a handler, does `end`, and says which of them are still alive. */
const alive = async (end: (p: Page) => void) => {
  const p = page();
  const held = (() => {
    const [style, data, press] = [{ width: 1 }, points(1), () => data];
    p.run(...create(1, 'View', { style }), ...create(2, 'bake-custom', { customTypeId: 1, points: data }, 1));
    p.session.registerRefListener(2, 'click', press);
    const [row, child] = [1, 2].map((id) => p.session.nodes.get(id));
    return Object.entries({ style, data, press, row, child, view: child.handle }).map(
      ([name, value]) => [name, new WeakRef<object>(value)] as const,
    );
  })();
  end(p);
  // A WeakRef keeps its target until the current job ends.
  await new Promise((done) => setTimeout(done));
  collect();
  const names = held.filter(([, ref]) => ref.deref()).map(([name]) => name);
  // The session is still in use.
  expect(p.session.rootRec.handle.children.length).toBeLessThan(2);
  return names;
};
const destroy = [1, 2].map((id) => ({ op: 'destroy', id }));

test('after the batch that removes and destroys a row, nothing holds its data, handlers or views', async () => {
  expect(await alive((p) => p.run(out, ...destroy))).toEqual([]);
  expect(await alive((p) => p.run(...destroy))).toEqual([]);
  expect(await alive((p) => (p.run(out), p.run(...destroy)))).toEqual([]);
});

test('a removed row that is not destroyed keeps its props to be shown again, but no view', async () => {
  const names = await alive((p) => p.run(out));
  expect(names).toContain('press');
  expect(names).not.toContain('view');
});
