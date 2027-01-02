// Random screens, a handler that acts during the key press, and a <dialog> as the judge.
//   node random.mjs <checkout> [<second checkout>] [--seed 1] [--seconds 50]
// With two checkouts it also counts "right in the first, wrong in the second".
import { parseArgs } from 'node:util';
import { coreOf, pages, tools, walk } from './lib.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { seed: { type: 'string', default: '1' }, seconds: { type: 'string', default: '50' } } });
let a = Number(values.seed);
const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (n) => Math.floor(r() * n), pick = (x) => x[int(x.length)];
const CLASSES = ['nothing', 'prevent', 'remove', 'blur', 'disable', 'hide', 'focus inside', 'focus outside', 'stop', 'stop, scrolled List', 'nothing, scrolled List', 'remove, scrolled List'];

function next(i) {
  let n = 0;
  const names = (from, to) => Array.from({ length: from + int(to - from + 1) }, () => 'c' + n++);
  const kind = CLASSES[i % CLASSES.length];
  const scrolled = kind.endsWith('List');
  const modal = names(scrolled ? 0 : 2, scrolled ? 2 : 5);
  if (scrolled) { const rows = names(3, 6); modal.splice(int(modal.length + 1), 0, { rows, cut: 1 + int(rows.length - 1) }); }
  const inside = modal.flatMap((x) => x.rows ?? x);
  const screen = { modal, page: names(1, 2), before: r() < 0.5 ? names(1, 2) : [], after: r() < 0.5 ? names(1, 2) : [], buttons: r() < 0.5 };
  const from = pick(inside), key = r() < 0.6 ? 'Tab' : 'Shift+Tab', what = kind.split(',')[0];
  const at = pick([from, 'modal', 'document', 'window']);
  const outside = [...screen.page, ...screen.before, ...screen.after];
  const handler = { at, capture: r() < 0.3, do: what.split(' ')[0], ...(what.startsWith('focus') && { to: pick(what === 'focus inside' ? inside : outside) }) };
  // A handler on the window after the Modal's own listener has nothing left to stop.
  return { kind, place: at === from ? 'element' : at, inside, key, test: { screen, from, keys: [key], handlers: what === 'nothing' ? [] : [handler] } };
}

const all = await Promise.all(positionals.map(tools));
const browser = await all[0].playwright.chromium.launch();
const sets = await Promise.all(all.map(async (t) => pages(browser, await coreOf(t))));
const count = new Map(), smallest = new Map();
const end = Date.now() + Number(values.seconds) * 1000;
let i = 0;
for (; Date.now() < end; i++) {
  const { kind, place, inside, key, test } = next(i);
  const [judge] = await walk(sets[0].dialog, true, test);
  const got = await Promise.all(sets.map((s) => walk(s.modal, false, test).then((x) => x[0])));
  // At its end a <dialog> lets the focus leave the page, or takes it itself. A Modal goes round, unless the handler
  // stopped the event.
  const gone = test.handlers.find((h) => h.do === 'remove' || h.do === 'disable' || h.do === 'hide') ? inside.filter((x) => x !== test.from) : inside;
  const stopped = test.handlers.some((h) => h.do === 'stop' && !(h.at === 'window' && !h.capture));
  const atEnd = judge === 'body' || judge === 'dialog';
  const want = !atEnd || stopped ? judge : ((key === 'Tab' ? gone[0] : gone.at(-1)) ?? judge);
  const right = got.map((x) => x === want);
  for (const k of [kind, `${kind} | ${place}`, 'total']) {
    const c = count.get(k) ?? { n: 0, wrong: sets.map(() => 0), worse: 0, better: 0 };
    c.n++;
    right.forEach((ok, j) => (c.wrong[j] += !ok));
    if (right.length > 1) { c.worse += right[0] && !right[1]; c.better += !right[0] && right[1]; }
    count.set(k, c);
  }
  if (right.length > 1 ? right[0] && !right[1] : !right[0]) {
    const old = smallest.get(kind), now = { ...test, dialog: judge, want, got };
    if (!old || JSON.stringify(now).length < JSON.stringify(old).length) smallest.set(kind, now);
  }
}
await browser.close();
console.log(JSON.stringify({ seed: values.seed, screens: i, count: Object.fromEntries(count), smallest: Object.fromEntries(smallest) }, null, 1));
