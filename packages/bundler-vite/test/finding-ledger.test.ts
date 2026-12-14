import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { createFindingLedger } from '../src/plugins/finding-ledger.ts';

describe('createFindingLedger', () => {
  test('attributes sync and async hook findings to the right module and clears on load', async () => {
    const collector = { errors: [] as string[] };
    const ledger = createFindingLedger([collector]);
    const plugin = ledger.wrap({
      name: 'sample',
      resolveId(source: string) {
        if (source === 'bad') collector.errors.push('bad-import');
        return null;
      },
      async transform(_code: string, id: string) {
        if (id.includes('App.tsx')) collector.errors.push('bad-transform');
        return null;
      },
    });

    plugin.resolveId('bad', '/app/src/App.tsx?v=1');
    await plugin.transform('code', '/app/src/App.tsx?v=2');
    assert.deepEqual(collector.errors, []);
    assert.deepEqual(ledger.of(['/app/src/App.tsx?v=3']), ['bad-import', 'bad-transform']);

    ledger.reset.load('/app/src/App.tsx?v=4');
    assert.deepEqual(ledger.of(['/app/src/App.tsx']), []);
  });

  test('settles findings on sync throw, async rejection, and importerless resolveId', async () => {
    const collector = { errors: [] as string[] };
    const ledger = createFindingLedger([collector]);
    const plugin = ledger.wrap({
      name: 'edge-cases',
      resolveId(source: string) {
        collector.errors.push(`resolve:${source}`);
        return null;
      },
      load() {
        collector.errors.push('before-throw');
        throw new Error('boom');
      },
      async transform() {
        collector.errors.push('before-reject');
        throw new Error('async-boom');
      },
    });

    plugin.resolveId('/entry.ts?v=1', undefined);
    assert.deepEqual(ledger.of(['/entry.ts']), ['resolve:/entry.ts?v=1']);

    assert.throws(() => plugin.load('/app/src/Broken.tsx'), /boom/);
    assert.deepEqual(ledger.of(['/app/src/Broken.tsx']), ['before-throw']);

    await assert.rejects(() => plugin.transform('code', '/app/src/AsyncBroken.tsx'), /async-boom/);
    assert.deepEqual(ledger.of(['/app/src/AsyncBroken.tsx']), ['before-reject']);
  });

  test('wraps object-form hooks with handler/order/filter and passes falsy plugins through', () => {
    const collector = { errors: [] as string[] };
    const ledger = createFindingLedger([collector]);
    assert.equal(ledger.wrap(null), null);
    assert.equal(ledger.wrap(undefined), undefined);
    assert.equal(ledger.wrap(false), false);

    const wrapped = ledger.wrap({
      name: 'object-hook',
      transform: {
        order: 'pre',
        filter: { id: /\.tsx$/ },
        handler(_code: string, id: string) {
          collector.errors.push(`obj:${id}`);
          return null;
        },
      },
    });
    assert.equal(wrapped.transform.order, 'pre');
    assert.deepEqual(wrapped.transform.filter, { id: /\.tsx$/ });
    wrapped.transform.handler('code', '/app/src/Obj.tsx?v=1');
    assert.deepEqual(ledger.of(['/app/src/Obj.tsx']), ['obj:/app/src/Obj.tsx?v=1']);
  });
});
