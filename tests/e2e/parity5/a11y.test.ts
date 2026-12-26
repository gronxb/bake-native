import assert from 'node:assert/strict';
import { test } from 'vitest';
import { A11Y_VARIANTS, coreTree, diff, lines, webTree } from './a11y.ts';
import { onTarget, VARIANTS } from './variants.ts';

// compare.ts accepts the shared Button by its class, whatever its role is. The role is compared here.
test('the page with the shared buttons is compared, and a button without its role is found', () => {
  assert.ok(A11Y_VARIANTS.includes('ui'));
  const web = lines(
    webTree([
      { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
      { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'Save' } },
    ]),
  );
  const native = (role: string) =>
    lines(coreTree({ root: { role: 'document', children: [{ id: 2, role, name: 'Save' }] } }));
  const found = (role: string) => diff(web, native(role)).filter((x) => x.op !== ' ');
  assert.deepEqual(found('button'), []);
  assert.deepEqual(found('generic'), [{ op: '-', line: 'button "Save"' }]);
});

test('every compared page is a known variant that is built for the web and Windows', () => {
  for (const name of A11Y_VARIANTS) {
    assert.ok(VARIANTS[name], name);
    assert.ok(onTarget(name, 'web') && onTarget(name, 'windows'), name);
  }
});
