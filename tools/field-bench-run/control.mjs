// What makes a control good, for the judged run (pairs2.mjs) and for the calculation before it (chance.mjs): one definition.
export const FIRST = 30, STEP = 15, LAST = 120, HALF = 1.5;
export const LOOKS = Array.from({ length: (LAST - FIRST) / STEP + 1 }, (_, k) => FIRST + k * STEP);
export const middle = (l) => { const s = l.toSorted((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
/** The middle of the per-round values and its 95 % range (bootstrap, 4,000 draws, as in the first run). */
export const range = (d) => { const b = Array.from({ length: 4000 }, () => middle(d.map(() => d[random(d.length)]))).sort((x, y) => x - y); return { m: middle(d), lo: b[100], hi: b[3899] }; };
export const good = (c) => (c.hi - c.lo) / 2 <= HALF && c.lo >= -3 && c.hi <= 3;
/** A row that is judged by its own time alone needs no control. */
export const alone = (row, base) => /(0000|2000)$/.test(row) && row.includes(', named, ') && base <= 1000;
