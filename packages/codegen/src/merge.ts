// Line diffs and three-way merges for `bake diff` / `bake upgrade` (docs/design/bake-add.md).
//
// `lcsPairs` aligns two line lists (the longest common subsequence, with the common head and tail
// taken first: registry modules are small files where most lines match). `unifiedDiff` prints a
// git-style hunk view of two texts. `merge3` merges the registry's new version of a file into the
// app's copy, with the version the app last took from the registry as the base: a region only one
// side changed takes that side; a region both sides changed the same way takes it once; any other
// region is a conflict, written with git's markers so editors and `git diff` show it as one.
//
// Texts are compared by line, with CRLF read as LF (a Windows checkout with core.autocrlf), and the
// output uses LF.

/** `text` as lines, without line ends. A final newline does not make an extra empty line. */
export function splitLines(text: string | null | undefined): string[] {
  const t = String(text ?? '').replace(/\r\n/g, '\n');
  if (t === '') return [];
  const lines = t.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const joinLines = (lines: string[]): string => (lines.length ? lines.join('\n') + '\n' : '');

/**
 * Pairs [i, j] (increasing in both) of equal lines a[i] === b[j] forming a longest common
 * subsequence. Common head and tail first, then a table over the middle (which, for the files a
 * module has, stays small).
 */
export function lcsPairs(a: string[], b: string[]): [number, number][] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const pairs: [number, number][] = [];
  for (let k = 0; k < head; k++) pairs.push([k, k]);
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n > 0 && m > 0) {
    if (n * m > 25_000_000) throw new Error(`file too large to diff (${a.length} × ${b.length} lines)`);
    // len[i][j]: LCS length of a[head+i..] and b[head+j..], in one flat array.
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        len[i * w + j] =
          a[head + i] === b[head + j]
            ? len[(i + 1) * w + j + 1]! + 1
            : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[head + i] === b[head + j]) {
        pairs.push([head + i, head + j]);
        i++;
        j++;
      } else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++;
      else j++;
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

export interface DiffEdit {
  op: ' ' | '-' | '+';
  line: string;
}

/** The edit script from a to b: [{ op: ' ' | '-' | '+', line }]. */
export function diffLines(a: string[], b: string[]): DiffEdit[] {
  const out: DiffEdit[] = [];
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...lcsPairs(a, b), [a.length, b.length] as [number, number]]) {
    while (i < pi) out.push({ op: '-', line: a[i++]! });
    while (j < pj) out.push({ op: '+', line: b[j++]! });
    if (pi < a.length) {
      out.push({ op: ' ', line: a[i]! });
      i++;
      j++;
    }
  }
  return out;
}

/** { added, removed } line counts from a to b. */
export function diffStat(
  before: string | null | undefined,
  after: string | null | undefined,
): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const e of diffLines(splitLines(before), splitLines(after))) {
    if (e.op === '+') added++;
    else if (e.op === '-') removed++;
  }
  return { added, removed };
}

export interface UnifiedDiffOptions {
  from?: string;
  to?: string;
  context?: number;
}

/**
 * A unified diff of two texts (`--- a/<from>` / `+++ b/<to>` and `@@` hunks with `context` lines
 * around each change). '' when they are the same. `before` / `after` null: the file is added /
 * deleted.
 */
export function unifiedDiff(
  before: string | null | undefined,
  after: string | null | undefined,
  { from = 'a', to = 'b', context = 3 }: UnifiedDiffOptions = {},
): string {
  const a = splitLines(before);
  const b = splitLines(after);
  const edits = diffLines(a, b);
  if (!edits.some((e) => e.op !== ' ')) return '';
  const lines = [`--- ${before === null ? '/dev/null' : from}`, `+++ ${after === null ? '/dev/null' : to}`];
  // Positions (in edits) of changes, grouped into hunks whose context touches.
  const changed = edits.map((e, k) => (e.op === ' ' ? -1 : k)).filter((k) => k >= 0);
  let k = 0;
  while (k < changed.length) {
    let start = Math.max(0, changed[k]! - context);
    let end = changed[k]!;
    while (k + 1 < changed.length && changed[k + 1]! - end <= 2 * context + 1) end = changed[++k]!;
    end = Math.min(edits.length - 1, end + context);
    k++;
    // Line numbers at `start`.
    let aLine = 1;
    let bLine = 1;
    for (let p = 0; p < start; p++) {
      if (edits[p]!.op !== '+') aLine++;
      if (edits[p]!.op !== '-') bLine++;
    }
    const slice = edits.slice(start, end + 1);
    const aCount = slice.filter((e) => e.op !== '+').length;
    const bCount = slice.filter((e) => e.op !== '-').length;
    lines.push(`@@ -${aCount ? aLine : aLine - 1},${aCount} +${bCount ? bLine : bLine - 1},${bCount} @@`);
    for (const e of slice) lines.push(e.op + e.line);
  }
  return lines.join('\n') + '\n';
}

export interface MergeLabels {
  ours?: string;
  base?: string;
  theirs?: string;
}

/**
 * Three-way merge of `ours` (the app's file) and `theirs` (the registry's new version) against
 * `base` (the version the app took). Returns { text, conflicts }: `conflicts` is the number of
 * regions written with markers
 *
 *   <<<<<<< <labels.ours>
 *   ||||||| <labels.base>
 *   =======
 *   >>>>>>> <labels.theirs>
 */
export function merge3(
  base: string | null | undefined,
  ours: string | null | undefined,
  theirs: string | null | undefined,
  labels: MergeLabels = {},
): { text: string; conflicts: number } {
  const o = splitLines(base);
  const a = splitLines(ours);
  const b = splitLines(theirs);
  const L = { ours: 'local', base: 'base', theirs: 'registry', ...labels };
  // Base line -> its line in ours / theirs (when that line is kept there).
  const inA = new Map(lcsPairs(o, a).map(([i, j]) => [i, j]));
  const inB = new Map(lcsPairs(o, b).map(([i, j]) => [i, j]));
  const out: string[] = [];
  let conflicts = 0;
  let oi = 0;
  let ai = 0;
  let bi = 0;
  const flush = (oEnd: number, aEnd: number, bEnd: number): void => {
    const os = o.slice(oi, oEnd);
    const as = a.slice(ai, aEnd);
    const bs = b.slice(bi, bEnd);
    const same = (x: string[], y: string[]): boolean => x.length === y.length && x.every((line, k) => line === y[k]);
    if (same(as, os)) out.push(...bs);
    else if (same(bs, os) || same(as, bs)) out.push(...as);
    else {
      conflicts++;
      out.push(`<<<<<<< ${L.ours}`, ...as, `||||||| ${L.base}`, ...os, '=======', ...bs, `>>>>>>> ${L.theirs}`);
    }
    oi = oEnd;
    ai = aEnd;
    bi = bEnd;
  };
  // Walk the base: a line both sides keep, where neither side has unmatched lines before it,
  // is stable; the stretches between stable lines are merged as above.
  for (let i = 0; i < o.length; i++) {
    const ja = inA.get(i);
    const jb = inB.get(i);
    if (ja === undefined || jb === undefined || ja < ai || jb < bi) continue;
    if (oi < i || ai < ja || bi < jb) flush(i, ja, jb);
    out.push(o[i]!);
    oi = i + 1;
    ai = ja + 1;
    bi = jb + 1;
  }
  if (oi < o.length || ai < a.length || bi < b.length) flush(o.length, a.length, b.length);
  return { text: joinLines(out), conflicts };
}

/** True when `text` has a conflict marker line (`<<<<<<< `, `>>>>>>> `) of an unresolved merge. */
export function hasConflictMarkers(text: string | null | undefined): boolean {
  return /^(<{7}|>{7})(?: |$)/m.test(String(text ?? ''));
}
