import assert from 'node:assert/strict';
import { test } from 'vitest';
import { changedItems } from './list-changed-items.js';
import { listRowEdits } from './list-row-edits.js';

const rows = (ids: string) => [...ids].map((id) => ({ id }));
const keyOf = (row: { id: string }) => row.id;
const again = <T extends object>(data: T[], ...at: number[]) =>
  data.map((row, i) => (at.includes(i) ? { ...row } : row));

test('the rows that have another item, as runs', () => {
  const data = rows('abcdefgh');
  assert.equal(changedItems(data, [...data], null), '');
  assert.equal(changedItems(data, again(data, 1, 2, 3, 6), null), '1:3:6:1');
});

test('rows that came or went are no other item for the rows behind them', () => {
  const data = rows('abcdefgh');
  const older = [...rows('xy'), ...data];
  assert.equal(changedItems(data, older, listRowEdits(data, older, keyOf)), '0:2');
  const fewer = data.slice(3);
  assert.equal(changedItems(data, fewer, listRowEdits(data, fewer, keyOf)), '');
  const both = again([data[0], ...rows('xy'), ...data.slice(2)], 5);
  assert.equal(changedItems(data, both, listRowEdits(data, both, keyOf)), '1:2:5:1');
});

test('with the place as the key, an item that moves is another item in both rows', () => {
  const [a, b] = rows('ab');
  const byPlace = (_: object, row: number) => String(row);
  assert.equal(changedItems([a, b], [b, a], listRowEdits([a, b], [b, a], byPlace)), '0:2');
});

test('many runs are told as one, from the first changed row to the last', () => {
  const data = rows('ab'.repeat(200));
  const every2nd = data.map((row, i) => (i % 2 ? { ...row } : row));
  assert.equal(changedItems(data, every2nd, null), '1:399');
});
