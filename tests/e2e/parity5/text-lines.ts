import { finite } from './measurements.ts';

/** Top and bottom of one text fragment, CSS px. */
export type Band = readonly [number, number];

// Native fragments share a line iff they belong to the same line box. DOM Range
// exposes only rectangles. Group fragments when their vertical overlap exceeds half
// the smaller height. Use the tallest one as the line's representative so a
// superscript cannot bridge two lines. Ignore reading order.
export function lineCount(fragments: readonly Band[]) {
  const height = ([top, bottom]: Band) => finite(bottom - top, 'text fragment height');
  const lines: Band[] = [];
  for (const band of fragments)
    if (!(height(band) > 0)) throw new Error('Invalid parity measurement: text fragment height');
  for (const band of [...fragments].sort((a, b) => height(b) - height(a))) {
    if (!lines.some((line) => Math.min(line[1], band[1]) - Math.max(line[0], band[0]) > height(band) / 2))
      lines.push(band);
  }
  return lines.length;
}

interface CapturedNode {
  bands?: Band[] | null;
  anonymousBands?: Band[][];
  noLine?: boolean;
  lines?: number | null;
  anonymousLines?: number[];
}

/**
 * Replaces the fragments the page callback measured with line counts. `null` says that a count does
 * not apply: a node without text of its own, or an inline box that is on no line.
 */
export function countLines(nodes: CapturedNode[]) {
  for (const n of nodes) {
    if (n.anonymousBands) n.anonymousLines = n.anonymousBands.map(lineCount);
    n.lines = n.bands && !n.noLine ? lineCount(n.bands) : null;
    delete n.bands;
    delete n.anonymousBands;
  }
}
