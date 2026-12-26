import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createMockHost } from '@bake-native/core/host';
import { createOctaneSignalAdapter } from '@bake-native/octane/signal';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

const rows = Array.from({ length: 200 }, (_, id) => `row-${id}`);
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('a native Octane List shows more rows than initialCount once the host needs them', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  try {
    root.render(List, { data: rows, itemHeight: 20, initialCount: 3, style: { height: 600 }, renderItem });
    assert.deepEqual(shown.splice(0), rows.slice(0, 3));
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 29, position: 29 });
    await settled();
    assert.deepEqual(shown.splice(0), rows.slice(3, 38));
    root.dispatchEvent(bind, { slot: 29, position: 150 });
    await settled();
    assert.deepEqual(shown, ['row-150']);
  } finally {
    root.unmount();
  }
});

test('the row that the host had no slot for is drawn once in an Octane List', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  try {
    root.render(List, { data: rows, itemHeight: 20, initialCount: 3, style: { height: 600 }, renderItem });
    shown.length = 0;
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 29, position: 150 });
    await settled();
    root.dispatchEvent(bind, { slot: 29, position: 150 });
    await settled();
    assert.deepEqual(
      shown,
      rows.slice(3, 38).map((row, at) => (at === 26 ? 'row-150' : row)),
    );
  } finally {
    root.unmount();
  }
});

/** A signal list with 3 slots. `inCommit` is what the host does while it commits. */
function signalList() {
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  const page = { bn, adapter, key: 0, nested: 0, inCommit: () => {}, inSlot: () => {} };
  const { commit, handlers } = bn;
  let commits = 0;
  bn.commit = () => {
    if (commits++ > 0) page.nested++;
    const work = page.inCommit;
    page.inCommit = () => {};
    work();
    commits--;
    return commit();
  };
  bn.handlers = (handle, mask) => {
    page.key = bn.key(handle);
    return handlers(handle, mask);
  };
  const open = () =>
    adapter.hydrateRoot(() =>
      adapter.list({
        data: rows,
        itemHeight: 20,
        poolSize: 3,
        renderSlot: (row, data) => {
          page.inSlot();
          const text = adapter.createSignal(data[row()]);
          row.subscribe((index) => text.set(data[index]));
          return adapter.element('Text', { text });
        },
      }),
    );
  const slots = () => bn.root().children[0].children;
  return { page, open, slots, texts: () => slots().map((slot) => slot.children[0].text) };
}

/** As a host sends it. */
const bind = (page, slot, row) => globalThis.__bnDispatch?.(page.key, 'bind', slot * 16777216 + row);

function closeDispatch() {
  onTestFinished(() => {
    delete globalThis.__bnDispatch;
  });
  delete globalThis.__bnDispatch;
}

test('a signal list gets more slots than poolSize once the host needs them', () => {
  closeDispatch();
  const { page, open, slots, texts } = signalList();
  open();
  const [first] = slots();
  bind(page, 29, 29);
  assert.deepEqual(texts(), rows.slice(0, 38));
  assert.equal(slots()[0], first);
  bind(page, 29, 150);
  assert.equal(texts()[29], 'row-150');
  assert.equal(slots().length, 38);
});

test('a new slot of a signal list starts with the row that the host asked for', () => {
  closeDispatch();
  const { page, open, slots, texts } = signalList();
  open();
  bind(page, 29, 150);
  assert.equal(slots().length, 38);
  assert.equal(texts()[29], 'row-150');
  assert.equal(texts()[28], 'row-28');
  bind(page, 29, 29);
  assert.equal(texts()[29], 'row-29');
});

test('a signal list keeps an ask of its first commit until that commit has ended', async () => {
  closeDispatch();
  const { page, open, slots, texts } = signalList();
  page.inCommit = () => {
    bind(page, 29, 29);
    assert.equal(slots().length, 3);
  };
  open();
  await settled();
  assert.deepEqual(texts(), rows.slice(0, 38));
  assert.equal(page.nested, 0);
});

test('a signal list keeps an ask that comes before it is in the page', async () => {
  closeDispatch();
  const { page, open, texts } = signalList();
  let asked = false;
  page.inSlot = () => {
    if (asked) return;
    asked = true;
    page.adapter.dispatch(page.key, 'bind', 29 * 16777216 + 29);
  };
  open();
  await settled();
  assert.deepEqual(texts(), rows.slice(0, 38));
  assert.equal(page.nested, 0);
});

test('the binds of a commit that a signal started wait for its end, in the order of the host', async () => {
  closeDispatch();
  const { page, open, slots, texts } = signalList();
  open();
  const other = page.adapter.createSignal(0);
  page.inCommit = () => {
    bind(page, 29, 29);
    bind(page, 0, 120);
    bind(page, 0, 121);
    assert.equal(slots().length, 3);
  };
  other.set(1);
  await settled();
  assert.equal(slots().length, 38);
  assert.equal(texts()[0], 'row-121');
  assert.equal(texts()[29], 'row-29');
  assert.equal(page.nested, 0);
});

test('a press inside a commit gets its answer at once, and what it changes is committed after that commit', async () => {
  closeDispatch();
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  const label = adapter.createSignal('before');
  const other = adapter.createSignal(0);
  const log = [];
  let inCommit = () => {};
  bn.commit = () => {
    log.push('commit starts');
    const work = inCommit;
    inCommit = () => {};
    work();
    log.push('commit ends');
  };
  adapter.hydrateRoot(() => adapter.element('Text', { text: label, onPress: () => label.set('after') }));
  await settled();
  log.length = 0;
  const [button] = bn.root().children;
  inCommit = () => log.push(`answer ${globalThis.__bnDispatch(bn.key(button), 'press', 0)}`);
  other.set(1);
  await settled();
  assert.deepEqual(log, ['commit starts', 'answer true', 'commit ends', 'commit starts', 'commit ends']);
  assert.equal(button.text, 'after');
});
