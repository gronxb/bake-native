import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createMockHost } from '@bake-native/core/host';
import { createOctaneSignalAdapter } from '@bake-native/octane/signal';

// A host can send an event in the middle of a commit: a native list binds its rows there.
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** A page whose host does `inCommit` in its next commit. `nested` counts the commits that start in another one. */
function openPage(build) {
  onTestFinished(() => {
    delete globalThis.__bnDispatch;
  });
  delete globalThis.__bnDispatch;
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  const page = { bn, adapter, listKey: 0, log: [], nested: 0, inCommit: () => {}, open: null };
  const { commit, handlers } = bn;
  let commits = 0;
  bn.commit = () => {
    if (commits++ > 0) page.nested++;
    page.log.push('commit starts');
    const work = page.inCommit;
    page.inCommit = () => {};
    work();
    page.log.push('commit ends');
    commits--;
    return commit();
  };
  bn.handlers = (handle, mask) => {
    page.listKey = bn.key(handle);
    return handlers(handle, mask);
  };
  page.open = () => adapter.hydrateRoot(() => build(page));
  return page;
}

const rows = Array.from({ length: 200 }, (_, id) => `row-${id}`);

function listPage() {
  const page = openPage(({ adapter }) =>
    adapter.list({
      data: rows,
      itemHeight: 20,
      poolSize: 3,
      renderSlot: (row, data) => {
        page.inSlot?.();
        const text = adapter.createSignal(data[row()]);
        row.subscribe((index) => text.set(data[index]));
        return adapter.element('Text', { text });
      },
    }),
  );
  return page;
}

const texts = (page) => page.bn.root().children[0].children.map((slot) => slot.children[0].text);
/** As a host sends it. */
const bind = (page, slot, row) => globalThis.__bnDispatch?.(page.listKey, 'bind', slot * 16777216 + row);

test('a signal list keeps the rows that the host binds in the first commit', async () => {
  const page = listPage();
  page.inCommit = () => bind(page, 0, 120);
  page.open();
  await settled();
  assert.deepEqual(texts(page), ['row-120', 'row-1', 'row-2']);
  assert.equal(page.nested, 0);
});

test('guard: a signal list keeps a row that is bound before the list is in the page', async () => {
  const page = listPage();
  page.inSlot = () => {
    page.inSlot = null;
    page.adapter.dispatch(page.listKey, 'bind', 120);
  };
  page.open();
  await settled();
  assert.equal(texts(page)[0], 'row-120');
  assert.equal(page.nested, 0);
});

test('the binds of a commit that a signal started wait for its end, in the order of the host', async () => {
  const page = listPage();
  page.open();
  const other = page.adapter.createSignal(0);
  page.inCommit = () => {
    bind(page, 0, 120);
    bind(page, 0, 121);
    assert.equal(texts(page)[0], 'row-0');
  };
  other.set(1);
  await settled();
  assert.equal(texts(page)[0], 'row-121');
  assert.equal(page.nested, 0);
});

test('a press inside a commit gets its answer at once, and what it changes is committed after that commit', async () => {
  let label;
  const page = openPage(({ adapter }) => {
    label = adapter.createSignal('before');
    return adapter.element('Text', { text: label, onPress: () => label.set('after') });
  });
  page.open();
  const other = page.adapter.createSignal(0);
  await settled();
  page.log.length = 0;
  const [button] = page.bn.root().children;
  page.inCommit = () => page.log.push(`answer ${globalThis.__bnDispatch(page.bn.key(button), 'press', 0)}`);
  other.set(1);
  await settled();
  assert.deepEqual(page.log, ['commit starts', 'answer true', 'commit ends', 'commit starts', 'commit ends']);
  assert.equal(button.text, 'after');
});

test('guard: outside a commit a bind and a signal are committed at once', () => {
  const page = listPage();
  page.open();
  bind(page, 0, 120);
  assert.equal(texts(page)[0], 'row-120');
  assert.equal(page.nested, 0);
});

// The core sends the name that comes from a text with the commit after it. Its own tests are in `label_references.rs`.
test('guard: a signal that changes one text makes two calls, the text and then a commit', () => {
  const page = openPage(({ adapter }) => {
    page.label = adapter.createSignal('old');
    return adapter.element('Text', { text: page.label, id: 't' });
  });
  page.open();
  const { bn } = page;
  const calls = [];
  for (const [name, call] of Object.entries(bn)) {
    if (typeof call !== 'function') continue;
    bn[name] = (...args) => {
      calls.push(name);
      return call(...args);
    };
  }
  page.label.set('new');
  assert.deepEqual(calls, ['text', 'commit']);
  page.label.set('new');
  assert.equal(calls.length, 2);
});
