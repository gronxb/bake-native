// How the text of a node's children reads as one string: inline runs concatenate as rendered,
// separate boxes are apart.
//
// The desktop host gives UI Automation one Text element per inline run of a paragraph (`code`
// then `.`), and one element per block or flex item (a status line, a button). It says nothing
// about which is which, so the boxes decide: a run that starts where the run before it ends, on
// the same line, continues it (web `innerText` puts nothing between them either; any space is in
// the runs' own text). Anything else is apart, joined by one space, as the engines join block
// siblings once whitespace is collapsed.
//
// Limits: a run that wraps to the next line at a point with no whitespace (a CJK break between
// two runs) reads with a space there, and two separate boxes that sit on one line nearer than
// half a line apart read as one run.
import type { Rect } from './geometry.ts';

/** ARIA roles of phrasing content: what a run of a paragraph can be. */
const INLINE_ROLES = new Set([
  'text',
  'link',
  'emphasis',
  'strong',
  'code',
  'mark',
  'deletion',
  'insertion',
  'subscript',
  'superscript',
  'time',
]);

/** What one child contributes to its parent's text. */
export interface Piece {
  /** The child's text as it shows it, whitespace kept. */
  text: string;
  /** A leaf run of phrasing content, which can sit inside a line with others. */
  inline: boolean;
  rect?: Rect;
}

/**
 * A child's piece: its text, or for a run with no name of its own but a box, the whitespace it
 * is (the host names a run by its text with whitespace trimmed, so a space-only run is nameless).
 */
export function pieceOf(uia: any, role: string | undefined, text: string | undefined): Piece | undefined {
  const inline = role !== undefined && INLINE_ROLES.has(role) && !(uia.children ?? []).length;
  const rect: Rect | undefined = uia.rect;
  if (text !== undefined) return { text, inline, ...(rect ? { rect } : {}) };
  if (inline && rect && rect.width > 0 && rect.height > 0 && typeof uia.name === 'string' && !uia.offscreen) {
    return { text: ' ', inline, rect };
  }
  return undefined;
}

/** Whether `b` starts on the line `a` ends on, where `a` ends. */
export function continues(a: Piece, b: Piece): boolean {
  if (!a.inline || !b.inline || !a.rect || !b.rect) return false;
  const line = Math.min(a.rect.height, b.rect.height);
  if (!(line > 0)) return false;
  const aBottom = a.rect.y + a.rect.height;
  // B's first line is A's last line: their tops agree within half a line.
  if (Math.abs(b.rect.y - (aBottom - line)) >= line / 2) return false;
  // Runs of one line each: B starts at A's right edge. A run of more lines is the box around all
  // of them, so it ends somewhere left of its right edge, or starts somewhere right of its left.
  const aRight = a.rect.x + a.rect.width;
  const oneLine = a.rect.height < line * 1.5 && b.rect.height < line * 1.5;
  return oneLine ? Math.abs(b.rect.x - aRight) < line / 2 : b.rect.x <= aRight + line / 2;
}

/** The pieces as one text: runs that continue each other as they are, the rest a space apart. */
export function joinPieces(pieces: Piece[]): string {
  let out = '';
  pieces.forEach((piece, index) => {
    if (index > 0 && continues(pieces[index - 1], piece)) out += piece.text;
    else out = index > 0 ? `${out.trimEnd()} ${piece.text.trimStart()}` : piece.text;
  });
  return out.trim();
}
