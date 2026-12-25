// The paragraphs of the picture page for "how high does a line of text stand". The app page (App.tsrx) and the Chromium
// probe (chromium.mjs) both read them, so both draw the same text in the same font file (Geist).

/** The text inside the paragraph. `size`, `bold` and `green` are classes of its own; without `size` it inherits. */
export interface Inside {
  size?: 15 | 16;
  bold?: boolean;
  green?: boolean;
}
export interface Row {
  name: string;
  /** px. Geist's own line is 58 device px (19.33 px) high at 15 px and scale 3: 14 and 17 are smaller, 20 and 21 larger. */
  line: 14 | 17 | 20 | 21;
  /** Cut after 4 lines, with "…". */
  clamp?: boolean;
  /** Without it the paragraph is one string. */
  inside?: Inside;
  text: [before: string, inside: string, after: string];
  /** The native side draws the inner text at 16 px until this issue is repaired. */
  wrongUntil?: string;
}

export const WIDTH = 280;
export const FONT = 15;
/** px. Every row has a fixed height, so no row moves another one. */
export const heightOf = (row: Row) => (row.clamp ? 4 * row.line + 8 : 3 * row.line + 8);

const LONG = 'The quick brown fox jumps over the lazy dog and runs along the river bank until dusk.';
const PIECES: Row['text'] = ['The quick brown fox', ' jumps over the lazy dog', ' and runs along the river bank until dusk.'];
type Line = Row['line'];
const wrapped = (line: Line): Row => ({ name: `wrapped-${line}`, line, text: [LONG, '', ''] });
const oneFont = (line: Line): Row => ({ name: `one-font-${line}`, line, text: PIECES, inside: { size: 15 } });
const pieces = (line: Line, size: 15 | 16): Row => ({
  name: `pieces-${size}-${line}`,
  line,
  text: PIECES,
  inside: { size, green: true },
});
const styles = (line: Line, size: 15 | 16): Row => ({
  name: `styles-${size}-${line}`,
  line,
  text: PIECES,
  inside: { size, bold: true, green: true },
});
const clamped = (line: Line, size: 15 | 16): Row => ({
  name: `clamped-${size}-${line}`,
  line,
  clamp: true,
  text: [PIECES[0], PIECES[1], `${PIECES[2]} ${LONG} ${LONG}`],
  inside: { size, green: true },
});

/** The classes of a paragraph and of the text inside. App.tsrx and chromium.mjs have the same rules for them. */
export const classOf = (row: Row) => `text line${row.line}${row.clamp ? ' clamp' : ''}`;
export const insideClassOf = ({ size, bold, green }: Inside) =>
  [size && `size${size}`, bold && 'bold', green && 'green'].filter(Boolean).join(' ');

/** `tall`: the line is higher than the font. `short`: lower. Each page fits on one phone screen. */
export const PAGES: Record<'tall' | 'short', Row[]> = {
  tall: [
    wrapped(20),
    pieces(20, 15),
    pieces(20, 16),
    oneFont(20),
    styles(20, 15),
    styles(20, 16),
    clamped(20, 15),
    clamped(20, 16),
    pieces(21, 15),
    { name: 'inherited-20', line: 20, text: PIECES, inside: { green: true }, wrongUntil: '#1141' },
  ],
  short: [
    wrapped(14),
    pieces(14, 15),
    pieces(14, 16),
    oneFont(14),
    styles(14, 15),
    clamped(14, 15),
    wrapped(17),
    pieces(17, 15),
    clamped(17, 15),
  ],
};
