import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { BOX, BOXES, colorAt, PAGE, PARAGRAPHS, SPANS, stepText } from './boxes.ts';
import { UPDATE } from './rows.ts';

const page = readFileSync(new URL('Boxes.tsrx', import.meta.url), 'utf8');

test('all boxes are on a small screen, also below the bars of the system', () => {
  const inRow = Math.floor(PAGE / (BOX.width + 2 * BOX.gap));
  expect(Math.ceil(BOXES / inRow) * (BOX.height + 2 * BOX.gap)).toBeLessThan(400);
  expect(PARAGRAPHS * 20).toBeLessThanOrEqual(400);
});

test('200 boxes in text, and each is written out in the page', () => {
  expect(PARAGRAPHS * SPANS).toBe(200);
  expect(page.match(/<text class="span">/g)).toHaveLength(SPANS);
});

test('no box has a border, a corner or a shadow', () => {
  expect(page).not.toMatch(/border|radius|shadow|outline/);
});

test('every update paints another color, and says which one it is', () => {
  const times = Array.from({ length: UPDATE.times + 1 }, (_, time) => time);
  expect(new Set(times.map(colorAt)).size).toBe(times.length);
  expect(4 * UPDATE.times).toBeLessThanOrEqual(255);
  expect(stepText(UPDATE.times)).toBe('step 60 of 60');
});
