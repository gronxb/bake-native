// The real signal session of the commit, with a listener that the host chooses. Runs on the real `__bn` and on the recording one.
import { createSignalSession } from '@signal/signal-driver.js';
const g = globalThis;
const bn = g.__bn;
const rv = (g.rv = { calls: [], deep: 0, inside: 0, mid: 0, listening: 0, mode: 'refuse', inner: 'refuse', thrown: false, innerThrown: false, job: '', notes: [] });
for (const name of ['attr', 'text', 'customPayload', 'handlers', 'remove', 'insert', 'style', 'class']) {
  const call = bn[name];
  if (typeof call === 'function') bn[name] = (...args) => (rv.calls.push(name), call.apply(bn, args));
}
const commit = bn.commit;
bn.commit = (...args) => {
  rv.calls.push('commit');
  if (rv.deep) rv.inside++;
  if (rv.listening) rv.mid++;
  rv.deep++;
  try {
    if (rv.failCommit) throw new Error('commit failed');
    return commit.apply(bn, args);
  } finally {
    rv.deep--;
  }
};
const session = createSignalSession(bn);
const elements = new Map();
const element = (id) => elements.get(id) ?? elements.set(id, { id }).get(id);
function act(mode, which, event) {
  const batch = (commands) => session.applyBatch({ commands }, root, element);
  if (mode === 'accept') batch([{ op: 'update', id: 1, props: { value: event.target.value } }]);
  if (mode === 'write') session.scheduleDirectCommit();
  if (mode === 'remove') batch([{ op: 'remove', id: 1, parent: 2 }]);
  if (mode === 'nest') rv.nest();
  if (mode === 'nest then write') (rv.nest(), session.scheduleDirectCommit());
}
const root = {
  dispatchEvent(lid, event) {
    const inner = lid === 3 && rv.listening > 0;
    rv.listening++;
    try {
      const job = inner ? '' : rv.job;
      if (job) queueMicrotask(() => { rv.notes.push('job1'); if (job === 'throws') throw new Error('from the microtask'); });
      if (job) queueMicrotask(() => rv.notes.push('job2'));
      act(inner ? rv.inner : rv.mode, lid, event);
      if (inner ? rv.innerThrown : rv.thrown) throw new Error(inner ? 'from the inner listener' : 'from the listener');
    } finally {
      rv.listening--;
    }
  },
};
session.setHostContext?.(root, element);
session.applyBatch({ commands: [
  { op: 'create', id: 2, type: 'bake-container', props: {} },
  { op: 'create', id: 1, type: 'bake-textinput', props: { value: 'a' } },
  { op: 'create', id: 3, type: 'bake-custom', props: { customTypeId: 10, checked: false } },
  { op: 'insert', id: 1, parent: 2 }, { op: 'insert', id: 3, parent: 2 }, { op: 'insert', id: 2, parent: null },
  { op: 'event', id: 1, type: 'input', listener: { id: 1 } },
  { op: 'event', id: 3, type: 'change', listener: { id: 3 } },
  { op: 'event', id: 2, type: 'keydown', listener: { id: 2 } },
] }, root, element);
g.__bnDispatch = (key, type, payload, extra) => session.dispatchFromNative(root, element, null, key, type, payload, extra);
rv.set = (o) => { Object.assign(rv, { mode: 'refuse', inner: 'refuse', thrown: false, innerThrown: false, job: '', failCommit: false }, o); rv.take(); };
rv.take = () => { const out = { calls: rv.calls.join(' '), commits: rv.calls.filter((c) => c === 'commit').length, inCommit: rv.inside, inListener: rv.mid, jobs: rv.notes.join(' ') }; Object.assign(rv, { calls: [], inside: 0, mid: 0, notes: [] }); return out; };
