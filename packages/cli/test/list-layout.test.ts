import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createMockHost, encodePropsStyles, STYLE_KEY, TAG_ID } from '@bake-native/core/host';
import { test } from 'vitest';
import { pageListIssues } from '@bake-native/compiler';

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');

function example() {
  const bn = createMockHost();
  const parent = bn.create(TAG_ID.View);
  const list = bn.create(TAG_ID.View);
  bn.insert(bn.root(), parent, null);
  bn.insert(parent, list, null);
  bn.className(parent, 'pane scoped');
  bn.className(list, 'rows');
  const preview = { file: 'src/App.tsrx', mockBn: bn } as Parameters<typeof pageListIssues>[0];
  const issues = () => pageListIssues(preview, postcss).map(issue => issue.id);
  return { bn, parent, list, issues };
}

test('only page lists reject a scrolling ancestor and a grid on the list itself', () => {
  const { bn, list, issues } = example();
  bn.stylesheet('.pane.scoped { overflow-y: auto } .rows { display: grid }');
  assert.deepEqual(issues(), []);
  bn.attr(list, 'data-bake-virtual', '48 5000 24 1');
  assert.deepEqual(issues(), ['list-grid', 'list-nested-scroll']);
});

test('ignore other elements, conditional CSS and class rules overridden by inline styles', () => {
  const { bn, parent, list, issues } = example();
  bn.attr(list, 'data-bake-virtual', '48 5000 24 1');
  bn.stylesheet('.other { overflow: auto } @media print { .rows { display: grid } }');
  assert.deepEqual(issues(), []);
  bn.stylesheet('.pane { overflow: scroll }');
  const visible = encodePropsStyles({ style: { overflowY: 'visible' } }).get(STYLE_KEY.overflowY);
  bn.style(parent, STYLE_KEY.overflowY, visible.value, visible.unit);
  assert.deepEqual(issues(), []);
  bn.stylesheet('.pane.scoped { overflow-y: auto !important }');
  assert.deepEqual(issues(), ['list-nested-scroll']);
});
