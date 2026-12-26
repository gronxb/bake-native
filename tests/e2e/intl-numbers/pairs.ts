// Every pair of two option values occurs at least once (a covering list made greedily, always the same one).
const usd = { style: 'currency', currency: 'USD' },
  km = { style: 'unit', unit: 'kilometer' };
const DIMS: Record<string, object>[] = [
  {
    decimal: {},
    percent: { style: 'percent' },
    symbol: usd,
    narrow: { ...usd, currencyDisplay: 'narrowSymbol' },
    code: { ...usd, currencyDisplay: 'code' },
    name: { ...usd, currencyDisplay: 'name' },
    won: { style: 'currency', currency: 'KRW' },
    unitShort: km,
    unitNarrow: { ...km, unitDisplay: 'narrow' },
    unitLong: { ...km, unitDisplay: 'long' },
    speed: { style: 'unit', unit: 'kilometer-per-hour' },
    rare: { style: 'unit', unit: 'gram-per-petabyte' },
    unitPercent: { style: 'unit', unit: 'percent' },
  },
  {
    standard: {},
    scientific: { notation: 'scientific' },
    engineering: { notation: 'engineering' },
    short: { notation: 'compact' },
    long: { notation: 'compact', compactDisplay: 'long' },
  },
  {
    auto: {},
    never: { signDisplay: 'never' },
    always: { signDisplay: 'always' },
    exceptZero: { signDisplay: 'exceptZero' },
  },
  { standardSign: {}, accounting: { currencySign: 'accounting' } },
  {
    digits: {},
    integer: { maximumFractionDigits: 0 },
    max1: { minimumFractionDigits: 0, maximumFractionDigits: 1 },
    min3: { minimumFractionDigits: 3 },
    sig3: { maximumSignificantDigits: 3 },
    minSig6: { minimumSignificantDigits: 6 },
  },
  { group: {}, noGroup: { useGrouping: false } },
  { int1: {}, int5: { minimumIntegerDigits: 5 } },
];
const names = DIMS.map((d) => Object.keys(d));
/** The options of each row, by the names of their values. */
export function covering(): string[][] {
  const open = new Set<string>(),
    key = (i: number, a: string, j: number, b: string) => `${i}${a}|${j}${b}`;
  names.forEach((x, i) =>
    names.forEach((y, j) => {
      if (i < j) for (const a of x) for (const b of y) open.add(key(i, a, j, b));
    }),
  );
  const rows: string[][] = [];
  while (open.size) {
    const row: string[] = [];
    // start with an open pair, then give each other dimension the value that closes most pairs
    const [l, r] = open.values().next().value!.split('|');
    row[+l[0]] = l.slice(1);
    row[+r[0]] = r.slice(1);
    names.forEach((x, i) => {
      if (row[i]) return;
      const score = (v: string) =>
        row.reduce((n, w, j) => n + (w && open.has(i < j ? key(i, v, j, w) : key(j, w, i, v)) ? 1 : 0), 0);
      row[i] = x.reduce((best, v) => (score(v) > score(best) ? v : best), x[0]);
    });
    row.forEach((a, i) =>
      row.forEach((b, j) => {
        if (i < j) open.delete(key(i, a, j, b));
      }),
    );
    rows.push(row);
  }
  return rows;
}

/** The options that the names of a row stand for. */
export const pairOptions = (row: string[]): Intl.NumberFormatOptions =>
  Object.assign({}, ...row.map((v, i) => DIMS[i][v]));
