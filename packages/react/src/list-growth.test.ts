import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createElement as h } from 'react';
import { List } from './index.js';
import { reactRenderer } from './native-reconciler.js';

const rows = Array.from({ length: 200 }, (_, id) => ({ id: `row-${id}` }));

function mountList() {
  const commands: any[] = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    getPublicInstance: (_, id) => id,
    updates: { classify: () => 'update' },
    prepareBatch: (_, batch) => ({ apply: () => commands.push(...batch.commands) }),
  });
  onTestFinished(() => root.dispose());
  const shown: string[] = [];
  const show = (data) =>
    root.render(List, {
      data,
      itemHeight: 20,
      initialCount: 3,
      style: { height: 600 },
      renderItem({ item }: any) {
        shown.push(item.id);
        return h('bake-text', null, item.id);
      },
    });
  const madeSlots = () => commands.filter((c) => c.op === 'create' && 'data-bake-slot' in (c.props ?? {})).length;
  show(rows);
  assert.equal(madeSlots(), 3);
  const bind = commands.find((c) => c.type === 'bind').listener.id;
  shown.length = 0;
  return { root, bind, shown, show, madeSlots };
}

test('a native List shows more rows than initialCount once the host needs them', () => {
  const { root, bind, shown, show, madeSlots } = mountList();
  root.dispatchEvent(bind, { slot: 29, position: 29 });
  assert.equal(madeSlots(), 38);
  // The rows that were there are not drawn again.
  assert.deepEqual(
    shown,
    rows.slice(3, 38).map((row) => row.id),
  );

  shown.length = 0;
  root.dispatchEvent(bind, { slot: 29, position: 150 });
  assert.deepEqual(shown, ['row-150']);
  show(rows.slice());
  assert.equal(madeSlots(), 38);
});

test('the row that the host had no slot for is drawn once', () => {
  const { root, bind, shown } = mountList();
  root.dispatchEvent(bind, { slot: 29, position: 150 });
  root.dispatchEvent(bind, { slot: 29, position: 150 });
  assert.deepEqual(
    shown,
    rows.slice(3, 38).map((row, at) => (at === 26 ? 'row-150' : row.id)),
  );
});

test('an ask and new data in one event draw each row once', () => {
  const { root, bind, shown, show, madeSlots } = mountList();
  const next = rows.map((row) => ({ id: `new-${row.id}` }));
  root.runInput(() => {
    root.dispatchEvent(bind, { slot: 29, position: 29 });
    show(next);
  });
  assert.equal(madeSlots(), 38);
  assert.deepEqual(
    shown,
    next.slice(0, 38).map((row) => row.id),
  );
});
