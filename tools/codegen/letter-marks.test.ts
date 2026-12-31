import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { letterMarks, markRanges, UNICODE } from './letter-marks.ts';

const read = (path: string) =>
  readFileSync(new URL(`../../native/rust/crates/bake-text/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const facts = read(`unicode/GraphemeBreakProperty-${UNICODE}.txt`);

describe('the table of the marks that belong to the letter before them', () => {
  it('is what the generator makes of the checked-in file of Unicode', () => {
    expect(read('src/letter_marks.rs')).toBe(letterMarks(facts));
  });

  it('has as many code points as the file says', () => {
    // Under each kind the file has a line "# Total code points: N".
    const total = (kind: string) =>
      Number(new RegExp(`; ${kind} #[^\\n]*\\n\\n# Total code points: (\\d+)`).exec(facts)?.[1]);
    const count = markRanges(facts).reduce((sum, [start, end]) => sum + end - start + 1, 0);
    expect(count).toBe(total('Extend') + total('SpacingMark') + total('ZWJ'));
  });

  it('joins neighbours and leaves the other kinds out', () => {
    const file = [
      '0600..0605 ; Prepend # Cf',
      '0300..036F ; Extend # Mn',
      '0370 ; SpacingMark # Mc',
      '200D ; ZWJ # Cf',
      '1160..11A7 ; V # Lo',
    ];
    expect(markRanges(file.join('\n'))).toEqual([
      [0x300, 0x370],
      [0x200d, 0x200d],
    ]);
  });

  it('refuses the file of another version', () => {
    expect(() => letterMarks('# GraphemeBreakProperty-16.0.0.txt\n')).toThrow('not the file of Unicode');
  });
});
