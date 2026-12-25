// The labels of the page that shows how a text of one line looks. The app page (App.tsrx) and picture.mjs both read them.

export interface Label {
  name: string;
  text: string;
  size: 10 | 16;
  /** px between the letters. */
  spacing?: number;
  /** Stands at the right edge of its box. */
  end?: boolean;
}

export const WIDTH = 300;
/** px. Every row has this height, so no row moves another one. */
export const HEIGHT = 40;
/** px. A bar in a colour of its own above the rows: picture.mjs finds the page in a picture by it. */
export const MARK = { height: 8, color: '#ff00ff' };

const PLAIN = 'Save 12 files today';
const EMOJI = 'Done \u{1f44d} for today';

export const LABELS: Label[] = [
  { name: 'plain-16', text: PLAIN, size: 16 },
  { name: 'plain-10', text: PLAIN, size: 10 },
  { name: 'plain-end-16', text: PLAIN, size: 16, end: true },
  { name: 'emoji-16', text: EMOJI, size: 16 },
  { name: 'emoji-10', text: EMOJI, size: 10 },
  { name: 'emoji-end-16', text: EMOJI, size: 16, end: true },
  { name: 'wide-16', text: PLAIN, size: 16, spacing: 1 },
  { name: 'wide-10', text: PLAIN, size: 10, spacing: 1 },
  { name: 'wide-end-16', text: PLAIN, size: 16, spacing: 1, end: true },
  { name: 'tight-16', text: PLAIN, size: 16, spacing: -0.4 },
];

/** App.tsrx writes these on each text, picture.mjs too. */
export const styleOf = (label: Label) => ({
  width: `${WIDTH}px`,
  fontSize: `${label.size}px`,
  letterSpacing: `${label.spacing ?? 0}px`,
  textAlign: label.end ? ('right' as const) : ('left' as const),
});
