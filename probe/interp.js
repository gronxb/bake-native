// The same in Chromium and on the bridge. The page gives tell(text) and nest().
globalThis.rvRun = (ops) => { for (const o of ops) {
  if (typeof o === 'number') tell('t' + o);
  else if (o.q) queueMicrotask(() => rvRun(o.q));
  else if (o.p) Promise.resolve().then(() => rvRun(o.p));
  else if (o.n) { rvNext = o.n; nest(); }
  else throw new Error('e' + o.t); } };
globalThis.rvNext = null;
globalThis.rvGo = () => { const b = rvNext; rvNext = null; if (b) rvRun(b); };
