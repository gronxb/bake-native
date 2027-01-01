// The page of one row, on the host functions that the native bridge gives. It tells the host what happens by `console.log`.
import { createSignalSession } from '@signal/signal-driver.js';
import { connect } from '@connect';
const KIND = { checkbox: 10, radio: 11 };
const P = (e) => e.preventDefault(), T = () => { throw Error('boom'); }, PT = (e) => { P(e); T(); }, S = (e) => { P(e); throw 'text'; };
const rows = [];
for (const kind of ['checkbox', 'radio']) for (const controlled of [false, true]) for (const [n, child, parent] of [['returns'], ['prevents', P], ['throws', T], ['prevents+throws', PT], ['throws, parent prevents', T, P], ['parent prevents+throws', null, PT]])
  rows.push([`${kind} ${controlled ? 'controlled' : 'own state'}: ${n}`, { kind, controlled, child, parent, via: 'self' }]);
for (const via of ['label', 'label-throws']) for (const [n, child] of [['returns'], ['prevents', P], ['throws', T], ['prevents+throws', PT]]) rows.push([`${via} -> checkbox: ${n}`, { kind: 'checkbox', via, child }]);
for (const [n, child] of [['prevents', P], ['prevents+throws', PT]]) rows.push([`keydown: ${n}`, { kind: 'checkbox', via: 'key', child }]);
// Not in the 34 rows: two listeners that throw, and a value that is no Error.
rows.push(['extra: child and parent throw', { kind: 'checkbox', via: 'self', child: T, parent: T }]);
rows.push(['extra: prevents+throws a string', { kind: 'checkbox', via: 'self', child: S }]);
const J = (then) => (e) => { queueMicrotask(() => { console.log('job'); throw Error('of the job'); }); queueMicrotask(() => console.log('job after it')); then?.(e); };
rows.push(['job: throws, listener returns', { kind: 'checkbox', via: 'key', child: J() }]);
rows.push(['job: throws, listener prevents+throws', { kind: 'checkbox', via: 'key', child: J(PT) }]);
rows.push(['value: prevents+throws undefined', { kind: 'checkbox', via: 'key', child: (e) => { P(e); throw undefined; } }]);
rows.push(['value: prevents+throws an object without a prototype', { kind: 'checkbox', via: 'key', child: (e) => { P(e); throw Object.create(null); } }]);

globalThis.start = (index, host = globalThis.__bn) => {
  if (!rows[index]) return console.log('end');
  const [name, { kind, controlled, via, child, parent }] = rows[index];
  const bn = Object.create(host), calls = [], heard = [];
  let shown = false, written, counting = false;
  for (const n of Object.getOwnPropertyNames(host)) if (typeof host[n] === 'function') bn[n] = (...a) => {
    if (counting && n !== 'root' && n !== 'key') calls.push(n);
    if (n === 'attr' && a[1] === 'checked') written = a[2] === 'true';
    const r = host[n](...a);
    if (n === 'commit' && counting && written !== undefined) { shown = written; written = undefined; }
    return r;
  };
  const s = createSignalSession(bn), els = new Map();
  const el = (id) => els.get(id) ?? (els.set(id, { id }), els.get(id));
  const act = { 1: parent, 2: child, 3: child };
  const root = { dispatchEvent(l, e) {
    heard.push((l === 1 ? 'parent ' : '') + e.type);
    console.log('listener');
    queueMicrotask(() => console.log('micro'));
    if (e.type === 'click' || e.type === 'keydown') act[l]?.(e);
  } };
  const props = { customTypeId: KIND[kind], id: 'c', name: 'n', value: 'v', ...(controlled ? { checked: false } : {}) };
  const commands = [
    { op: 'create', id: 1, type: 'View', props: {} }, { op: 'create', id: 2, type: 'Custom', props },
    { op: 'create', id: 4, type: 'View', props: { 'data-bake-label': true, htmlFor: 'c' } },
    { op: 'insert', id: 1, parent: null }, { op: 'insert', id: 2, parent: 1 }, { op: 'insert', id: 4, parent: null },
    { op: 'event', id: 1, type: 'click', listener: { id: 1 } },
    ...['click', 'input', 'change', 'keydown'].map((type) => ({ op: 'event', id: 2, type, listener: { id: 2 } })),
  ];
  if (via === 'label-throws') commands.push({ op: 'event', id: 4, type: 'click', listener: { id: 3 } });
  s.applyBatch({ commands }, root, el);
  globalThis.__bnDispatch = connect(s, root, el);
  globalThis.show = (on) => { shown = on; };
  globalThis.report = () => console.log('row ' + JSON.stringify({ name, checked: !!el(2).checked, shown, events: heard.join(','), calls: calls.join(' ') || '-' }));
  // The first commit can wait in a microtask.
  queueMicrotask(() => { counting = true; written = undefined; });
  console.log('via ' + via);
};
