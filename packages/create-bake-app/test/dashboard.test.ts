import assert from 'node:assert/strict';
import { test } from 'vitest';
import { dashboard, toggle } from '../templates/react-shadcn/src/dashboard/projects.ts';
test('shipping a project moves it between filters, updates the chart and can be undone', () => {
  const shipped = ['Orbit player', 'Field notes'];
  const done = toggle(shipped, 'Bloom identity');
  assert.deepEqual(
    dashboard(done, 'In review').visible.map((p) => p.name),
    ['Lumen site'],
  );
  assert.deepEqual(dashboard(done, 'Shipped').hours, [5, 6, 4, 7, 4]);
  assert.deepEqual(dashboard(done, 'All').hours, [7, 6, 7, 8, 6]);
  assert.deepEqual(dashboard([], 'Shipped').hours, [0, 0, 0, 0, 0]);
  assert.deepEqual(toggle(done, 'Bloom identity'), shipped);
});
