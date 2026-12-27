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
  steps: { do: Step; shows: Seen['shows']; sends?: number }[];
};
const table: {
  cases: Row[];
  nested: { name: string; scrollers: { above: number; onRefresh: boolean }[]; answers: number | null }[];
  place: { name: string; boxTop: number; coveredTo: number; spinnerTop: number }[];
} = JSON.parse(readFileSync(new URL('../../../docs/design/pull-to-refresh/cases.json', import.meta.url), 'utf8'));

const plan = ({ onRefresh, refreshing, steps }: Row) => ({ onRefresh, refreshing, steps: steps.map((s) => s.do) });
const owed = ({ steps }: Row) => steps.map(({ shows, sends = 0 }) => ({ shows, sends }));

test('the table has every row', () => {
  const rows = [...new Set(table.cases.map((c) => c.row))];
  expect(rows).toEqual([...Array.from({ length: 17 }, (_, i) => String(i + 1)), 'c', 'd', 'g']);
  expect([table.cases.length, table.nested.length, table.place.length]).toEqual([30, 9, 4]);
});

test.each(table.cases)('the model has row $row: $name', (row) => {
  expect(expected(plan(row))).toEqual(owed(row));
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
