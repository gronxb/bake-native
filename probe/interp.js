// The same in Chromium and on the bridge. The page gives tell(text) and nest().
// No closure over a loop variable: Hermes runs source text with one binding for all rounds (the product's hermesc has -Xes6-block-scoping).
globalThis.rvRun = (ops) => ops.forEach((o) => {
  if (typeof o === 'number') tell('t' + o);
  else if (o.q) queueMicrotask(() => rvRun(o.q));
  else if (o.p) Promise.resolve().then(() => rvRun(o.p));
  else if (o.n) { rvNext = o.n; nest(); }
  else throw new Error('e' + o.t); });
globalThis.rvNext = null;
globalThis.rvGo = () => { const b = rvNext; rvNext = null; if (b) rvRun(b); };
