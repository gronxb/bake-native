// Writes the rows the native tests read, from an output of underline-probe.ts. It copies what was measured and knows no rule.
//   node parity5/underline-rows.ts <commit of the probe> <its output> > ../../native/rust/crates/bake-text/corpus/text-lines.tsv
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [commit, path] = process.argv.slice(2);
if (!commit || !path) throw new Error('usage: node parity5/underline-rows.ts <commit of the probe> <its output>');
const output = readFileSync(path, 'utf8');
const chromium = /Chromium [\d.]+/.exec(output)?.[0];
const rows = new Map<string, { sort: (string | number)[]; seen: string }>();
let kind = '';
let scale = '';
for (const line of output.split('\n')) {
  const title = /^(line-through|underline) at ([\d.]+)x, every/.exec(line);
  if (title) [, kind, scale] = title;
  if (title || !line.includes(' | drawn ') || line.includes('| expected none: ok')) continue;
  const read =
    /^ {2}(.*?) \| .*?line of (\d+)px .*?box top ([\d.]+), ascent (\d+)\.00, baseline [\d.]+ \| drawn (\d+)\.\.(\d+),/.exec(
      line,
    );
  if (!read) throw new Error(`cannot read: ${line}`);
  const [, name, size, boxTop, ascent, first, last] = read;
  const offset = kind === 'line-through' ? '-' : (/offset (-?[\d.]+)px/.exec(name)?.[1] ?? 'auto');
  const fromBaseline = Number(first) - Math.round(Number(boxTop)) - Number(ascent);
  const key = [kind, offset, scale, size, ascent].join('\t');
  const seen = `${fromBaseline}\t${Number(last) - Number(first) + 1}`;
  const before = rows.get(key);
  if (before && before.seen !== seen) throw new Error(`two measurements disagree: ${key}: ${before.seen}, ${seen}`);
  rows.set(key, { sort: [kind, offset, Number(scale), Number(size), Number(ascent)], seen });
}
if (!chromium || !rows.size) throw new Error('no output of the probe');
const order = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = [...rows].sort(
  ([, a], [, b]) => a.sort.map((value, i) => order(value, b.sort[i])).find((sign) => sign !== 0) ?? 0,
);
console.log(`# Where ${chromium} drew underlines and line-throughs. Measured, not computed: do not edit.
# Written by tests/e2e/parity5/underline-rows.ts from the output of underline-probe.ts.
# probe commit ${commit}
# output SHA-256 ${createHash('sha256').update(output).digest('hex')}
# offset and size: CSS px. ascent and thickness: device px. top: device px from the baseline, down is positive.
# A test that asks for a row that is not here has to fail.
line\toffset\tscale\tsize\tascent\ttop\tthickness
${sorted.map(([key, { seen }]) => `${key}\t${seen}`).join('\n')}`);
