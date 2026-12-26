// The rows of the two bench-scroll variants for #532. Every word is used once: the core and the hosts keep the size of
// a text they have measured, and a second row with the same text or word would cost nothing.

/** `pieces`, `styles` and `clamped` have the texts of `wrapped`, each in two pieces (App.tsrx, for the sign of a cut text). */
export type TextKind = 'wrapped' | 'fits' | 'address' | 'pieces' | 'styles' | 'clamped' | SeamKind;
/** For the kerning over a color (rules-kerning.md): the color changes inside a word. `kerned`: between two other letters in each text.
 * `repeated`: between the letters of one of eight pairs. */
export type SeamKind = 'kerned' | 'repeated';

/** px. The text's box. Every word of `wrapped` and `fits` is narrower, every address of `address` is wider. */
export const BOX = 280;
export const FONT = 15;
/** The rows of a List have a fixed height; the text inside has none, so it is measured. */
export const ROW_HEIGHT = { wrapped: 96, fits: 48, address: 48, pieces: 96, styles: 96, clamped: 96, kerned: 96, repeated: 96 };
/** `fits` and `address` are the two halves of the cut rows. */
export const ROWS = { wrapped: 1000, fits: 500, address: 500, pieces: 1000, styles: 1000, clamped: 1000, kerned: 1000, repeated: 1000 };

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

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const HANGUL = 11_172;
/** Hangul syllable `k`, another one for each k below HANGUL. */
const syllable = (k: number) => String.fromCharCode(0xac00 + ((k * 7919) % HANGUL));
const KNOWN = { latin: ['AV', 'To', 'LT', 'P.'], korean: ['가나', '그리', '토요', '하다'] };

/** The texts with an even number are Latin at the color, the others Korean. */
export const isKorean = (row: number) => row % 2 === 1;

/** The two letters at the color of text `row`. For `kerned` no pair comes twice below 6,200, and no Hangul syllable. */
export function pairOf(kind: SeamKind, row: number): string {
  const at = row >> 1;
  if (kind === 'repeated') return KNOWN[isKorean(row) ? 'korean' : 'latin'][at % 4]!;
  if (isKorean(row)) return syllable(at * 2) + syllable(at * 2 + 1);
  const pairs = LETTERS.length ** 2;
  if (at >= pairs) throw new Error(`only ${pairs} pairs`);
  const k = (at * 7919) % pairs;
  return LETTERS[Math.floor(k / LETTERS.length)]! + LETTERS[k % LETTERS.length]!;
}

const FIRST = 8; // letters of the Latin word before the pair: enough to be no other word

/** The third word has the color change in its middle: `<8 letters>A|V<word>`, or `가|나` between two syllables. */
function seamText(kind: SeamKind, row: number, words: string[]): string {
  const [first, ...rest] = words;
  const pair = pairOf(kind, row);
  if (isKorean(row)) return [first, syllable(row) + pair + syllable(row + 1), ...rest].join(' ');
  const [before, after, ...others] = rest;
  return [first, before!.slice(0, FIRST) + pair + after, ...others].join(' ');
}

export function textOf(kind: TextKind, row: number): string {
  const words = (count: number) => Array.from({ length: count }, (_, i) => word(row * PER_ROW + i));
  if (kind === 'address') {
    const [host, ...path] = words(8);
    // No space after the name: the line would be cut behind it, and the address would never be on it.
    return `${nameOf(row)},${host}.com/${path.join('/')}`;
  }
  if (kind === 'kerned' || kind === 'repeated')
    return `${nameOf(row)} ${seamText(kind, row, words(4 + (row % 6)))}`;
  // `wrapped`: 4 to 9 words, 2 to 4 lines. `fits`: always more than one line, so each row is cut.
  return [nameOf(row), ...words(kind === 'fits' ? 7 : 4 + (row % 6))].join(' ');
}

/** The two pieces of a text: the second one starts at the space after the third word, in the middle of a line or near its end. */
export function piecesOf(text: string, kind: TextKind = 'pieces'): [string, string] {
  let at = text.split(' ', 3).join(' ').length;
  if (kind === 'kerned' || kind === 'repeated') {
    const word = text.split(' ', 2).join(' ').length + 1;
    at = word + (text.charCodeAt(word) >= 0xac00 ? 2 : FIRST + 1);
  }
  return [text.slice(0, at), text.slice(at)];
}

/** The update page: so many rows, and so many times all of them get a text whose words are new. */
export const UPDATE = { rows: 100, times: 60, everyMs: 100, startMs: 4000 };

/** Row `row` of the update page after `time` updates. Its words are on no other row and in no other update. */
export const updatedText = (time: number, row: number, kind: TextKind = 'wrapped') =>
  textOf(kind === 'kerned' || kind === 'repeated' ? kind : 'wrapped', time * UPDATE.rows + row);

/**
 * The same page with an update that keeps every width: only the number in the name is another one, and the digits of
 * Roboto all have one width. No text comes twice, as above, but its words do.
 */
export const keptText = (time: number, row: number) =>
  textOf('wrapped', row).replace(nameOf(row), nameOf(time * UPDATE.rows + row));

/**
 * The remount pages, for #514: new views with new texts, as often as the update page changes. All of them are on the
 * screen, in two columns, so each is measured and drawn for the first time in every remount.
 */
export const REMOUNT = {
  label: { rows: 100, box: 185, height: 14 },
  wrapped: { rows: 24, box: 185, height: 56 },
  font: 10,
  lineHeight: 14,
  /** After each 60 remounts but the last, the page rests, so that the CPU time of one block can be read. */
  restMs: 3000,
  /** The most blocks a page can have. No word comes twice in all of them. */
  blocks: 3,
};
export type RemountKind = 'label' | 'wrapped';

/** Text `row` after `time` remounts. A label is two words on one line. No word comes twice on a page. */
export function remountedText(kind: RemountKind, time: number, row: number): string {
  const at = time * REMOUNT[kind].rows + row;
  return kind === 'label' ? `${word(at * 2)} ${word(at * 2 + 1)}` : textOf('wrapped', at);
}

export const rowsOf = (kind: TextKind) =>
  Array.from({ length: ROWS[kind] }, (_, id) => ({ id, text: textOf(kind, id) }));
