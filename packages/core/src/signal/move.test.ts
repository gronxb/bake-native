// A node the renderer moves, or takes out and puts back, stays on the native screen. The host tree is
// compared with a plain list model after every batch. The core removes a node for good, with its whole
// subtree, and refuses it afterwards (bake-core/src/doc/tree.rs), and the mock host does the same.
import { expect, test } from 'vitest';
import { insertNative } from './host-tree.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { CUSTOM_TYPE, STYLE_KEY, TAG_ID } from './style-keys.js';

const ROOT = 0;

/** A session, and the model it is compared with: the child ids of each node in order, and the texts. */
function page(options = {}) {
  const host = createMockHost(options);
  const session = createSignalSession({ ...host, platform: 'ios' });
  const root = { dispatchEvent() {}, eventScope: (_, fn) => fn() };
  const kids = new Map([[ROOT, []]]);
  const texts = new Map();
  const parentOf = (id) => [...kids].find(([, list]) => list.includes(id))?.[0];
  const detach = (id) => {
    const from = parentOf(id);
    if (from !== undefined) kids.get(from).splice(kids.get(from).indexOf(id), 1);
  };
  const track = (c) => {
    if (c.op === 'create') {
      kids.set(c.id, []);
      if (c.type === '#text') texts.set(c.id, c.props.value);
    } else if (c.op === 'recreate') kids.set(c.id, []);
    else if (c.op === 'insert' || c.op === 'move') {
      detach(c.id);
      const list = kids.get(c.parent ?? ROOT);
      list.splice(c.before == null ? list.length : list.indexOf(c.before), 0, c.id);
    } else if (c.op === 'remove' || c.op === 'destroy') detach(c.id);
  };
  // Neighbouring texts share one native text, so a run of them is one entry.
  const expected = (id) =>
    kids.get(id).reduce((out, child) => {
      const text = texts.get(child);
      if (text === undefined) out.push([child, expected(child)]);
      else if (typeof out.at(-1) === 'string') out[out.length - 1] += text;
      else out.push(text);
      return out;
    }, []);
  const shown = (h) =>
    h.children.map((child) =>
      child.attrs.has('data-bake-text') ? child.text : [session.byKey.get(child._key)?.id, shown(child)],
    );
  const run = (...commands) => {
    commands.forEach(track);
    session.applyBatch({ commands }, root, (id) => ({ id }));
  };
  return {
    host,
    session,
    kids,
    parentOf,
    run,
    check: () => expect(shown(session.rootRec.handle)).toEqual(expected(ROOT)),
    apply(...commands) {
      run(...commands);
      this.check();
    },
    handle: (id) => session.nodes.get(id).handle,
  };
}

const view = (id, parent = ROOT) => [
  { op: 'create', id, type: 'View', props: {} },
  { op: 'insert', id, parent: parent || null },
];
const text = (id, value, parent) => [
  { op: 'create', id, type: '#text', props: { value } },
  { op: 'insert', id, parent },
];
const move = (id, before = null, parent = null) => ({ op: 'move', id, parent, before });

/** Three rows with a child each: 1 (11), 2 (12), 3 (13). */
const rows = () => {
  const p = page();
  p.apply(...[1, 2, 3].flatMap((id) => [...view(id), ...view(id + 10, id)]));
  return p;
};

for (const [name, moves] of [
  ['the first child', [move(1)]],
  ['the last child', [move(3, 1)]],
  ['the middle child', [move(2, 1)]],
  ['all children in reverse', [move(3, 1), move(2, 1)]],
])
  test('moving ' + name + ' keeps every view', () => {
    const p = rows();
    const created = p.host._stats.nodesCreated;
    const views = [1, 2, 3, 11, 12, 13].map(p.handle);
    p.apply(...moves);
    expect([1, 2, 3, 11, 12, 13].map(p.handle)).toEqual(views);
    expect(p.host._stats.nodesCreated).toBe(created);
  });

/** The native calls that `act` makes. */
const callsOf = (p, act) => {
  const calls = [];
  for (const name of ['insert', 'remove', 'create', 'text', 'style', 'attr', 'handlers']) {
    const real = p.session.bn[name];
    p.session.bn[name] = (...args) => (calls.push(name), real(...args));
  }
  act();
  return calls;
};

test('a pure move is one insert, with no removal and nothing done to the children', () => {
  const p = rows();
  expect(callsOf(p, () => p.apply(move(3, 1)))).toEqual(['insert']);
});

test('removing and destroying a row is one native removal, also when a child is destroyed on its own', () => {
  const p = rows();
  const drop = [{ op: 'remove', id: 3, parent: null }, ...[3, 13].map((id) => ({ op: 'destroy', id }))];
  expect(callsOf(p, () => p.apply(...drop))).toEqual(['remove']);
});

const gone = { op: 'remove', id: 3, parent: null };
const back = { op: 'insert', id: 3, parent: null, before: 1 };
for (const [name, commands] of [
  ['gets a new child', [gone, ...view(4, 3), back]],
  ['gives a child to another parent', [gone, move(13, null, 2), back]],
  ['is destroyed, and its child moves to another parent', [gone, { op: 'destroy', id: 3 }, move(13, null, 2)]],
  ['gets a new property', [gone, { op: 'update', id: 3, props: { className: 'new' } }, back]],
  ['goes under its former sibling', [gone, { op: 'insert', id: 3, parent: 2 }, move(2, 1)]],
])
  test('in the batch that removes it, a node ' + name, () => rows().apply(...commands));

test('a move to another parent keeps the view', () => {
  const p = rows();
  const views = [3, 13].map(p.handle);
  p.apply(move(3, 11, 1));
  expect([3, 13].map(p.handle)).toEqual(views);
});

test('a move into a parent that is not mounted yet shows the node when the parent is', () => {
  const p = rows();
  p.apply({ op: 'create', id: 4, type: 'View', props: {} }, move(3, null, 4));
  p.apply({ op: 'insert', id: 4, parent: null });
});

test('a node that is removed and inserted again is shown, with its children', () => {
  const p = rows();
  p.apply(...text(20, 'inside', 13));
  p.apply({ op: 'remove', id: 3, parent: null });
  p.apply({ op: 'insert', id: 3, parent: null, before: 1 });
  p.apply({ op: 'remove', id: 13, parent: 3 }, { op: 'insert', id: 13, parent: 2 });
});

test('a node made again gets its new native properties', () => {
  const p = page();
  const props = { className: 'card', role: 'button', style: { width: 10 } };
  p.apply({ op: 'create', id: 1, type: 'View', props }, { op: 'insert', id: 1 });
  const state = ({ className, attrs, styles }) => ({ className, attrs, styles });
  const before = state(p.handle(1));
  p.apply({ op: 'remove', id: 1 }, { op: 'insert', id: 1 });
  expect(state(p.handle(1))).toEqual(before);
});

/** A row (1) with `props` in it (2), taken out and put back. */
const again = (type, props, between = (_p) => {}) => {
  const p = page();
  p.apply(...view(1), { op: 'create', id: 2, type, props }, { op: 'insert', id: 2, parent: 1 });
  between(p);
  p.apply({ op: 'remove', id: 1 });
  p.apply({ op: 'insert', id: 1 });
  return p;
};

test('a node made again shows what was typed and checked, unless its props say it', () => {
  const type = (value) => (p) => p.session.setControlValue(2, value);
  expect(again('bake-textinput', { defaultValue: 'a' }, type('typed')).handle(2).attrs.get('value')).toBe('typed');
  expect(again('bake-textinput', { value: 'a' }, type('typed')).handle(2).attrs.get('value')).toBe('a');
  const check = (p) => (p.session.nodes.get(2).lastChecked = false);
  const box = { customTypeId: CUSTOM_TYPE.Checkbox, defaultChecked: true };
  expect(again('bake-custom', box, check).handle(2).attrs.get('checked')).toBe(undefined);
});

test('a hidden node that is made again stays hidden', () => {
  const p = again('View', {}, (q) => q.run({ op: 'visibility', id: 2, state: 'hidden' }));
  expect(p.handle(2).styles.get(STYLE_KEY.display)?.value).toBe(3);
});

test('an open Modal that is made again opens again, and closes with Back once', () => {
  const p = page();
  p.apply(...view(1), { op: 'create', id: 2, type: 'bake-modal', props: { visible: true } });
  p.apply({ op: 'insert', id: 2, parent: 1 });
  const entries = () => p.session.closeStack.filter((e) => e.kind === 'overlay').map((e) => e.id);
  expect(entries()).toEqual([2]);
  p.apply({ op: 'remove', id: 1 });
  expect(entries()).toEqual([]);
  p.apply({ op: 'insert', id: 1 });
  expect(entries()).toEqual([2]);
  expect(p.handle(2).modalOpen).toBe(true);
});

test('an svg that is made again gets its drawing again', () => {
  const p = page();
  const svg = { op: 'create', id: 1, type: 'svg', props: { viewBox: '0 0 1 1' } };
  p.run(svg, { op: 'create', id: 2, type: 'path', props: { d: 'M0 0' } });
  p.run({ op: 'insert', id: 2, parent: 1 }, { op: 'insert', id: 1 });
  const drawing = p.handle(1).customPayload;
  expect(drawing).toContain('M0 0');
  p.run({ op: 'remove', id: 1 }, { op: 'insert', id: 1 });
  expect(p.handle(1).customPayload).toBe(drawing);
});

test('focus and the scroll offset end with the view of a removed node', () => {
  const p = again('bake-textinput', {}, (q) => {
    q.session.focus(2);
    Object.assign(q.session.nodes.get(1), { scrollTop: 40, scrollLeft: 4 });
  });
  expect(p.session.activeElementId).toBe(null);
  expect(p.session.nodes.get(1)).toMatchObject({ scrollTop: 0, scrollLeft: 0 });
});

test('an insert that the native tree refuses throws, with the reason', () => {
  const bn = createMockHost();
  const [a, b, c, gone] = [1, 2, 3, 4].map(() => bn.create(TAG_ID.View));
  insertNative(bn, bn.root(), a);
  insertNative(bn, a, b);
  insertNative(bn, a, gone);
  bn.remove(a, gone);
  expect(() => insertNative(bn, a, gone)).toThrow('the node was removed');
  expect(() => insertNative(bn, gone, c)).toThrow('the parent was removed');
  expect(() => insertNative(bn, bn.root(), c, b)).toThrow('the next sibling is not in this parent');
  expect(() => insertNative(bn, b, a)).toThrow('the parent is inside the node');
  expect(bn.root().children).toEqual([a]);
});

test('the children of a recreated node can be inserted into it', () => {
  const p = rows();
  p.apply({ op: 'recreate', id: 3, type: 'View', props: {} }, { op: 'insert', id: 13, parent: 3 });
});

test('a text moves past an element, and an element past texts', () => {
  const p = page();
  p.apply(...view(1), ...text(2, 'a', 1), ...view(3, 1), ...text(4, 'b', 1), ...view(5, 1), ...text(6, 'c', 1));
  p.apply(move(2, 5, 1));
  p.apply(move(3, null, 1));
  p.apply(move(5, 4, 1));
  p.apply(move(6, 2, 1));
});

test('a text moves to another parent', () => {
  const p = page();
  p.apply(...view(1), ...view(2), ...text(3, 'a', 1), ...view(4, 1), ...text(5, 'b', 1), ...view(6, 2));
  p.apply(move(5, 6, 2));
  p.apply(move(3, null, 2));
});

test('an element moves into a Text that shows its text itself', () => {
  const p = rows();
  const created = [
    { op: 'create', id: 4, type: 'Text', props: {} },
    { op: 'insert', id: 4 },
  ];
  p.run(...created, ...text(5, 'plain', 4));
  expect(p.handle(4).text).toBe('plain');
  p.apply(move(3, 5, 4));
  expect(p.handle(4).text).toBe('');
});

test('a view that moves into a host with a payload leaves the page', () => {
  const p = page();
  p.run(
    { op: 'create', id: 1, type: 'swiftui-host', props: {} },
    { op: 'insert', id: 1 },
    { op: 'create', id: 2, type: 'svg', props: {} },
    { op: 'insert', id: 2 },
    ...view(3),
    { op: 'create', id: 4, type: 'svg', props: {} },
    { op: 'insert', id: 4, parent: 3 },
  );
  const inner = p.handle(4);
  p.run(move(4, null, 2));
  expect(inner.removed).toBe(true);
  expect(p.handle(4)).toBe(null);
  p.run(move(4, null, 3));
  expect(p.handle(3).children).toEqual([p.handle(4)]);
});

test('an open Modal and a focused field keep their views in a moved row', () => {
  const p = rows();
  p.apply(
    { op: 'create', id: 4, type: 'bake-textinput', props: { defaultValue: 'typed' } },
    { op: 'insert', id: 4, parent: 13 },
    { op: 'create', id: 5, type: 'bake-modal', props: { visible: true } },
    { op: 'insert', id: 5, parent: 13 },
  );
  p.session.focus(4);
  const [field, modal] = [4, 5].map(p.handle);
  p.apply(move(3, 1));
  expect([4, 5].map(p.handle)).toEqual([field, modal]);
  expect([field.focused, modal.modalOpen]).toEqual([true, true]);
});

for (let seed = 1; seed <= 40; seed++)
  test('random inserts, moves and removes match a list, seed ' + seed, () => {
    let state = seed * 2654435761;
    const pick = (n) => ((state = (Math.imul(state ^ (state >>> 15), 1597334677) + 12345) >>> 0) >>> 8) % n;
    const p = page();
    let next = 1;
    const away = [];
    for (let step = 0; step < 60; step++) {
      const views = [...p.kids.keys()].filter(
        (id) => id === ROOT || (p.session.nodes.get(id)?.type === 'View' && !away.includes(id)),
      );
      const inside = (id, root) => id === root || (id !== undefined && id !== ROOT && inside(p.parentOf(id), root));
      const place = (op, id) => {
        const targets = views.filter((v) => !inside(v, id));
        const parent = targets[pick(targets.length)];
        const list = p.kids.get(parent).filter((c) => c !== id);
        // A text sits only in a view: the root holds elements.
        const before = list.length && pick(3) ? list[pick(list.length)] : null;
        return { op, id, parent: parent || null, before };
      };
      const placed = [...p.kids.keys()].filter((id) => p.parentOf(id) !== undefined);
      const kind = pick(10);
      if (kind < 4 || placed.length < 3) {
        const id = next++;
        const isText = pick(3) === 0;
        p.apply({ op: 'create', id, type: isText ? '#text' : 'View', props: isText ? { value: `t${id} ` } : {} });
        p.apply(place('insert', id));
      } else if (kind < 8) p.apply(place('move', placed[pick(placed.length)]));
      else if (away.length && kind === 8) p.apply(place('insert', away.pop()));
      else {
        const id = placed[pick(placed.length)];
        // What is inside a removed node goes away with it and comes back with it.
        const parent = p.parentOf(id);
        if (away.length || [...p.kids.keys()].some((k) => away.includes(k))) continue;
        away.push(id);
        p.apply({ op: 'remove', id, parent: parent || null });
        p.apply(place('insert', away.pop()));
      }
    }
  });
