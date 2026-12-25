// The rows of the two bench-scroll variants for #532. Every word is used once: the core and the hosts keep the size of
// a text they have measured, and a second row with the same text or word would cost nothing.

export type TextKind = 'wrapped' | 'fits' | 'address';

/** px. The text's box. Every word of `wrapped` and `fits` is narrower, every address of `address` is wider. */
export const BOX = 280;
export const FONT = 15;
/** The rows of a List have a fixed height; the text inside has none, so it is measured. */
export const ROW_HEIGHT = { wrapped: 96, fits: 48, address: 48 };
/** `fits` and `address` are the two halves of the cut rows. */
export const ROWS = { wrapped: 1000, fits: 500, address: 500 };

const CONSONANTS = 'bdgkmnpsvz';
const VOWELS = 'ae';
const SYLLABLES = [...CONSONANTS].flatMap((c) => [...VOWELS].map((v) => c + v));
const WORDS = SYLLABLES.length ** 4;

/** Word `k`, 8 to 10 letters. Its first 8 letters are those of no other word below WORDS. */
export function word(k: number): string {
  if (k >= WORDS) throw new Error(`only ${WORDS} words`);
  let rest = (k * 7919) % WORDS; // 7919 has no common divisor with WORDS: each k gives another number
  let text = '';
  for (let i = 0; i < 4; i++) {
    text += SYLLABLES[rest % SYLLABLES.length];
    rest = Math.floor(rest / SYLLABLES.length);
  }
  return text + ['', 'n', 'ns'][k % 3];
}

/** The name of a row, at the start of its text. android.mjs finds the list's position by it. */
export const nameOf = (row: number) => `R${String(row).padStart(4, '0')}`;

const PER_ROW = 9;

export function textOf(kind: TextKind, row: number): string {
  const words = (count: number) => Array.from({ length: count }, (_, i) => word(row * PER_ROW + i));
  if (kind === 'address') {
    const [host, ...path] = words(8);
    // No space after the name: the line would be cut behind it, and the address would never be on it.
    return `${nameOf(row)},${host}.com/${path.join('/')}`;
  }
  // `wrapped`: 4 to 9 words, 2 to 4 lines. `fits`: always more than one line, so each row is cut.
  return [nameOf(row), ...words(kind === 'wrapped' ? 4 + (row % 6) : 7)].join(' ');
}

/** The update page: so many rows, and so many times all of them get a text whose words are new. */
export const UPDATE = { rows: 100, times: 60, everyMs: 100, startMs: 4000 };

/** Row `row` of the update page after `time` updates. Its words are on no other row and in no other update. */
export const updatedText = (time: number, row: number) => textOf('wrapped', time * UPDATE.rows + row);

/**
 * The remount pages, for #514: new views with new texts, as often as the update page changes. All of them are on the
 * screen, in two columns, so each is measured and drawn for the first time in every remount.
 */
export const REMOUNT = {
  label: { rows: 100, box: 185, height: 14 },
  wrapped: { rows: 24, box: 185, height: 56 },
  /** For #1176: 1,000 rows of one word, in one column. Only the first ones are on the screen. */
  first: { rows: 1000, box: 185, height: 14 },
  font: 10,
  lineHeight: 14,
  /** After each 60 remounts but the last, the page rests, so that the CPU time of one block can be read. */
  restMs: 3000,
  /** The most blocks a page can have. No word comes twice in all of them. */
  blocks: 3,
};
export type RemountKind = 'label' | 'wrapped' | 'first';

/** Text `row` after `time` remounts. A label is two words on one line. No word comes twice on a page. */
export function remountedText(kind: RemountKind, time: number, row: number): string {
  const at = time * REMOUNT[kind].rows + row;
  // 181 times 1,000 rows need more words than there are. No word ends in q, so the second time each is new too.
  if (kind === 'first') return word(at % WORDS) + (at < WORDS ? '' : 'q');
  return kind === 'label' ? `${word(at * 2)} ${word(at * 2 + 1)}` : textOf('wrapped', at);
}

export const rowsOf = (kind: TextKind) =>
  Array.from({ length: ROWS[kind] }, (_, id) => ({ id, text: textOf(kind, id) }));
