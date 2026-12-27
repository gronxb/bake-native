// docs/design/pull-to-refresh/cases.json: the rows that every host keeps, on the code of the web and on the oracle's model.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { expected, run, type Seen, type Step } from '../test/refresh-pull-oracle.ts';
import { pullOwner, spinnerTop } from './refresh-pull.js';

type Row = {
  row: string;
  name: string;
  hosts: 'all' | 'release' | 'system';
  onRefresh: boolean;
  refreshing: boolean;
  steps: { do: Step; shows: Seen['shows'] | 'follows'; sends?: number }[];
};
const table: {
  cases: Row[];
  nested: { name: string; scrollers: { above: number; onRefresh: boolean }[]; answers: number | null }[];
  place: { name: string; boxTop: number; coveredTo: number; spinnerTop: number }[];
} = JSON.parse(readFileSync(new URL('../../../docs/design/pull-to-refresh/cases.json', import.meta.url), 'utf8'));

const plan = ({ onRefresh, refreshing, steps }: Row) => ({ onRefresh, refreshing, steps: steps.map((s) => s.do) });
const owed = ({ steps }: Row) => steps.map(({ shows, sends = 0 }) => ({ shows, sends }));
// On iOS the system chooses the number.
const owedByTheSystem = (row: Row) =>
  owed(row).map((step) => (step.shows === 'follows' ? { ...step, shows: expect.any(Number) } : step));

test('the table has every row', () => {
  const rows = [...new Set(table.cases.map((c) => c.row))];
  expect(rows).toEqual(['1', '2', '3', 'i', ...Array.from({ length: 14 }, (_, i) => String(i + 4)), 'c', 'd', 'g']);
  expect([table.cases.length, table.nested.length, table.place.length]).toEqual([36, 9, 4]);
});

// The rows `i` are touches that iOS takes as a pull and the model does not.
test.each(table.cases.filter((c) => c.row !== 'i'))('the model has row $row: $name', (row) => {
  expect(expected(plan(row))).toEqual(owedByTheSystem(row));
});

test.each(table.cases.filter((c) => c.hosts !== 'system'))('row $row: $name', (row) => {
  expect(run(plan(row))).toEqual(owed(row));
});

test.each(table.nested)('nested, $name', ({ scrollers, answers }) => {
  expect(pullOwner(scrollers)).toBe(answers === null ? null : scrollers[answers]);
});

test.each(table.place)('place, $name', ({ boxTop, coveredTo, spinnerTop: top }) => {
  expect(spinnerTop(boxTop, coveredTo)).toBe(top);
});
