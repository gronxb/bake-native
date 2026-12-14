// Source map VLQ decoding and offset-to-original-position mapping.

const B64: Record<string, number> = Object.fromEntries(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]),
);

export type DecodedSegment = [number, number, number, number];

/** Decoded `mappings`: per generated line, sorted [column, source, line, column] segments. */
export function decodeMappings(map: { mappings: string }): DecodedSegment[][] {
  const lines: DecodedSegment[][] = [];
  let src = 0,
    ol = 0,
    oc = 0;
  for (const text of map.mappings.split(';')) {
    const segs: DecodedSegment[] = [];
    let gc = 0;
    for (const seg of text.split(',')) {
      if (!seg) continue;
      const v: number[] = [];
      let shift = 0,
        value = 0;
      for (const ch of seg) {
        const d = B64[ch];
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      gc += v[0];
      if (v.length >= 4) {
        src += v[1];
        ol += v[2];
        oc += v[3];
        segs.push([gc, src, ol, oc]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** Original {source, line (1-based), column (0-based)} of a generated offset, or null. */
export function originalPosition(
  map: { sources: string[] },
  decoded: DecodedSegment[][],
  lineStarts: number[],
  offset: number,
): { source: string; line: number; column: number } | null {
  let lo = 0,
    hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  const col = offset - lineStarts[lo];
  // The last segment at or before the offset on this line, else the closest line above.
  for (let l = lo; l >= 0 && l > lo - 200; l--) {
    const segs = decoded[l] ?? [];
    let best: DecodedSegment | null = null;
    for (const s of segs) if (l < lo || s[0] <= col) best = s;
    if (best) return { source: map.sources[best[1]], line: best[2] + 1, column: best[3] };
  }
  return null;
}

export function lineStartsOf(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}
