import { expect, test } from 'vitest';
import { fault } from './classes.mjs';

const css = `
      .row.tsrx-1 { padding: 4px; }
      .text.tsrx-1 { color: #111111; }
      .cut.tsrx-1 { overflow: hidden; }
`;
const screen = (row: string, text: string, rows = 12) => ({
  css,
  nodes: Array.from({ length: rows }, (_, i) => [
    { tag: 'View', text: null, parent: null, classList: row.split(' ') },
    { tag: 'Text', text: `R000${i} words`, parent: i * 2, classList: text.split(' ') },
  ]).flat(),
});

test('a page counts when each row and text gets the rules of its classes', () => {
  expect(fault('text-address-scroll', screen('tsrx-1 row', 'tsrx-1 text cut'))).toBeUndefined();
  expect(fault('text-wrapped-scroll', screen('tsrx-1 row', 'tsrx-1 text'))).toBeUndefined();
});

test('a row or a text without the name of its component stops the kit', () => {
  expect(fault('text-address-scroll', screen('row', 'text cut'))).toContain('rule of .row');
  expect(fault('text-fits-scroll', screen('tsrx-1 row', 'text cut'))).toContain('rule of .text');
  expect(fault('text-wrapped-scroll', screen('tsrx-2 row', 'tsrx-1 text'))).toContain('rule of .row');
});

test('a cut page whose texts are not cut stops the kit, and so does one without rows', () => {
  expect(fault('text-fits-mount', screen('tsrx-1 row', 'tsrx-1 text'))).toContain('rule of .cut');
  expect(fault('text-fits-scroll', screen('tsrx-1 row', 'tsrx-1 text cut', 3))).toContain('only 3 rows');
});
