/**
 * `code` with each of these elements as a fragment. The children stay and no line moves. What stands in an attribute
 * of such an element goes with it.
 */
export function asFragments(code: string, elements: readonly any[]): string {
  const openings = elements.map((element) => element.openingElement);
  const edits: [start: number, end: number, text: string][] = [];
  for (const { openingElement: opening, closingElement: closing } of elements) {
    if (openings.some(({ start, end }) => start < opening.start && opening.end <= end)) continue;
    const lines = code.slice(opening.start, opening.end).replace(/[^\n]/g, '');
    edits.push([opening.start, opening.end, `<>${lines}${closing ? '' : '</>'}`]);
    if (closing) edits.push([closing.start, closing.end, '</>']);
  }
  let out = code;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return out;
}
