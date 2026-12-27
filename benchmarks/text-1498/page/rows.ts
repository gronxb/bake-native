// The text pages of #1498. Every word and every price is on a page once: a size that the core or a host has kept would cost nothing.

export type TextKind = 'price' | 'wrapped' | 'arabic' | 'korean';

/** Texts in a page. A paragraph has 120 words. */
export const ROWS = { price: 1000, wrapped: 1000, arabic: 40, korean: 40 };
export const PARAGRAPH = 120;
/** px. The width of every text but a price. No word is wider. */
export const BOX = 280;
export const FONT = 15;

/** Text `k` of `parts` pieces out of `pieces`. No two `k` below pieces.length ** parts give the same one. */
function spell(pieces: string[], parts: number, k: number): string {
  const all = pieces.length ** parts;
  if (k >= all) throw new Error(`only ${all} words`);
  let rest = (k * 7919) % all; // a prime that divides no number of pieces here: each k gives another number
  let text = '';
  for (let i = 0; i < parts; i++) {
    text += pieces[rest % pieces.length];
    rest = Math.floor(rest / pieces.length);
  }
  return text;
}

const LATIN = [...'bdgkmnpsvz'].flatMap((c) => ['a', 'e'].map((v) => c + v));
const ARABIC = [...'بتجحدرسصطعفقكلمن'];
const KOREAN = [...'가나다라마바사아자차카타파하고노도로모보소오조초코토포호구누두루'];

/** Word `k` of a script. The endings make words of different lengths; the part before them is of one word only. */
export const word = {
  wrapped: (k: number) => spell(LATIN, 4, k) + ['', 'n', 'ns'][k % 3],
  arabic: (k: number) => spell(ARABIC, 4, k) + ['', 'ة', 'ات'][k % 3],
  korean: (k: number) => spell(KOREAN, 3, k) + ['', '는', '에서'][k % 3],
};

const PER_ROW = 9;
const words = (kind: keyof typeof word, first: number, count: number) =>
  Array.from({ length: count }, (_, i) => word[kind](first + i)).join(' ');

export function textOf(kind: TextKind, row: number): string {
  // As a price in CoinList: two digits after the point, and commas.
  if (kind === 'price') return `$${(1000 + row * 7.13).toFixed(2).replace(/\B(?=(?:\d{3})+\.)/g, ',')}`;
  // 4 to 9 words, 2 to 4 lines: the ordinary paragraph of the #980 pages.
  if (kind === 'wrapped') return words(kind, row * PER_ROW, 4 + (row % 6));
  return words(kind, row * PARAGRAPH, PARAGRAPH);
}

export const rowsOf = (kind: TextKind) =>
  Array.from({ length: ROWS[kind] }, (_, id) => ({ id, text: textOf(kind, id) }));
