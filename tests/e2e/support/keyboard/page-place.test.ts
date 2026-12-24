import { describe, expect, test } from 'vitest';
import { openingProblem } from './motion.ts';
import { describePlaces, pagePlaces } from './page-place.ts';

const at = (found: Parameters<typeof pagePlaces>[0]) => pagePlaces(found).map((place) => place.at);

describe('where the page is, read from two labels', () => {
  test('one label is enough, and the result names it', () => {
    const found = { 'Postal code': [0, null, 250, 334], Company: [0, 0, 250, null] };
    expect(pagePlaces(found)).toEqual([
      { at: 0, read: 'Postal code + Company' },
      { at: 0, read: 'Company' },
      { at: 250, read: 'Postal code + Company' },
      { at: 334, read: 'Postal code' },
    ]);
  });

  test('two labels that disagree give no place', () => {
    expect(pagePlaces({ 'Postal code': [0, 250], Company: [0, 249] })[1]).toEqual({
      at: null,
      read: 'they disagree: Postal code 250, Company 249',
    });
  });

  test('a frame without a label has no place', () => {
    expect(pagePlaces({ 'Postal code': [0, null], Company: [0, null] })[1]).toEqual({ at: null, read: 'no label' });
  });

  test('both labels need a sample for each frame', () => {
    expect(() => pagePlaces({ 'Postal code': [0, 1], Company: [0] })).toThrow('"Company" has 1 frames, not 2');
  });

  test('a jump under the keyboard fails with its distance', () => {
    const postal = [0, 0, 0, 0, 0, null, null, null, 334, 334, 334, 334, 334, 334, 334];
    const company = postal.map((_, i) => (i < 8 ? 0 : null));
    const places = at({ 'Postal code': postal, Company: company });
    expect(places).not.toContain(null);
    expect(openingProblem(places as number[], 334, 4)).toMatch(/^frame 8 moves 334 of 334, the curve at most /);
  });

  test('each frame has a line with its time', () => {
    const places = pagePlaces({ 'Postal code': [0, null], Company: [0, 0] });
    expect(describePlaces(places, [1000.4, 1021.9])).toBe('0: 0 ms, 0 (Postal code + Company)\n1: 22 ms, 0 (Company)');
    expect(describePlaces(places)).toBe('0: 0 (Postal code + Company)\n1: 0 (Company)');
  });
});
