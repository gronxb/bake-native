import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createTimelineLayout } from './virtual-list-engine.js';

type Step = {
  view?: number;
  row?: number;
  end?: boolean;
  offset?: number;
  reader?: number;
  edits?: [at: number, removed: number, added: number];
  count?: number;
  measure?: number;
  heights?: Record<string, number>;
};
type History = {
  name: string;
  count: number;
  estimate: number;
  sticky?: boolean;
  inverted?: boolean;
  fixed?: boolean;
  steps: Step[];
  expected: number;
  /** Where an offset ends that is not rounded to the pixels of the screen. */
  exact?: number;
};
type Row = { id: string };

const { histories } = JSON.parse(
  readFileSync(new URL('../../../docs/design/list-place/goals.json', import.meta.url), 'utf8'),
) as { histories: History[] };
assert.ok(histories.length > 0);

for (const history of histories)
  test(`rule 8 step by step, ${history.name}`, () => {
    let made = 0;
    const make = (count: number): Row[] => Array.from({ length: Math.max(0, count) }, () => ({ id: `r${made++}` }));
    const flags = {
      estimatedHeight: history.estimate,
      dynamic: !history.fixed,
      stickyToBottom: Boolean(history.sticky),
      alignToEnd: false,
      inverted: Boolean(history.inverted),
      overscan: 0,
    };
    const layout = createTimelineLayout({ count: history.count, ...flags });
    let rows = make(history.count);
    const render = () => layout.syncConfig({ data: rows, keyExtractor: (row: Row) => row.id, ...flags });
    const measureShown = (height: number) => {
      for (let turn = 0; turn < 100; turn++) {
        const { start, end } = layout.visibleRange();
        let changed = false;
        for (let row = start; row < end; row++)
          changed = layout.measureRow(row, rows[row].id, height).changed || changed;
        if (!changed) return;
      }
      assert.fail('the list never rests');
    };
    render();
    for (const step of history.steps) {
      if (step.view !== undefined) layout.setViewport(step.view);
      if (step.row !== undefined) layout.scrollToIndex(step.row);
      if (step.end) layout.scrollToEnd();
      if (step.offset !== undefined) layout.scrollToOffset(step.offset);
      if (step.reader !== undefined) layout.onUserScroll(step.reader);
      if (step.edits || step.count !== undefined) {
        const next = [...rows];
        if (step.edits) next.splice(step.edits[0], step.edits[1], ...make(step.edits[2]));
        const count = step.count ?? next.length;
        rows = [...next, ...make(count - next.length)].slice(0, count);
        render();
      }
      if (step.measure !== undefined) measureShown(step.measure);
      for (const [row, height] of Object.entries(step.heights ?? {}))
        layout.measureRow(Number(row), rows[Number(row)].id, height);
    }
    const expected = history.exact ?? history.expected;
    assert.ok(Math.abs(layout.scrollY - expected) < 0.001, `${layout.scrollY}, not ${expected}`);
  });
