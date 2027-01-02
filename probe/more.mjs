// 1. Do the listeners that stay have an effect that one can see? Head beside a head that ends each wait after its task.
// 2. Which Tabs put a listener on each node of the path. 3. Time, parent and head in turns.
import { bundle, pages, rnd, B, P, L } from './lib.mjs';
const part = process.argv[2], seed = Number(process.argv[3] ?? 1);
const parent = await bundle(process.env.PARENT_DIR), head = await bundle(process.env.HEAD_DIR);
const swap = (code, a, b) => { const x = code.replace(a, b); if (x === code) throw new Error('not found ' + a); return x; };
const clean = swap(head, 'waits.set(tab, end);', 'waits.set(tab, end); win.setTimeout(end);');
const ten = (cut, p = 'r', n = 10) => L(cut, ...Array.from({ length: n }, (_, i) => B(p + i)));
const deepBox = (d, ...k) => (d ? [P(...deepBox(d - 1, ...k))] : k);
const openPage = (page, tree) => page.evaluate((t) => { R.open('modal', { tree: [], from: 'x', handlers: [] }); R.close(); const d = document.createElement('div'); d.innerHTML = R.html(t, 'modal'); document.body.firstChild.append(d); for (const l of d.querySelectorAll('[data-bake-virtual]')) R.keep(l); }, tree);
if (part === 'left') {
  // 'planted' keeps the wait of an ended Tab and hears any later Tab with it.
  const planted = swap(head, /e !== tab \|\| \(?!stopped && !isEnd\)?/, '!stopped && !isEnd');
  const planted2 = swap(planted, /if \(waits\.size\)\s+disarm/, 'if (false) disarm');
  for (const [name, other, n] of [['real', clean, 1500], ['planted', planted2, 150]]) {
    const p = await pages('chromium', { clean, other: name === 'real' ? head : planted2 });
    void other;
    const r = rnd(seed), pick = (xs) => xs[Math.floor(r() * xs.length)];
    let differ = 0, most = 0, stayed = 0, ops = 0; const shown = [];
    for (let i = 0; i < n; i++) {
      const steps = Array.from({ length: 4 + Math.floor(r() * 7) }, () => pick([['Tab'], ['Tab'], ['Shift+Tab'], ['x'], ['stop', pick(['stop', 'stopNow', 'prevent', '']), pick(['document', 'window', 'el']), r() < 0.4], ['stop', pick(['stop', 'stopNow']), 'el', false],
        ['resend', pick(['active', 'document', 'same', 'window'])], ['resend', 'same'], ['swap'], ['again'], ['detach'], ['attach'], ['stopSent', r() < 0.5], ['focus', pick(['a', 'b', 'r1', 'r5', 'r6', 'r9'])]]));
      const res = [];
      for (const v of ['clean', 'other']) {
        const page = p[v]; const at = [];
        await page.evaluate(([t, q]) => {
          R.open('modal', { tree: t, from: 'r5', handlers: [] });
          const d = document.createElement('div'); d.innerHTML = R.html(q, 'modal'); document.body.firstChild.prepend(d); R.keep(d.firstChild);
          globalThis.Q = { mode: '', at: 'document', cap: false, saved: null, sent: false, tree: t };
          const act = (where, cap) => (e) => { if (e.key !== 'Tab') return; if (e.isTrusted) Q.saved = e; else if (!Q.sent) return; if (Q.at !== where || Q.cap !== cap) return; if (Q.mode === 'stop') e.stopPropagation(); if (Q.mode === 'stopNow') e.stopImmediatePropagation(); if (Q.mode === 'prevent') e.preventDefault(); };
          for (const cap of [true, false]) { R.on(document, 'keydown', act('document', cap), cap); R.on(window, 'keydown', act('window', cap), cap); }
          R.on(document.body.firstChild, 'keydown', (e) => { if (e.isTrusted) Q.saved = e; if (Q.at === 'el' && e.key === 'Tab' && (e.isTrusted || Q.sent)) Q.mode === 'stop' ? e.stopPropagation() : Q.mode === 'stopNow' ? e.stopImmediatePropagation() : 0; }, false);
        }, [[B('a'), ten(6), B('b')], [ten(4, 'q', 6)]]);
        const before = await page.evaluate(() => R.live().length);
        for (const [op, ...x] of steps) {
          if (['Tab', 'Shift+Tab', 'x'].includes(op)) await page.keyboard.press(op);
          else await page.evaluate(([op, x]) => {
            if (op === 'stop') [Q.mode, Q.at, Q.cap] = x;
            if (op === 'stopSent') Q.sent = x[0];
            if (op === 'focus') R.$(x[0])?.focus();
            if (op === 'resend' && Q.saved) { const t = x[0] === 'active' ? document.activeElement : x[0] === 'document' ? document : x[0] === 'window' ? window : Q.target ?? document.activeElement; try { t.dispatchEvent(Q.saved); } catch {} }
            if (op === 'swap' || op === 'again') { R.close(); const m = R.layer('modal', 'M', op === 'swap' ? [{ t: 'c', id: 'a', k: 'button', rank: 0 }, { t: 'c', id: 'b', k: 'button', rank: 0 }] : Q.tree); document.getElementById('M')?.remove(); document.body.firstChild.append(m); for (const l of document.querySelectorAll('[data-bake-virtual]')) R.keep(l); R.show('modal', m); }
            if (op === 'detach') { const e = R.$('r5')?.parentElement; if (e) { Q.target = R.$('r5'); Q.part = [e, e.parentElement, e.nextSibling]; e.remove(); } }
            if (op === 'attach' && Q.part) { const [e, up, next] = Q.part; up.insertBefore(e, next?.parentElement === up ? next : null); Q.part = null; }
          }, [op, x]);
          at.push(await page.evaluate(() => new Promise((d) => setTimeout(() => d(R.at())))));
          if (v === 'other') { const n = (await page.evaluate(() => R.live().length)) - before; most = Math.max(most, n); if (n > 0) stayed++; ops++; }
        }
        res.push(at.join(' '));
      }
      if (res[0] !== res[1]) { differ++; if (shown.length < 12) shown.push(`${JSON.stringify(steps)} clean ${res[0]} | head ${res[1]}`); }
    }
    console.log(`LEFT ${name} seed ${seed} sequences ${n} differ ${differ} ops ${ops} ops with a listener left ${stayed} most ${most} errors ${p.errors.other.length}`);
    for (const s of shown) console.log('LEFTSHAPE ' + s);
    if (name === 'planted' && !differ) process.exitCode = 1;
    await p.browser.close();
  }
  const p = await pages('chromium', { parent, head });
  for (const v of ['parent', 'head']) for (const how of ['stop', 'stopNow']) {
    const page = p[v];
    await page.evaluate(([t, q, how]) => {
      R.open('modal', { tree: t, from: 'r5', handlers: [] });
      const d = document.createElement('div'); d.innerHTML = R.html(q, 'modal'); document.body.append(d); globalThis.rel = core.keepTabOrder(d.firstChild);
      R.on(document, 'keydown', (e) => (how === 'stop' ? e.stopPropagation() : e.stopImmediatePropagation()), false);
      globalThis.n0 = R.live().length; globalThis.was = new WeakRef(document.getElementById('M')); globalThis.row = new WeakRef(R.$('r5'));
    }, [[B('a'), ten(6), B('b')], [ten(0, 'q', 3)], how]);
    const counts = [];
    for (let i = 0; i < 12; i++) { await page.evaluate(() => R.$('r5').focus()); await page.keyboard.press('Tab'); counts.push(await page.evaluate(() => R.live().length - n0)); }
    await page.evaluate(() => { R.close(); document.querySelector('[data-bake-root]').remove(); });
    await page.requestGC(); await page.waitForTimeout(60); await page.requestGC();
    const kept = await page.evaluate(() => [!!was.deref(), !!row.deref(), R.live().length]);
    await page.keyboard.press('x'); await page.requestGC(); await page.waitForTimeout(60); await page.requestGC();
    const later = await page.evaluate(() => [!!was.deref(), !!row.deref(), R.live().length]);
    console.log(`MANY ${v} ${how} 12 Tabs, listeners left after each ${counts} | Modal closed and removed: [layer kept, row kept, listeners] ${kept} | after one more key ${later}`);
    await page.evaluate(() => rel());
  }
  await p.browser.close();
}
if (part === 'path') {
  const p = await pages('chromium', { parent, head });
  const layouts = {
    'page, one List': ['page', [B('y'), B('z'), ten(6), B('b'), B('c')]], 'page, List not scrolled': ['page', [B('y'), B('z'), ten(0), B('b'), B('c')]],
    'page, two Lists': ['page', [B('y'), B('z'), ten(6), B('m'), B('n'), ten(3, 'q'), B('b'), B('c')]], 'page, three Lists': ['page', [B('y'), B('z'), ten(6), ten(3, 'q'), B('m'), B('n'), ten(4, 's'), B('b'), B('c')]],
    'Modal, one List': ['modal', [B('y'), B('z'), ten(6), B('b'), B('c')]], 'Modal, two Lists': ['modal', [B('y'), B('z'), ten(6), B('m'), B('n'), ten(3, 'q'), B('b'), B('c')]],
    'Modal, List not scrolled': ['modal', [B('y'), B('z'), ten(0), B('b'), B('c')]],
  };
  for (const [name, [kind, tree]] of Object.entries(layouts)) {
    const order = tree.flatMap((x) => (x.rows ? x.rows.flat().map((c) => ({ id: c.id, list: x })) : [{ id: x.id }]));
    const run = (o) => o.list && (o.list.rows.findIndex((r) => r[0].id === o.id) < o.list.cut ? 'early rows' : 'late rows');
    const groups = new Map();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < order.length; i++) {
      const to = order[key === 'Tab' ? i + 1 : i - 1];
      if (!to) continue;
      const n = {};
      for (const v of ['parent', 'head']) {
        const page = p[v];
        if (kind === 'modal') await page.evaluate((s) => R.open('modal', s), { tree, from: order[i].id, handlers: [] }); else { await openPage(page, tree); await page.evaluate((f) => R.$(f).focus(), order[i].id); }
        await page.evaluate(() => R.zero()); await page.keyboard.press(key);
        n[v] = await page.evaluate(() => [R.calls(), R.at()]);
      }
      const a = order[i], turn = a.list && a.list === to.list && a.list.cut && run(a) !== run(to);
      const what = turn ? 'ACROSS THE TURN' : a.list && a.list === to.list ? 'row to row' : a.list ? 'out of a List' : to.list ? 'into a List' : 'control to control';
      const more = what === 'control to control' ? ` (${[a.id, to.id].join(' to ')})` : '';
      const k = `${key}, ${what}${more}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(`${n.parent[0]}>${n.head[0]}${n.head[1] === to.id ? '' : ' at ' + n.head[1]}`);
    }
    for (const [k, xs] of groups) console.log(`PATH ${name} | ${k} | parent>head calls ${[...new Set(xs)].join(', ')} | ${xs.length} Tabs`);
  }
  await p.browser.close();
}
if (part === 'time') {
  const slow = swap(parent, 'function runs(list) {', 'function runs(list) { const until = performance.now() + 0.05; while (performance.now() < until);');
  const p = await pages('chromium', { parent, same: parent, head, slow });
  const big = (cut) => L(cut, ...Array.from({ length: 1000 }, (_, i) => B('r' + i)));
  const rows = {
    'Modal, 3 fields': ['modal', [B('a', 0, 'input'), B('b', 0, 'input'), B('c', 0, 'input')], 'a'], 'List, row to row': ['page', [ten(6)], 'r1'], 'List, across the turn': ['page', [ten(6)], 'r5'], 'List, across the turn, 30 deep': ['page', deepBox(30, ten(6)), 'r5'],
    'Modal and List, across the turn': ['modal', [ten(6)], 'r5'],
    'page, control to control before a List': ['page', [B('y'), B('z'), ten(6), B('b')], 'y'], 'the same, 30 deep': ['page', deepBox(30, B('y'), B('z'), ten(6), B('b')), 'y'], 'the same, 1000 rows': ['page', [B('y'), B('z'), big(600), B('b')], 'y'],
    'page, before two Lists': ['page', [B('y'), B('z'), ten(6), ten(4, 'q'), B('b')], 'y'],
    'Modal, field to field before a List': ['modal', [B('y', 0, 'input'), B('z', 0, 'input'), ten(6), B('b')], 'y'], 'the same in a Modal, 30 deep': ['modal', deepBox(30, B('y', 0, 'input'), B('z', 0, 'input'), ten(6), B('b')), 'y'],
    'Modal, 3 fields, key x': ['modal', [B('a', 0, 'input'), B('b', 0, 'input'), B('c', 0, 'input')], 'a', 'x'], 'List, key x': ['page', [ten(6)], 'r1', 'x'],
  };
  for (const [name, [kind, tree, from, key = 'Tab']] of Object.entries(rows)) {
    const t = { parent: [], same: [], head: [], slow: [] };
    const N = /1000/.test(name) ? 8 : 60;
    for (let round = 0; round < 12; round++) for (const v of round % 2 ? ['parent', 'head', 'same', 'slow'] : ['slow', 'same', 'head', 'parent']) {
      const page = p[v];
      if (kind === 'modal') await page.evaluate((s) => R.open('modal', s), { tree, from, handlers: [] }); else await openPage(page, tree);
      t[v].push(await page.evaluate(([from, key, N]) => {
        const el = R.$(from); let sum = 0;
        for (let k = 0; k < N; k++) el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), el.focus();
        const a = performance.now();
        for (let k = 0; k < N; k++) { el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }
        sum = performance.now() - a; return (sum / N) * 1000;
      }, [from, key, N]));
    }
    const m = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1].toFixed(1);
    console.log(`TIME ${name} | parent ${m(t.parent)} | parent again ${m(t.same)} | head ${m(t.head)} | planted +50 us for each look at a List ${m(t.slow)} us for one Tab and the focus() before it`);
  }
  await p.browser.close();
}
