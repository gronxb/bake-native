// New random screens, three in a row: `<dialog>`, parent, head. Each "parent right, head wrong" is made as small as it gets.
import { bundle, pages, one, same, rnd, line } from './lib.mjs';
const [, , engine, seedText, countText, mode = 'real'] = process.argv;
const seed = Number(seedText), count = Number(countText);
const parent = await bundle(process.env.PARENT_DIR);
let head = mode === 'control' ? parent : await bundle(process.env.HEAD_DIR);
if (mode === 'planted') {
  const was = head;
  head = head.replace(/others\.findLast\(\(el\) => !isNext\(el\)\)/, 'others.find((el) => !isNext(el))');
  if (head === was) throw new Error('nothing planted');
}
const WORKERS = 3;
const ENV = process.env.RISK === '1';

function make(r) {
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const chance = (p) => r() < p;
  let n = 0;
  const ids = [];
  const control = () => {
    const id = 'c' + n++;
    const k = pick(['button', 'button', 'button', 'input', 'input', 'area', 'select', 'link', 'div', 'check', 'edit', 'empty', 'number', 'radio', 'frame', 'head']);
    if (k !== 'frame') ids.push(id);
    return { t: 'c', id, k, rank: k === 'head' ? 0 : chance(0.2) ? pick([1, 2, 2, 3]) : chance(0.04) ? -1 : 0 };
  };
  const node = (d) => {
    const x = r();
    if (d && x < 0.13) return { t: 'p', kids: many(d - 1, 1, 2) };
    if (d && x < 0.2) { const id = 'g' + n++; ids.push(id); return { t: 'g', id, rank: 0, kids: many(d - 1, 1, 2) }; }
    if (d && x < 0.24) return { t: 'shadow', id: 's' + n++, kids: many(0, 1, 3) };
    if (x < 0.3) return { t: 'text' };
    return control();
  };
  const many = (d, lo, hi) => Array.from({ length: lo + Math.floor(r() * (hi - lo + 1)) }, () => node(d));
  const list = () => {
    const rows = Array.from({ length: 2 + Math.floor(r() * 4) }, () => (chance(0.1) ? [{ t: 'text' }] : many(0, 1, 2)));
    return { t: 'list', cut: Math.floor(r() * rows.length), rows };
  };
  const tree = many(2, 1, 5);
  if (chance(0.3)) tree.splice(Math.floor(r() * (tree.length + 1)), 0, list());
  if (chance(0.08)) tree.splice(0, tree.length, list());
  if (chance(0.15)) tree.unshift({ t: 'c', id: 'T', k: 'title', rank: 0 });
  const outer = [...ids];
  let inner;
  if (chance(0.15)) { ids.length = 0; inner = many(1, 1, 3); if (chance(0.3)) inner.push(list()); if (!ids.length) { ids.push('i0'); inner.push({ t: 'c', id: 'i0', k: 'button', rank: 0 }); } }
  if (!ids.length) { ids.push('z'); (inner ?? tree).push({ t: 'c', id: 'z', k: 'button', rank: 0 }); }
  const act = () => {
    const x = r();
    if (ENV && x < 0.12) return pick([['stopNow'], ['tabDoc'], ['stopNow']]);
    if (x < 0.3) return [pick(['blur', 'remove', 'removeBox', 'hide', 'disable', 'inert', 'invisible', 'replace'])];
    if (x < 0.45) return ['focus', pick(ids)];
    if (x < 0.53) return ['prevent'];
    if (x < 0.66) return ['stop'];
    if (x < 0.78) return [pick(['before', 'after', 'append', 'prepend']), pick([0, 0, 1, 2])];
    if (x < 0.86) return [pick(['text', 'empty', 'rmTab', 'textBefore', 'boxBefore', 'moveEnd', 'wrap'])];
    if (x < 0.94) return [pick(['rmPrev', 'rmNext', 'disNext'])];
    if (x < 0.96) return ['setTab', pick([-1, 0, 2])];
    return [pick(['enter', 'tabElQuiet', 'tabEl', 'nothing'])];
  };
  const handler = () => ({ at: pick(['el', 'parent', 'modal', 'document', 'window', 'document']), cap: chance(0.35), early: chance(0.3), acts: Array.from({ length: 1 + Math.floor(r() * 3) }, act) });
  const s = { tree, inner, from: pick(ids), key: chance(0.5) ? 'Tab' : 'Shift+Tab', handlers: chance(0.08) ? [] : chance(0.8) ? [handler()] : [handler(), handler()] };
  if (!inner && tree[0]?.k === 'title') s.from = '@click T';
  else if (chance(0.05)) s.from = '@root';
  if (chance(0.1)) { s.typed = pick([['ab'], ['ab', '\n', 'c']]); s.defaultValue = chance(0.5); }
  if (chance(0.1)) s.outside = true;
  return s;
}

const clone = (x) => JSON.parse(JSON.stringify(x));
/** Every screen that is one step smaller. */
function* smaller(s) {
  const at = (path, root) => path.reduce((x, k) => x[k], root);
  const lists = [];
  const walk = (kids, path) => {
    lists.push(path);
    kids.forEach((x, i) => {
      if (x.kids) walk(x.kids, [...path, i, 'kids']);
      if (x.rows) x.rows.forEach((row, j) => walk(row, [...path, i, 'rows', j]));
    });
  };
  walk(s.tree, ['tree']);
  if (s.inner) walk(s.inner, ['inner']);
  if (s.inner) { const c = clone(s); c.tree = c.inner; delete c.inner; yield c; }
  for (let i = 0; i < s.handlers.length; i++) {
    let c = clone(s); c.handlers.splice(i, 1); yield c;
    for (let j = 0; j < s.handlers[i].acts.length; j++) if (s.handlers[i].acts.length > 1) { c = clone(s); c.handlers[i].acts.splice(j, 1); yield c; }
  }
  for (const key of ['typed', 'outside', 'defaultValue']) if (s[key]) { const c = clone(s); delete c[key]; yield c; }
  for (const path of lists) {
    const kids = at(path, s);
    for (let i = 0; i < kids.length; i++) {
      let c = clone(s);
      if (kids[i].id !== s.from && s.from !== '@click ' + kids[i].id) { at(path, c).splice(i, 1); yield c; }
      if (kids[i].kids) { c = clone(s); at(path, c).splice(i, 1, ...kids[i].kids); yield c; }
      if (kids[i].rows) {
        c = clone(s); at(path, c).splice(i, 1, ...kids[i].rows.flat()); yield c;
        for (let j = 0; j < kids[i].rows.length; j++) if (kids[i].rows.length > 2) { c = clone(s); const l = at(path, c)[i]; l.rows.splice(j, 1); l.cut = Math.min(l.cut, l.rows.length - 1); yield c; c = clone(c); const m = at(path, c)[i]; if (m.cut > 1) { m.cut--; yield c; } }
      }
      if (kids[i].t === 'c' && kids[i].k !== 'button' && kids[i].k !== 'title') { c = clone(s); at(path, c)[i].k = 'button'; yield c; }
      if (kids[i].rank > 0) { c = clone(s); at(path, c)[i].rank = 0; yield c; }
    }
  }
  for (let i = 0; i < s.handlers.length; i++) {
    const h = s.handlers[i];
    if (h.cap) { const c = clone(s); c.handlers[i].cap = false; yield c; }
    if (h.early) { const c = clone(s); c.handlers[i].early = false; yield c; }
    if (h.at !== 'document') { const c = clone(s); c.handlers[i].at = 'document'; yield c; }
    for (let j = 0; j < h.acts.length; j++) if (h.acts[j][1] > 0) { const c = clone(s); c.handlers[i].acts[j][1] = 0; yield c; }
  }
}

const total = { screens: 0, skipped: 0, parentRight: 0, headRight: 0, bothWrong: 0, worse: 0, better: 0, secondWorse: 0, unstable: 0, errorsHeadOnly: 0 };
const shapes = new Map(), wrongHead = new Map(), errorShapes = [];
const end = Date.now() + 1000 * 60 * Number(process.env.MINUTES ?? 40);
async function worker(w) {
  const p = await pages(engine, { dialog: '', parent, head });
  const judge = async (s) => {
    const before = { parent: p.errors.parent.length, head: p.errors.head.length };
    const ref = await one(p.dialog, 'dialog', s), old = await one(p.parent, 'modal', s), now = await one(p.head, 'modal', s);
    return { ref, old, now, o: same(ref, old, s), n: same(ref, now, s), eo: p.errors.parent.length - before.parent, en: p.errors.head.length - before.head };
  };
  for (let i = w; i < count && Date.now() < end; i += WORKERS) {
    const s = make(rnd(seed * 1000003 + i));
    const v = await judge(s);
    total.screens++;
    if (v.ref[0] === 'nobox') { total.skipped++; continue; }
    if (v.o) total.parentRight++;
    if (v.n) total.headRight++;
    if (!v.o && !v.n) total.bothWrong++;
    if (!v.o && v.n) total.better++;
    if (v.en > v.eo) { total.errorsHeadOnly++; errorShapes.push(line(s) + ' ' + p.errors.head.at(-1)); }
    if (v.o && v.n && v.ref[0] !== 'body' && v.old[1] !== v.now[1] && v.old[1] === v.ref[1]) { total.secondWorse++; shapes.set('SECOND ' + line(s) + ` want ${v.ref} parent ${v.old} head ${v.now}`, 1); }
    if (!v.o || v.n) continue;
    const again = [];
    for (let k = 0; k < 4; k++) again.push((await judge(s)));
    if (again.some((a) => a.ref[0] !== v.ref[0] || !a.o || a.n)) { total.unstable++; shapes.set('UNSTABLE ' + line(s) + ' ' + [v, ...again].map((a) => `${a.ref[0]}/${a.old[0]}/${a.now[0]}`).join(' '), 1); continue; }
    total.worse++;
    let small = s, steps = 0;
    for (let moved = true; moved && steps < 400; ) {
      moved = false;
      for (const c of smaller(small)) {
        if (++steps > 400) break;
        const x = await judge(c);
        if (x.o && !x.n) { const y = await judge(c); if (y.o && !y.n) { small = c; moved = true; break; } }
      }
    }
    const f = await judge(small);
    const names = new Map();
    const text = line(small).replace(/\b(?:[cgs]\d+|i0|z)\b/g, (x) => (names.has(x) || names.set(x, 'abcdefghij'[names.size]), names.get(x)));
    const nm = (x) => names.get(x) ?? x;
    const key = `${text} want ${f.ref.map(nm)} parent ${f.old.map(nm)} head ${f.now.map(nm)}`;
    const acts = JSON.stringify(s.handlers);
    shapes.set(key, (shapes.get(key) ?? 0) + 1);
    void acts;
  }
  await p.browser.close();
}
await Promise.all(Array.from({ length: WORKERS }, (_, w) => worker(w)));
console.log(`TOTAL ${engine} ${mode} seed ${seed} ${JSON.stringify(total)}`);
for (const [k, c] of [...shapes].sort((a, b) => b[1] - a[1])) console.log(`SHAPE ${c} ${k}`);
for (const e of errorShapes.slice(0, 40)) console.log('ERROR ' + e);
if (!total.screens || !total.parentRight || !total.headRight) process.exit(1);
if (mode === 'control' && (total.worse || total.better || total.unstable > total.screens / 50)) process.exit(1);
if (mode === 'planted' && !total.worse) process.exit(1);
