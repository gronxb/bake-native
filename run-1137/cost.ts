// The two cost rows of #1137, timed from JavaScript. One process gives one line. `what` comes from the root props.
const now = () => performance.now();
const ns = (from: number, to: number) => Math.round((to - from) * 1e6);
const number = (locale: string, x: number) => new Intl.NumberFormat(locale).format(x);
const middle = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1];
/** A new formatter and its first number, when this process has made one like it before: the median of 200, in turns. */
const later = (locales: string[]) => {
  const times = locales.map((): number[] => []);
  for (let i = 0; i < 300; i++)
    locales.forEach((locale, k) => { const t = now(); number(locale, 12345.5 + i); const d = ns(t, now()); if (i >= 100) times[k].push(d); });
  return times.map(middle);
};
const other: Record<string, string> = { tw: 'zh-TW', hant: 'zh-Hant-TW' };
export const cost = (what: string): string => {
  now();
  if (what === 'ko') {
    const start = now(); // Nothing used Intl before: the list of locales is part of this number.
    const f = new Intl.NumberFormat('ko-KR'); let length = f.format(12345.5).length;
    const first = now();
    for (let i = 1; i < 100; i++) length += f.format(12345.5 + i * 98765).length;
    const end = now();
    return `ko first ${ns(start, first)} list ${ns(start, end)} later ${later(['ko-KR'])[0]} length ${length}`;
  }
  // "tw-1": zh-TW before ko-KR; "tw-2": after it. The list of locales is there already.
  const [name, turn] = what.split('-'); const locales = ['ko-KR', other[name]]; number('en-US', 1);
  const time = [0, 0]; for (const k of turn === '1' ? [1, 0] : [0, 1]) { const t = now(); number(locales[k], 12345.5); time[k] = ns(t, now()); }
  const rest = later(locales);
  return `${what} ko ${time[0]} zh ${time[1]} later ko ${rest[0]} zh ${rest[1]}`;
};
/** For counts.sh, no time: 100 numbers and 100 formatters, then ten seconds in which the script starts to count, then `n` formatters with one number each. */
export const count = (n: number, log: (line: string) => void) => {
  const f = new Intl.NumberFormat('ko-KR'); for (let i = 0; i < 100; i++) f.format(12345.5 + i * 98765);
  for (let i = 0; i < 100; i++) number('ko-KR', 12345.5 + i);
  log('count ready');
  setTimeout(() => { log('count start'); for (let i = 0; i < n; i++) number('ko-KR', 12345.5 + i % 300); log(`count done ${n}`); }, 10000);
};
