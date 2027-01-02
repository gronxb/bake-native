import { CUSTOM_TYPE } from '@bake-native/core/host';
import assert from 'node:assert/strict';
import { onTestFinished, test, vi } from 'vitest';
import {
  Component,
  createElement as h,
  Suspense,
  use,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useState,
} from 'react';
import * as transformMod from '../../core/src/transform.js';
const { isTransformOnlyUpdate, isTransformValue, transform } = transformMod as any;
import { host as checkedHost } from './checked-host.js';
import { reactRenderer } from './native-reconciler.js';
import { isHostError } from '../../../tests/fail-closed/fixtures.ts';

function nativeRoot() {
  const batches = [];
  const handles = new Map();
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_, id) {
      if (!handles.has(id)) handles.set(id, { id });
      return handles.get(id);
    },
    prepareBatch: (_, batch) => ({ apply: () => batches.push(batch) }),
  });
  return { root, batches, handles };
}

test('the baked commit matches the first live frame before refs, layout and passive updates', () => {
  const { root, batches, handles } = nativeRoot();
  const lifecycle = [];
  const ref = (handle) => {
    lifecycle.push(handle);
  };
  function Screen() {
    const [count, setCount] = useState(0);
    useInsertionEffect(() => {
      lifecycle.push('insertion');
    }, []);
    useLayoutEffect(() => {
      lifecycle.push('layout');
      setCount((x) => x + 1);
    }, []);
    useEffect(() => {
      lifecycle.push('effect');
      setCount((x) => x + 1);
      return () => {
        lifecycle.push('cleanup');
      };
    }, []);
    return h('bake-container', { ref }, String(count));
  }

  const first = root.prepare(Screen, {}).batch;
  assert.deepEqual(lifecycle, []);
  assert.deepEqual(batches, []);
  root.render(Screen, {});
  assert.deepEqual(batches[0], first);
  assert.equal(first.commands.find((c) => c.type === '#text').props.value, '0');
  assert.equal(batches.at(-1).commands.at(-1).props.value, '2');
  assert.deepEqual(lifecycle, ['insertion', handles.get(1), 'layout', 'effect']);
  root.dispose();
  assert.deepEqual(lifecycle.slice(-2), [null, 'cleanup']);
  root.dispose();
  root.runInput(() => assert.fail('a disposed root received native input'));
  assert.throws(() => root.render(Screen, {}), /disposed React root/);
});

test('a boolean on an aria- or data- attribute is sent as its text, as react-dom writes it', () => {
  const { root, batches } = nativeRoot();
  function Screen({ open }) {
    return h('bake-container', { 'aria-expanded': open, 'data-open': open, disabled: open, hidden: false }, 'Menu');
  }
  root.render(Screen, { open: true });
  const props = () => batches.at(-1).commands.find((c) => c.props && 'aria-expanded' in c.props).props;
  assert.deepEqual(
    [props()['aria-expanded'], props()['data-open'], props().disabled, props().hidden],
    ['true', 'true', true, false],
  );
  root.render(Screen, { open: false });
  assert.deepEqual([props()['aria-expanded'], props()['data-open'], props().disabled], ['false', 'false', false]);
  root.dispose();
});

test('the optional native commit finishes after batch submission and before React layout effects', () => {
  const calls = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    updates: { classify() {} },
    prepareBatch: (_, batch) => ({
      apply() {
        calls.push('batch ' + batch.version);
      },
    }),
    finishReactCommit() {
      calls.push('native frames applied');
    },
  });
  function Screen({ width }) {
    useLayoutEffect(() => {
      calls.push('layout effect ' + width);
    }, [width]);
    return h('bake-container', { style: { width } });
  }
  root.prepare(Screen, { width: 10 });
  assert.deepEqual(calls, []);
  root.render(Screen, { width: 10 });
  root.render(Screen, { width: 20 });
  root.render(Screen, { width: 20 });
  assert.deepEqual(calls, [
    'batch 1',
    'native frames applied',
    'layout effect 10',
    'batch 2',
    'native frames applied',
    'layout effect 20',
  ]);
  root.dispose();
});

test("onChange of a text field, textarea or range is on input, as React DOM's; a checkbox, radio or select keeps change", () => {
  const { root, batches } = nativeRoot();
  const calls = [];
  const on = (name) => (e) => calls.push(name + ':' + e.value);
  function Screen() {
    return h(
      'bake-container',
      {},
      h('bake-textinput', { id: 'text', onChange: on('text') }),
      h('bake-textinput', { id: 'search', type: 'search', onInput: on('search-input'), onChange: on('search-change') }),
      h('bake-textinput', { multiline: true, id: 'area', onChange: on('area') }),
      h('bake-slider', { id: 'range', onChange: on('range') }),
      h('bake-custom', { id: 'box', customTypeId: CUSTOM_TYPE.Checkbox, onChange: on('box') }),
      h('bake-custom', { id: 'radio', customTypeId: CUSTOM_TYPE.Radio, onChange: on('radio') }),
      h('bake-custom', { customTypeId: CUSTOM_TYPE.Select, id: 'pick', onChange: on('pick') }),
    );
  }
  root.render(Screen, {});
  const commands = batches[0].commands;
  const node = (id) => commands.find((c) => c.op === 'create' && c.props.id === id).id;
  const types = (id) => commands.filter((c) => c.op === 'event' && c.id === node(id)).map((c) => c.type);
  assert.deepEqual(['text', 'search', 'area', 'range', 'box', 'radio', 'pick'].map(types), [
    ['input'],
    ['input'],
    ['input'],
    ['input'],
    ['change'],
    ['change'],
    ['change'],
  ]);
  const listener = (id) => commands.find((c) => c.op === 'event' && c.id === node(id)).listener.id;
  // One input event runs onInput, then onChange (React DOM's order).
  root.dispatchEvent(listener('search'), { type: 'input', value: 'a' });
  root.dispatchEvent(listener('text'), { type: 'input', value: 'b' });
  assert.deepEqual(calls, ['search-input:a', 'search-change:a', 'text:b']);
  root.dispose();
});

test('React checkbox and radio bind onClick independently of onChange', () => {
  const { root, batches } = nativeRoot();
  const calls = [];
  function Screen() {
    return h(
      'bake-container',
      {},
      h('bake-custom', {
        id: 'cb-click',
        customTypeId: CUSTOM_TYPE.Checkbox,
        onClick: (e: { target: { checked: boolean } }) => calls.push('cb:' + e.target.checked),
      }),
      h('bake-custom', {
        id: 'radio-click',
        customTypeId: CUSTOM_TYPE.Radio,
        onClick: (e: { target: { checked: boolean } }) => calls.push('radio:' + e.target.checked),
      }),
      h('bake-custom', {
        id: 'cb-both',
        customTypeId: CUSTOM_TYPE.Checkbox,
        onClick: () => calls.push('both:click'),
        onChange: () => calls.push('both:change'),
      }),
    );
  }
  root.render(Screen, {});
  const commands = batches[0].commands;
  const node = (id) => commands.find((c) => c.op === 'create' && c.props.id === id).id;
  const eventsOf = (id) => commands.filter((c) => c.op === 'event' && c.id === node(id));
  assert.deepEqual(
    ['cb-click', 'radio-click', 'cb-both'].map((id) => eventsOf(id).map((c) => c.type)),
    [['click'], ['click'], ['click', 'change']],
  );
  const lid = (id, type) => eventsOf(id).find((c) => c.type === type).listener.id;
  root.dispatchEvent(lid('cb-click', 'click'), { type: 'click', target: { checked: true } });
  root.dispatchEvent(lid('radio-click', 'click'), { type: 'click', target: { checked: true } });
  root.dispatchEvent(lid('cb-both', 'click'), { type: 'click', target: { checked: true } });
  root.dispatchEvent(lid('cb-both', 'change'), { type: 'change', target: { checked: true } });
  assert.deepEqual(calls, ['cb:true', 'radio:true', 'both:click', 'both:change']);
  root.dispose();
});

test('keyed siblings move or insert in order; removed descendants and stale native deliveries are released', () => {
  const { root, batches } = nativeRoot();
  const calls = [];
  function Screen({ items, label }) {
    return h(
      'bake-container',
      {},
      items.map((key) =>
        h(
          'bake-container',
          {
            key,
            id: key,
            onClick: () => calls.push(label + key),
          },
          key,
        ),
      ),
    );
  }
  root.render(Screen, { items: ['a', 'b', 'c'], label: '1' });
  const initial = batches[0].commands;
  const node = (key) => initial.find((c) => c.op === 'create' && c.props.id === key).id;
  const listener = (key) => initial.find((c) => c.op === 'event' && c.id === node(key)).listener.id;
  const textChild = (key) => initial.find((c) => c.op === 'insert' && c.parent === node(key)).id;
  root.render(Screen, { items: ['x', 'c', 'a'], label: '2' });
  const changes = batches[1].commands;
  const newId = changes.find((c) => c.op === 'create' && c.props.id === 'x').id;
  assert.ok(changes.some((c) => c.op === 'insert' && c.id === newId && c.before === node('c')));
  assert.ok(changes.some((c) => c.op === 'move' && c.id === node('a') && c.before === null));
  assert.deepEqual(
    changes.filter((c) => c.op === 'destroy').map((c) => c.id),
    [textChild('b'), node('b')],
  );
  assert.ok(!changes.some((c) => c.op === 'event' && c.id === node('a')));
  root.dispatchEvent(listener('a'), {});
  root.dispatchEvent(listener('b'), {});
  assert.deepEqual(calls, ['2a']);
});

test('keyed row rotations keep the same handles and move the shorter block of siblings', () => {
  const { root, batches } = nativeRoot();
  const refs = [];
  const ref = (handle) => {
    refs.push(handle);
  };
  const rows = Array.from({ length: 1000 }, (_, i) => i);
  function Screen({ rows }) {
    return h(
      'bake-container',
      {},
      rows.map((key) => h('bake-textinput', { key, id: String(key), ref: key === 999 ? ref : null })),
    );
  }
  root.render(Screen, { rows });
  const initial = batches[0].commands.filter((c) => c.op === 'create' && c.type === 'bake-textinput');
  const id = (key) => initial[key].id;
  const order = initial.map((c) => c.id);

  function reorder(next: any, expectedMoves?: any) {
    root.render(Screen, { rows: next });
    const moves = batches.at(-1).commands;
    if (expectedMoves !== undefined) assert.equal(moves.length, expectedMoves);
    for (const move of moves) {
      assert.equal(move.op, 'move');
      assert.ok(order.includes(move.id));
      order.splice(order.indexOf(move.id), 1);
      assert.ok(move.before === null || order.includes(move.before));
      order.splice(move.before === null ? order.length : order.indexOf(move.before), 0, move.id);
    }
    assert.deepEqual(order, next.map(id));
    assert.deepEqual(
      refs.map((handle) => handle.id),
      [id(999)],
    );
  }

  reorder([999, ...rows.slice(0, -1)], 1);
  reorder(rows, 1);
  reorder([...rows.slice(0, 10), 24, 25, ...rows.slice(10, 24), ...rows.slice(26)], 2);
  reorder([...rows].reverse());
  reorder(rows.filter((key) => key % 2).concat(rows.filter((key) => key % 2 === 0)));
  root.dispose();
});

test('native deliveries in one propagation scope see the same state and commit once', () => {
  const { root, batches } = nativeRoot();
  const seen = [];
  function Screen() {
    const [value, setValue] = useState(0);
    const bump = () => {
      seen.push(value);
      setValue((v) => v + 1);
    };
    return h('bake-container', { onClick: bump }, h('bake-container', { onClick: bump }, String(value)));
  }
  root.render(Screen, {});
  const ids = batches[0].commands.filter((c) => c.op === 'event').map((c) => c.listener.id);
  root.eventScope('discrete', () => {
    root.dispatchEvent(ids[1], {});
    root.dispatchEvent(ids[0], {});
  });
  assert.deepEqual(seen, [0, 0]);
  assert.equal(batches.length, 2);
  assert.equal(batches[1].commands.at(-1).props.value, '2');
});

test('Suspense bakes the synchronous fallback and hides and reveals existing content across updates', () => {
  const { root, batches } = nativeRoot();
  const pending = new Promise(() => {});
  function Body({ ready }) {
    if (!ready) use(pending);
    return h('bake-container', {}, 'Content');
  }
  function Screen({ ready = false }) {
    return h(Suspense, { fallback: h('bake-text', {}, 'Loading') }, h(Body, { ready }));
  }
  const first = root.prepare(Screen, {}).batch;
  root.render(Screen, {});
  assert.deepEqual(first, batches[0]);
  assert.ok(first.commands.some((c) => c.type === '#text' && c.props.value === 'Loading'));
  root.render(Screen, { ready: true });
  const content = batches[1].commands.find((c) => c.type === 'bake-container').id;
  root.render(Screen, {});
  assert.ok(batches[2].commands.some((c) => c.op === 'visibility' && c.id === content && c.state === 'hidden'));
  root.render(Screen, { ready: true });
  assert.ok(batches[3].commands.some((c) => c.op === 'visibility' && c.id === content && c.state === 'visible'));
});

test('an empty first screen is one without commands, and its content comes in later', async () => {
  const later = new Promise<string>((done) => setTimeout(done, 5, 'Loaded'));
  const Body = () => h('bake-text', {}, use(later));
  const Nothing = ({ ready }) => (ready ? h('bake-text', {}, 'Loaded') : null);
  const Pending = () => h(Suspense, { fallback: null }, h(Body));
  for (const Screen of [Nothing, Pending]) {
    const { root, batches } = nativeRoot();
    assert.deepEqual(root.prepare(Screen, {}).batch.commands, []);
    root.render(Screen, {});
    assert.deepEqual(batches.flatMap((batch) => batch.commands), []);
    if (Screen === Nothing) root.render(Screen, { ready: true });
    await vi.waitFor(() => assert.match(JSON.stringify(batches), /Loaded/, Screen.name));
  }
});

test('a suspended or broken first screen fails without emitting native commands', () => {
  const { root, batches } = nativeRoot();
  assert.throws(() => root.prepare(() => use(new Promise(() => {})), {}), /synchronous pending branch/);
  assert.throws(
    () =>
      root.prepare(() => {
        throw Error('missing bundle data');
      }, {}),
    /missing bundle data/,
  );
  const invalidEvent = () => h('bake-container', { onClick: 'invalid' }, 'Save');
  assert.throws(() => root.prepare(invalidEvent, {}), /supported event handler for onClick/);
  assert.throws(() => root.render(invalidEvent, {}), /supported event handler for onClick/);
  assert.throws(() => root.prepare(() => h('bake-container', { title: () => 'text' }), {}), /serializable value/);
  assert.deepEqual(batches, []);
});

// commitUpdate compares a node's props with its next ones once. The two walks it replaces are the
// oracle here: `sameProps` (no command) and core's isTransformOnlyUpdate (sent as `set-transform`).
function sameProps(a, b) {
  if (a === b) return true;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key] || (key === 'style' && a.style && b.style && sameProps(a.style, b.style)))
  );
}
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const declares = (a, b) => Object.keys({ ...a, ...b }).every((key) => a[key] === b[key]);

test('an update is skipped, sent whole or marked transform-only as the two separate walks decided', () => {
  const calls = [];
  const batches = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: () => null },
    updates: {
      classify(...args) {
        calls.push(args);
        return 'update';
      },
    },
    getPublicInstance: (_, id) => ({ id }),
    prepareBatch: (_, batch) => ({ apply: () => batches.push(batch) }),
  });
  const t = transform().translate(1, 2);
  const styles = [
    undefined,
    null,
    'transform: none',
    'transform: scale(2)',
    5,
    6,
    ['a'],
    ['b'],
    {},
    { transform: 'scale(1)' },
    { transform: 'scale(2)' },
    { transform: t },
    { transform: transform().translate(1, 2) },
    { transform: 5 },
    { transform: undefined },
    { transform: null },
    { width: '7px' },
    { width: '7px', transform: 'scale(1)' },
    { width: '7px', transform: 'scale(2)' },
    { width: '8px', transform: 'scale(2)' },
    { transform: 'scale(2)', width: '7px' },
    { height: '7px', transform: 'scale(1)' },
    { width: undefined, transform: 'scale(1)' },
    { width: '7px', height: undefined },
    { width: undefined },
    { height: undefined },
    { opacity: 0.5, transform: t },
    { opacity: 0.5, transform: 'scale(2)' },
    { opacity: 1, transform: 'scale(2)' },
    { width: undefined, height: undefined },
    { transform: 'scale(1)', height: undefined },
  ];
  const others = [{}, { className: 'a' }, { className: 'b' }, { title: 'a' }, { className: 'a', title: 'a' }];
  const propsOf = [];
  for (const other of others)
    for (const style of styles) propsOf.push(() => ({ ...other, style: plain(style) ? { ...(style as any) } : style }));
  const attrs = (props) => Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));
  const Screen = ({ k, p }) => h('bake-container', { key: k, ...p });
  let k = 0;
  let skipped = 0;
  let marked = 0;
  let noLongerDropped = 0;
  for (const from of propsOf) {
    for (const to of propsOf) {
      const a = from();
      const b = to();
      root.render(Screen, { k: ++k, p: a });
      calls.length = batches.length = 0;
      root.render(Screen, { k, p: b });
      const name =
        JSON.stringify(a) +
        ' -> ' +
        JSON.stringify(b) +
        ' ' +
        String(a.style?.transform) +
        ' ' +
        String(b.style?.transform);
      const before = attrs(a);
      const next = attrs(b);
      // A style whose undefined key hid a new key of the next one was taken for the same style.
      const dropped = sameProps(before, next) && plain(a.style) && plain(b.style) && !declares(a.style, b.style);
      if (sameProps(before, next) && !dropped) {
        assert.deepEqual([calls, batches], [[], []], name);
        skipped++;
        continue;
      }
      if (dropped) noLongerDropped++;
      assert.equal(batches.length, 1, name);
      assert.deepEqual(
        batches[0].commands.map((c) => c.op),
        ['update'],
        name,
      );
      assert.equal(batches[0].commands[0].props.style, b.style, name);
      assert.equal(calls.length, 1, name);
      const [type, previous, props, changed, onlyTransform] = calls[0];
      assert.deepEqual([type, previous, changed], ['bake-container', before, undefined], name);
      assert.equal(props, batches[0].commands[0].props, name);
      // host-runtime.js marks the update when the value is one `set-transform` carries.
      assert.equal(
        onlyTransform && isTransformValue(props.style.transform),
        isTransformOnlyUpdate(previous, props),
        name,
      );
      if (onlyTransform) marked++;
    }
  }
  assert.ok(skipped > 100 && marked > 100 && noLongerDropped > 0, `${skipped} ${marked} ${noLongerDropped}`);
  root.dispose();
});

// An element whose only child is a string or a number keeps no fiber for it (React DOM's
// shouldSetTextContent). The native tree is the one a text fiber made: the element has one '#text'
// child, with the same ids and commands as before (`main > p.x > text`, `i > "tail"` after it).
function textSteps(steps: any, perStep?: any) {
  const { root, batches } = nativeRoot();
  const Screen = ({ c }) => h('bake-container', {}, h('bake-text', { className: 'x' }, c), h('bake-text', {}, 'tail'));
  const out = [];
  for (const c of steps) {
    const before = batches.length;
    root.render(Screen, { c });
    perStep?.push(batches.length - before);
    out.push(
      batches
        .slice(before)
        .flatMap((b) => b.commands)
        .map((c) =>
          c.op === 'create'
            ? `create ${c.id} ${c.type}${c.type === '#text' ? ' ' + c.props.value : ''}`
            : c.op === 'insert'
              ? `insert ${c.id} in ${c.parent}`
              : c.op === 'update'
                ? `update ${c.id} ${c.props.value}`
                : c.op === 'remove'
                  ? `remove ${c.id} from ${c.parent}`
                  : c.op === 'destroy'
                    ? `destroy ${c.id}`
                    : JSON.stringify(c),
        ),
    );
  }
  root.dispose();
  return out;
}
const firstText = (value) => [
  'create 1 bake-container',
  'insert 1 in null',
  'create 2 bake-text',
  'insert 2 in 1',
  `create 3 #text ${value}`,
  'insert 3 in 2',
  'create 4 bake-text',
  'insert 4 in 1',
  'create 5 #text tail',
  'insert 5 in 4',
];
const noText = [
  'create 1 bake-container',
  'insert 1 in null',
  'create 2 bake-text',
  'insert 2 in 1',
  'create 3 bake-text',
  'insert 3 in 1',
  'create 4 #text tail',
  'insert 4 in 3',
];

test('a string child becomes an element and the element a string again', () => {
  assert.deepEqual(textSteps(['abc', h('bake-text', {}, 'x'), 'def']), [
    firstText('abc'),
    ['remove 3 from 2', 'destroy 3', 'create 6 bake-text', 'insert 6 in 2', 'create 7 #text x', 'insert 7 in 6'],
    ['remove 6 from 2', 'destroy 7', 'destroy 6', 'create 8 #text def', 'insert 8 in 2'],
  ]);
});

test('an element child becomes a string and the string elements again', () => {
  const [first, ...rest] = textSteps([
    h('bake-text', {}, 'x'),
    'abc',
    [h('bake-text', { key: 1 }, 'y'), h('bake-text', { key: 2 })],
  ]);
  assert.deepEqual(first.slice(4, 8), ['create 3 bake-text', 'insert 3 in 2', 'create 4 #text x', 'insert 4 in 3']);
  assert.deepEqual(rest, [
    ['remove 3 from 2', 'destroy 4', 'destroy 3', 'create 7 #text abc', 'insert 7 in 2'],
    [
      'remove 7 from 2',
      'destroy 7',
      'create 8 bake-text',
      'insert 8 in 2',
      'create 9 #text y',
      'insert 9 in 8',
      'create 10 bake-text',
      'insert 10 in 2',
    ],
  ]);
});

test("a string child becomes '' and back: '' has no text node", () => {
  assert.deepEqual(textSteps(['abc', '', 'abc']), [
    firstText('abc'),
    ['remove 3 from 2', 'destroy 3'],
    ['create 6 #text abc', 'insert 6 in 2'],
  ]);
  assert.deepEqual(textSteps(['', 'abc', '']), [
    noText,
    ['create 5 #text abc', 'insert 5 in 2'],
    ['remove 5 from 2', 'destroy 5'],
  ]);
});

test('a number child is its text, updated in place; the same text sends nothing', () => {
  assert.deepEqual(textSteps([5, 6, 6, 0, 'six', 7]), [
    firstText('5'),
    ['update 3 6'],
    [],
    ['update 3 0'],
    ['update 3 six'],
    ['update 3 7'],
  ]);
});

test('a conditional string child: null, undefined and false remove the text node', () => {
  assert.deepEqual(textSteps(['abc', null, 'abc', undefined, false, 'z']), [
    firstText('abc'),
    ['remove 3 from 2', 'destroy 3'],
    ['create 6 #text abc', 'insert 6 in 2'],
    ['remove 6 from 2', 'destroy 6'],
    [],
    ['create 7 #text z', 'insert 7 in 2'],
  ]);
});

test('between several children and one string the text node is replaced, as React DOM sets textContent', () => {
  // The removal and the new text node go in one batch: no frame shows the element empty.
  const batchesPerStep = [];
  assert.deepEqual(textSteps([['a', h('bake-text', { key: 'b' })], 'a', ['a', 'b']], batchesPerStep).slice(1), [
    ['remove 3 from 2', 'destroy 3', 'remove 4 from 2', 'destroy 4', 'create 7 #text a', 'insert 7 in 2'],
    ['remove 7 from 2', 'destroy 7', 'create 8 #text a', 'insert 8 in 2', 'create 9 #text b', 'insert 9 in 2'],
  ]);
  assert.deepEqual(batchesPerStep, [1, 1, 1]);
});

test('props with the same values as before send nothing; a new handler is the one that runs', () => {
  const { root, batches } = nativeRoot();
  const calls = [];
  const style = { color: 'red' };
  const Screen = ({ label, onClick }) => h('bake-container', { className: 'b', style, onClick }, label);
  const first = () => calls.push('first');
  root.render(Screen, { label: 'Go', onClick: first });
  const listener = batches[0].commands.find((c) => c.op === 'event').listener.id;
  const sent = batches.length;
  root.render(Screen, { label: 'Go', onClick: first });
  assert.equal(batches.length, sent, 'nothing changed: no batch');
  root.render(Screen, { label: 'Go', onClick: () => calls.push('second') });
  assert.equal(batches.length, sent, 'a new handler on the same listener: no command');
  root.dispatchEvent(listener, {});
  assert.deepEqual(calls, ['second']);
  root.render(Screen, { label: 'Stop', onClick: first });
  assert.deepEqual(
    batches.at(-1).commands.map((c) => c.op + ' ' + (c.props?.value ?? '')),
    ['update Stop'],
  );
  root.dispose();
});

test('an unsupported attribute in a runtime spread is dropped and reported once', (t) => {
  const reports = [];
  const warning = globalThis.__bakeReportWarning;
  globalThis.__bakeReportWarning = (report) => reports.push(report);
  onTestFinished(() => {
    globalThis.__bakeReportWarning = warning;
  });
  const { root, batches } = nativeRoot();
  let update;
  function Screen() {
    const [value, setValue] = useState('initial');
    update = setValue;
    const props = { 'aria-keyshortcuts': value === 'initial' ? undefined : 'Alt+S', id: value };
    return h('bake-container', checkedHost('Screen.tsx:7:15', 'ios', 'bake-container', props));
  }
  root.render(Screen, {});
  root.runInput(() => update('after spread'));
  root.runInput(() => update('after another render'));

  const input = batches.at(-1).commands.find((command) => command.op === 'update');
  assert.equal(input.props.id, 'after another render');
  assert.ok(!Object.hasOwn(input.props, 'aria-keyshortcuts'));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, 'warning');
  assert.match(reports[0].message, /Screen\.tsx:7:15:.*aria-keyshortcuts.*Instead:/);
});

test('strict host mode throws with bakeHostErrors on unsupported runtime spread attributes', () => {
  const prevStrict = globalThis.__bakeStrictHost;
  const prevEnv = process.env.BAKE_STRICT_HOST;
  onTestFinished(() => {
    globalThis.__bakeStrictHost = prevStrict;
    if (prevEnv === undefined) delete process.env.BAKE_STRICT_HOST;
    else process.env.BAKE_STRICT_HOST = prevEnv;
  });

  globalThis.__bakeStrictHost = true;
  assert.throws(
    () => checkedHost('Screen.tsx:12:5', 'ios', 'bake-container', { 'aria-keyshortcuts': 'Alt+S', id: 'x' }),
    (err) => {
      assert.ok(isHostError(err));
      assert.equal(err.bakeHostErrors.length, 1);
      assert.equal(err.bakeHostErrors[0].at, 'Screen.tsx:12:5');
      assert.match(err.bakeHostErrors[0].id, /^attribute-/);
      assert.match(err.bakeHostErrors[0].message, /aria-keyshortcuts/);
      return true;
    },
  );

  globalThis.__bakeStrictHost = false;
  process.env.BAKE_STRICT_HOST = '1';
  assert.throws(
    () => checkedHost('Screen.tsx:13:5', 'android', 'bake-container', { contentEditable: 'true' }),
    (err) => {
      assert.ok(isHostError(err));
      assert.equal(err.bakeHostErrors[0].at, 'Screen.tsx:13:5');
      assert.match(err.bakeHostErrors[0].id, /^attribute-/);
      assert.match(err.bakeHostErrors[0].message, /contentEditable/i);
      return true;
    },
  );
});

test('Signal Engine direct fast paths update text, frozen styles, overlays, and charts with zero batch commands', async () => {
  const { createMockHost } = await import('../../core/src/signal/mock-host.js');
  const { createSignalSession } = await import('../../core/src/signal/signal-driver.js');
  const { STYLE_KEY } = await import('../../core/src/signal/style-keys.js');
  const { setStyleOverlay } = await import('../../core/src/direct-style.js');

  const bn = createMockHost();
  const signal = createSignalSession(bn);
  const batches = [];
  const elements = new Map();
  const element = (id) => {
    let el = elements.get(id);
    if (!el) elements.set(id, (el = { id }));
    return el;
  };
  let root;
  const driver = {
    id: 'native',
    signal,
    events: { classify: (prop) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => element(id),
    hasPublicInstance: (id) => elements.has(id),
    prepareBatch: (_, batch) => ({
      apply() {
        batches.push(batch);
        signal.applyBatch(batch, root, element);
      },
    }),
  };
  root = reactRenderer.createRoot(driver);
  signal.setHostContext(root, element);

  const sUp = Object.freeze({ color: '#16a34a', fontSize: '1rem', fontWeight: '600' });
  const sDown = Object.freeze({ color: '#dc2626', fontSize: '1rem', fontWeight: '600' });
  const sBase = Object.freeze({ width: 32, height: 32, borderRadius: 16 });
  const sSpark = Object.freeze({ width: 96, height: 32 });
  const makeOverlay = (bg) => {
    const o = Object.freeze({ ...sBase, backgroundColor: bg });
    setStyleOverlay(o, { base: sBase, key: 'backgroundColor', val: bg });
    return o;
  };

  const pts1 = new Float32Array([0, 1, 96, 2]);
  const pts2 = new Float32Array([0, 5, 96, 8]);
  function Screen({ price, up, bg, pts, withOverlay, extra }) {
    return h(
      'bake-container',
      { style: withOverlay ? makeOverlay(bg) : sBase },
      h('bake-text', { style: up ? sUp : sDown }, price),
      h('bake-chart', { style: sSpark, points: pts, lineColor: up ? '#16a34a' : '#dc2626' }),
      extra ? h('bake-text', { style: sUp }, extra) : null,
    );
  }

  root.render(Screen, { price: '$100', up: true, bg: '#112233', pts: pts1, withOverlay: true, extra: null });
  assert.equal(batches.length, 1);

  const boxHandle = signal.getHandle(1);
  const textHandle = signal.getHandle(2);
  const chartHandle = signal.getHandle(4);
  assert.equal(textHandle.text, '$100');
  assert.equal(boxHandle.styles.get(STYLE_KEY.backgroundColor).value, 0xff112233);
  assert.equal(textHandle.styles.get(STYLE_KEY.color).value, 0xff16a34a);
  assert.equal(chartHandle.floats, pts1);

  // Pure in-place updates (text + frozen style toggle + overlay color + chart points & lineColor) -> zero batch commands!
  const beforeBatches = batches.length;
  const commitsBefore = bn._stats.commits;
  root.render(Screen, { price: '$105', up: false, bg: '#445566', pts: pts2, withOverlay: true, extra: null });
  assert.equal(batches.length, beforeBatches, 'in-place Signal Engine updates bypass batch allocation');
  assert.equal(bn._stats.commits, commitsBefore + 1);
  assert.equal(textHandle.text, '$105');
  assert.equal(boxHandle.styles.get(STYLE_KEY.backgroundColor).value, 0xff445566);
  assert.equal(textHandle.styles.get(STYLE_KEY.color).value, 0xffdc2626);
  assert.equal(chartHandle.floats, pts2);
  assert.equal(chartHandle.styles.get(STYLE_KEY.lineColor).value, 0xffdc2626);

  // Removing overlay (switching back to sBase without backgroundColor) must unset backgroundColor cleanly.
  root.render(Screen, { price: '$105', up: true, bg: '#445566', pts: pts2, withOverlay: false, extra: null });
  assert.equal(batches.length, beforeBatches);
  assert.equal(boxHandle.styles.has(STYLE_KEY.backgroundColor), false);
  assert.equal(textHandle.styles.get(STYLE_KEY.color).value, 0xff16a34a);

  // Mixed structural + update commit still routes cleanly and stays in sync.
  root.render(Screen, { price: '$110', up: false, bg: '#778899', pts: pts1, withOverlay: true, extra: 'new' });
  assert.equal(textHandle.text, '$110');
  assert.equal(boxHandle.styles.get(STYLE_KEY.backgroundColor).value, 0xff778899);
  assert.equal(chartHandle.floats, pts1);
  root.dispose();
});

test('adopting the baked first screen keeps a nested Text between its text runs (tests/rn-parity-suite)', async () => {
  const { createMockHost } = await import('../../core/src/signal/mock-host.js');
  const { createSignalSession } = await import('../../core/src/signal/signal-driver.js');
  const Nested = () =>
    h(
      'bake-container',
      null,
      h(
        'bake-text',
        { style: { fontWeight: '700' } },
        'Outer bold',
        ' ',
        h('bake-text', { style: { color: '#2563eb' } }, 'accent'),
        ' ',
        'tail',
      ),
    );
  const { root, batches } = nativeRoot();
  root.render(Nested, {});
  const replay = (bn: ReturnType<typeof createMockHost>) => {
    const session = createSignalSession(bn);
    for (const b of batches) session.applyBatch(b, { dispatchEvent() {} }, (id: number) => ({ id }));
  };
  const order = (bn: ReturnType<typeof createMockHost>) =>
    bn.root().children[0].children[0].children.map((c: { text: string }) => c.text);

  const baker = createMockHost();
  replay(baker);
  assert.deepEqual(order(baker), ['Outer bold ', 'accent', ' tail']);
  // The live host adopts the baked nodes in place: none is created, and the order stays.
  const live = createMockHost({ initialTree: baker.root() });
  replay(live);
  assert.equal(live._stats.nodesCreated, 0);
  assert.deepEqual(order(baker), ['Outer bold ', 'accent', ' tail']);
});

test('the host follows external keys, retains an exiting screen and only reports native dismissals', async () => {
  const { ScreenStack } = await import('@bake-native/react/screens');
  const { registerWebModule } = await import('@bake-native/core');
  const { postponeEnterTransition } = await import('@bake-native/screens');
  const calls = [];
  const mounted = new Set();
  registerWebModule('BakeNativeScreen', {
    push(id, template, args) {
      calls.push([id, template, args.context]);
      return true;
    },
    pop() {
      calls.push('pop');
    },
    preventDismiss(id, on) {
      calls.push(['preventDismiss', id, on]);
    },
    reset() {
      calls.push('reset');
    },
    postponeEnterTransition() {},
    startPostponedEnterTransition() {
      calls.push('release');
    },
  });
  const home = { key: 'list' };
  const photo = { key: 'A', template: 'zoom', context: { sourceId: 'preview' } };
  const editor = { key: 'B', template: 'editor' };
  const dismissed = [];
  let set;
  function Content({ id }) {
    useEffect(() => {
      mounted.add(id);
      return () => {
        mounted.delete(id);
      };
    }, []);
    return h('bake-container', {}, id);
  }
  function ExternalApp() {
    const [screens, update] = useState([home]);
    set = update;
    return h(ScreenStack, {
      screens,
      renderScreen: (item) => h(Content, { id: item.key }),
      onDismiss: (key) => dismissed.push(key),
      onDismissPrevented: (key) => dismissed.push('prevented ' + key),
    });
  }
  const { root } = nativeRoot();
  const event = (name, id) =>
    root.runInput(() => {
      for (const listener of globalThis.__bakeHostListeners.get('BakeNativeScreen.' + name)) listener(id);
    });
  root.render(ExternalApp, {});
  try {
    root.runInput(() => set([home, photo, editor]));
    assert.deepEqual(calls, [['bn-screen-1', 'zoom', photo.context]]);
    const release = postponeEnterTransition();
    event('entered', 'bn-screen-1');
    assert.deepEqual(calls.at(-1), ['bn-screen-2', 'editor', {}]);
    release();
    assert.equal(calls.length, 2);
    event('entered', 'bn-screen-2');
    root.runInput(() => set([home, photo]));
    assert.equal(calls.at(-1), 'pop');
    assert.deepEqual([...mounted], ['list', 'A', 'B']);
    event('popped', 'bn-screen-2');
    assert.deepEqual([...mounted], ['list', 'A']);
    assert.deepEqual(dismissed, []);
    event('popped', 'bn-screen-2');
    event('popped', 'bn-screen-1');
    assert.deepEqual(dismissed, ['A']);
    // A router may publish a pending render before it commits the new location.
    root.runInput(() => set([home, photo]));
    assert.deepEqual([...mounted], ['list']);
    assert.equal(calls.length, 3);
    root.runInput(() => set([home]));
    root.runInput(() => set([home, { key: 'C' }]));
    assert.deepEqual(calls.at(-1), ['bn-screen-3', 'default', {}]);
    event('entered', 'bn-screen-3');
    root.runInput(() => set([home, { key: 'C', preventDismiss: true }]));
    assert.deepEqual(calls.at(-1), ['preventDismiss', 'bn-screen-3', true]);
    event('prevented', 'bn-screen-3');
    assert.deepEqual([...mounted], ['list', 'C']);
    assert.deepEqual(dismissed.splice(1), ['prevented C']);
    root.runInput(() => set([{ key: 'signed-out' }]));
    event('popped', 'bn-screen-3');
    assert.deepEqual([...mounted], ['signed-out']);
    assert.deepEqual(dismissed, ['A']);
  } finally {
    root.dispose();
  }
});

test('prepare() and render() report ErrorBoundary caught render errors via onCaughtError without running componentDidCatch during prepare()', () => {
  const caught: Array<{ message: string; boundary?: string; componentStack?: string }> = [];
  const didCatchCalls: string[] = [];
  const root = reactRenderer.createRoot(
    {
      id: 'native',
      events: { classify: () => null },
      updates: { classify: () => 'update' },
      getPublicInstance: (_, id) => ({ id }),
      prepareBatch: () => ({ apply() {} }),
    },
    {
      onCaughtError(error, info) {
        caught.push({
          message: error instanceof Error ? error.message : String(error),
          boundary: info?.errorBoundary?.constructor?.name,
          componentStack: info?.componentStack,
        });
      },
    },
  );

  class DerivedOnlyBoundary extends Component<{ children?: any }, { err: Error | null }> {
    state = { err: null as Error | null };
    static getDerivedStateFromError(err: Error) {
      return { err };
    }
    render() {
      return this.state.err ? h('bake-container', {}, `Fallback: ${this.state.err.message}`) : this.props.children;
    }
  }

  class DidCatchOnlyBoundary extends Component<{ children?: any }> {
    componentDidCatch(err: Error) {
      didCatchCalls.push(`DidCatchOnly:${err.message}`);
    }
    render() {
      return this.props.children;
    }
  }

  class FullBoundary extends Component<{ children?: any }, { err: Error | null }> {
    state = { err: null as Error | null };
    static getDerivedStateFromError(err: Error) {
      return { err };
    }
    componentDidCatch(err: Error) {
      didCatchCalls.push(`Full:${err.message}`);
    }
    render() {
      return this.state.err ? h('bake-container', {}, `FullFallback: ${this.state.err.message}`) : this.props.children;
    }
  }

  function BrokenChild({ msg }: { msg: string }): never {
    throw new Error(msg);
  }

  // 1. Clean render triggers no caught errors
  root.prepare(() => h(DerivedOnlyBoundary, {}, h('bake-container', {}, 'ok')), {});
  assert.deepEqual(caught, []);

  // 2. getDerivedStateFromError-only boundary during prepare()
  root.prepare(() => h(DerivedOnlyBoundary, {}, h(BrokenChild, { msg: 'derived boom' })), {});
  assert.equal(caught.length, 1);
  assert.equal(caught[0].message, 'derived boom');
  assert.equal(caught[0].boundary, 'DerivedOnlyBoundary');
  assert.match(caught[0].componentStack ?? '', /BrokenChild/);
  assert.deepEqual(didCatchCalls, []);

  // 3. componentDidCatch-only boundary (with sibling content so tree is non-empty) during prepare()
  caught.length = 0;
  root.prepare(
    () =>
      h(
        'bake-container',
        {},
        h('bake-text', {}, 'header'),
        h(DidCatchOnlyBoundary, {}, h(BrokenChild, { msg: 'cdc boom' })),
      ),
    {},
  );
  assert.equal(caught.length, 1);
  assert.equal(caught[0].message, 'cdc boom');
  assert.equal(caught[0].boundary, 'DidCatchOnlyBoundary');
  assert.deepEqual(didCatchCalls, [], 'componentDidCatch must not execute during prepare()');

  // 4. componentDidCatch-only boundary as root (empty tree after swallow) still reports onCaughtError before throwing
  caught.length = 0;
  assert.throws(
    () => root.prepare(() => h(DidCatchOnlyBoundary, {}, h(BrokenChild, { msg: 'root cdc boom' })), {}),
    /no first frame/,
  );
  assert.equal(caught.length, 1);
  assert.equal(caught[0].message, 'root cdc boom');
  assert.equal(caught[0].boundary, 'DidCatchOnlyBoundary');
  assert.deepEqual(didCatchCalls, []);

  // 5. Boundary with both getDerivedStateFromError + componentDidCatch during prepare()
  caught.length = 0;
  root.prepare(() => h(FullBoundary, {}, h(BrokenChild, { msg: 'both boom' })), {});
  assert.equal(caught.length, 1);
  assert.equal(caught[0].message, 'both boom');
  assert.equal(caught[0].boundary, 'FullBoundary');
  assert.deepEqual(didCatchCalls, [], 'componentDidCatch must not execute during prepare()');

  // 6. Live render() invokes BOTH onCaughtError and componentDidCatch
  caught.length = 0;
  root.render(() => h(FullBoundary, {}, h(BrokenChild, { msg: 'live boom' })), {});
  assert.equal(caught.length, 1);
  assert.equal(caught[0].message, 'live boom');
  assert.equal(caught[0].boundary, 'FullBoundary');
  assert.deepEqual(didCatchCalls, ['Full:live boom']);

  root.dispose();
});
