// How many keydown listeners of the core run for one key, which stay, the ranges, and other cases that are no screen.
import { bundle, pages, one, line, B, P, L, H, S, G } from './lib.mjs';
const code = { parent: await bundle(process.env.PARENT_DIR), head: await bundle(process.env.HEAD_DIR) };
const engine = process.argv[2];
const p = await pages(engine, { dialog: '', ...code });
const deepBox = (d, ...k) => (d ? [P(...deepBox(d - 1, ...k))] : k);
const ten = (cut, n = 10) => L(cut, ...Array.from({ length: n }, (_, i) => B('r' + i)));
/** Without a Modal: the list is in the page. */
const openPage = (page, tree) => page.evaluate((t) => { R.open('modal', { tree: [], from: 'x', handlers: [] }); R.close(); const d = document.createElement('div'); d.innerHTML = R.html(t, 'modal'); document.body.firstChild.append(d); for (const l of d.querySelectorAll('[data-bake-virtual]')) R.keep(l); }, tree);
const cases = {
  'Modal, 3 fields': ['modal', [B('a', 0, 'input'), B('b', 0, 'input'), B('c', 0, 'input')], 'a', 'Tab'],
  'List, row to row': ['page', [ten(6)], 'r1', 'Tab'],
  'List, row to row, 30 deep': ['page', deepBox(30, ten(6)), 'r1', 'Tab'],
  'Modal and List, row to row': ['modal', [ten(6)], 'r1', 'Tab'],
  'List, across the turn': ['page', [ten(6)], 'r5', 'Tab'],
  'List, across the turn, 30 deep': ['page', deepBox(30, ten(6)), 'r5', 'Tab'],
  'Modal and List, across the turn': ['modal', [ten(6)], 'r5', 'Tab'],
  'List, last row': ['page', [ten(6), B('b')], 'r9', 'Tab'],
  'a control two before the List': ['page', [B('z'), B('a'), ten(6), B('b'), B('c')], 'z', 'Tab'],
  'the control before the List': ['page', [B('z'), B('a'), ten(6), B('b'), B('c')], 'a', 'Tab'],
  'a control after the List, Tab': ['page', [B('a'), ten(6), B('b'), B('c')], 'b', 'Tab'],
  'two after the List, Shift+Tab': ['page', [B('a'), ten(6), B('b'), B('c')], 'c', 'Shift+Tab'],
  'Modal: field to field, List below': ['modal', [B('z'), B('a'), ten(6), B('b')], 'z', 'Tab'],
  'Modal: field to field, List below, 30 deep': ['modal', deepBox(30, B('z'), B('a'), ten(6), B('b')), 'z', 'Tab'],
  'Modal: after the List, Shift+Tab': ['modal', [B('a'), ten(6), B('b'), B('c')], 'c', 'Shift+Tab'],
  'no Modal, no List': ['page', [B('a'), B('b')], 'a', 'Tab'],
};
for (const [name, [kind, tree, from, key]] of Object.entries(cases)) {
  const row = [];
  for (const v of ['parent', 'head']) {
    const page = p[v];
    if (kind === 'modal') await page.evaluate((s) => R.open('modal', s), S(tree, from, key));
    else { await openPage(page, tree); await page.evaluate((f) => R.$(f).focus(), from); }
    const idle = (await page.evaluate(() => R.live())).length;
    const r = {};
    for (const [n, k] of [['x', 'x'], ['key', key]]) {
      await page.evaluate(() => R.zero()); await page.keyboard.press(k);
      r[n] = await page.evaluate(() => R.calls());
    }
    const left = (await page.evaluate(() => R.live())).length - idle;
    row.push(`${v}: idle ${idle}, key x ${r.x}, Tab ${r.key}, stays ${left}, at ${await page.evaluate(() => R.at())}`);
  }
  console.log(`COST ${name} | ${row.join(' | ')}`);
}
// What stays behind. After the key, without another one; then after the Modal has closed.
const stays = {
  nothing: [], stop: [H('document', ['stop'])], 'stop at the control': [H('el', ['stop'])], 'stop, capture': [H('document', ['stop'], true)], 'stop, window capture early': [H('window', ['stop'], true, true)],
  stopNow: [H('document', ['stopNow'])], 'stopNow at the control': [H('el', ['stopNow'])], prevent: [H('document', ['prevent'])], 'prevent, stop': [H('el', ['prevent', 'stop'])], throws: [H('document', ['throw'])], 'throws in capture': [H('window', ['throw'], true)],
  'sends a Tab that does not bubble': [H('document', ['tabElQuiet'])], 'sends a Tab to the document': [H('document', ['tabDoc'])], 'closes the Modal': [H('document', ['close'])], 'closes and stops': [H('document', ['close', 'stop'])], 'removes the control': [H('document', ['remove'])],
};
for (const [tname, tree, from] of [['fields', [B('a'), B('b'), B('c')], 'a'], ['across the turn', [B('a'), ten(6), B('b')], 'r5'], ['before the List', [B('a'), ten(6), B('b')], 'a']])
  for (const beside of [false, true])
    for (const [name, hs] of Object.entries(stays)) {
      const row = [];
      for (const v of ['parent', 'head']) {
        const page = p[v];
        await page.evaluate(([s, b]) => {
          R.open('modal', s);
          if (b) { const d = document.createElement('div'); d.innerHTML = R.html([{ t: 'list', cut: 0, rows: [[{ t: 'c', id: 'q0', k: 'button', rank: 0 }], [{ t: 'c', id: 'q1', k: 'button', rank: 0 }]] }], 'modal'); document.body.append(d); R.other = core.keepTabOrder(d.firstChild); }
          R.arm(); R.before = R.live();
        }, [S(tree, from, 'Tab', hs), beside]);
        await page.keyboard.press('Tab');
        const diff = () => page.evaluate(() => { const x = R.live(); for (const b of R.before) { const i = x.indexOf(b); if (i >= 0) x.splice(i, 1); } return x; });
        const after = await diff();
        await page.evaluate(() => { R.$('a')?.focus(); R.close(); });
        const closed = await page.evaluate(() => R.live());
        await page.evaluate(() => R.other?.()); await page.evaluate(() => { R.other = null; });
        const all = await page.evaluate(() => R.live());
        row.push(`${v}: after Tab ${after.length}${after.length ? ` (${[...new Set(after)]})` : ''}, Modal closed ${closed.length}${closed.length ? ` (${[...new Set(closed)].slice(0, 6)})` : ''}, List closed too ${all.length}`);
      }
      console.log(`STAYS ${tname}${beside ? ', a List stays in the page' : ''} | ${name} | ${row.join(' | ')}`);
    }
// Ranges and a root that is taken away.
for (const v of ['parent', 'head']) {
  const page = p[v];
  const out = await page.evaluate(async () => {
    const r = {};
    const n0 = R.ranges.length;
    R.open('modal', { tree: [{ t: 'c', id: 'a', k: 'button', rank: 0 }, { t: 'c', id: 'b', k: 'button', rank: 0 }], from: 'a', handlers: [] });
    for (let i = 0; i < 20; i++) (i % 2 ? R.$('a') : R.$('b')).focus();
    r.rangesWhileOpen = R.ranges.length - n0;
    R.close(); document.activeElement.blur();
    return r;
  });
  const gc = async () => { await page.requestGC(); await page.waitForTimeout(50); await page.requestGC(); return page.evaluate(() => R.ranges.filter((x) => x.deref()).length); };
  out.rangesAfterClose = await gc();
  await page.evaluate(() => {
    R.open('modal', { tree: [{ t: 'c', id: 'a', k: 'button', rank: 0 }], from: 'a', handlers: [] });
    window.gone = new WeakRef(document.body.firstChild);
    R.$('a').blur();
    document.body.firstChild.remove();
  });
  await gc();
  out.rootTakenAway = await page.evaluate(() => ({ live: R.live(), styles: document.head.querySelectorAll('style').length }));
  console.log(`RANGE ${v} ${JSON.stringify(out)}`);
  await page.evaluate(() => R.close());
}
// An element that a handler takes away while it gets the focus.
for (const v of ['parent', 'head']) {
  const page = p[v];
  p.errors[v].length = 0;
  const at = [];
  for (const where of ['document', 'window', 'root']) for (const how of ['remove', 'replace']) {
    await page.evaluate(([where, how]) => {
      R.open('modal', { tree: ['a', 'b', 'c'].map((id) => ({ t: 'c', id, k: 'button', rank: 0 })), from: 'a', handlers: [] });
      const t = where === 'document' ? document : where === 'window' ? window : document.body.firstChild;
      const f = (e) => { if (e.target.id !== 'b') return; t.removeEventListener('focusin', f, true); const n = document.createElement('input'); n.id = 'edit'; if (how === 'replace') { e.target.replaceWith(n); n.focus(); } else e.target.remove(); };
      t.addEventListener('focusin', f, true);
    }, [where, how]);
    await page.keyboard.press('Tab');
    const one1 = await page.evaluate(() => R.at());
    await page.keyboard.press('Tab');
    at.push(`${where} ${how}: ${one1} ${await page.evaluate(() => R.at())}`);
  }
  console.log(`FOCUSIN ${v} errors ${p.errors[v].length} ${[...new Set(p.errors[v])]} | ${at.join(' | ')}`);
}
// A root in a Modal of another root, each with an open Modal; and roots side by side.
for (const n of [1, 2, 3]) for (const key of ['Tab', 'Shift+Tab']) for (const first of ['outer', 'inner']) {
  const row = [];
  for (const v of ['parent', 'head']) {
    const page = p[v];
    await page.evaluate(([n, first]) => {
      R.close(); document.body.innerHTML = '<div data-bake-root id="r1"></div>';
      const c = (ids) => [...ids].map((id) => ({ t: 'c', id, k: 'button', rank: 0 }));
      const m1 = R.layer('modal', 'M', c('abc')); document.body.firstChild.append(m1);
      const r2 = document.createElement('div'); r2.setAttribute('data-bake-root', ''); m1.append(r2);
      const m2 = R.layer('modal', 'M2', c('xyz'.slice(0, n))); r2.append(m2);
      for (const m of first === 'outer' ? [m1, m2] : [m2, m1]) R.show('modal', m);
      R.$('x').focus();
    }, [n, first]);
    const at = [await page.evaluate(() => R.at())];
    for (let i = 0; i < 5; i++) { await page.keyboard.press(key); at.push(await page.evaluate(() => R.at())); }
    row.push(`${v} ${at.join('')}`);
  }
  console.log(`NESTED ROOT ${n} controls, ${first} opens first, ${key} | ${row.join(' | ')}`);
}
// Keys with a modifier.
for (const mod of ['Control', 'Meta', 'Alt']) {
  const row = [];
  for (const v of ['dialog', 'parent', 'head']) {
    const page = p[v];
    await page.evaluate((k) => R.open(k, { tree: ['a', 'b', 'c'].map((id) => ({ t: 'c', id, k: 'button', rank: 0 })), from: 'a', handlers: [] }), v === 'dialog' ? 'dialog' : 'modal');
    await page.evaluate(() => { window.pd = null; window.addEventListener('keydown', (e) => e.key === 'Tab' && (window.pd = e.defaultPrevented), { once: false }); });
    await page.keyboard.press(`${mod}+Tab`);
    row.push(`${v} ${await page.evaluate(() => R.at() + ' prevented ' + window.pd)}`);
  }
  console.log(`MODIFIER ${mod} | ${row.join(' | ')}`);
}
// Time of one Tab that is sent by a script, parent and head in turns.
if (engine === 'chromium') {
  const big = (cut) => L(cut, ...Array.from({ length: 1000 }, (_, i) => B('r' + i)));
  const timed = {
    'Modal, 3 fields': ['modal', [B('a', 0, 'input'), B('b', 0, 'input'), B('c', 0, 'input')], 'a'],
    'List, row to row': ['page', [ten(6)], 'r1'], 'List, row to row, 1000 rows': ['page', [big(600)], 'r1'],
    'List, across the turn': ['page', [ten(6)], 'r5'], 'List, across the turn, 30 deep': ['page', deepBox(30, ten(6)), 'r5'], 'List, across the turn, 1000 rows': ['page', [big(600)], 'r599'],
    'Modal and List, row to row': ['modal', [ten(6)], 'r1'], 'Modal and List, across the turn': ['modal', [ten(6)], 'r5'],
    'control before the List': ['page', [B('z'), B('a'), ten(6), B('b')], 'z'], 'Modal, 3 fields, key x': ['modal', [B('a', 0, 'input'), B('b', 0, 'input'), B('c', 0, 'input')], 'a', 'x'],
  };
  for (const [name, [kind, tree, from, key = 'Tab']] of Object.entries(timed)) {
    const t = { parent: [], head: [] };
    for (let round = 0; round < 6; round++) for (const v of ['parent', 'head']) {
      const page = p[v];
      if (kind === 'modal') await page.evaluate((s) => R.open('modal', s), S(tree, from, 'Tab'));
      else await openPage(page, tree);
      t[v].push(...(await page.evaluate(([from, key]) => {
        const el = R.$(from), out = [];
        for (let i = 0; i < 40; i++) {
          el.focus();
          const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          const a = performance.now(); el.dispatchEvent(e); out.push(performance.now() - a);
        }
        return out.slice(5);
      }, [from, key])));
    }
    const med = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1] * 1000;
    console.log(`TIME ${name} | parent ${med(t.parent).toFixed(1)} us | head ${med(t.head).toFixed(1)} us | n ${t.head.length}`);
  }
}
await p.browser.close();
