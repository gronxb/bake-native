// One process of the #638 bench: a session on the core and the host of the device, in Hermes. It has no renderer,
// so a commit is the smallest one an app can make, and the share of an added cost is the largest.
// It logs one line: BENCH638 { row: { median, low, high, heard } }, in µs for one operation.
import { createSignalSession } from 'DRIVER';

const bn = globalThis.__bn;
const session = createSignalSession(bn);
let heard = 0;
const root = {
  dispatchEvent(id) {
    heard++;
    if (id === SENDER) run(paint[heard & 1]);
  },
  eventScope: (_, fn) => fn(),
};
const element = (id) => ({ id });
const run = (commands) => session.applyBatch({ commands }, root, element);
const size = { width: 100, height: 40 };
const [BOX, LABEL, LETTERS, FIELD, SENDER] = [1, 2, 3, 4, 5];
const paint = [0.5, 1].map((opacity) => [{ op: 'update', id: BOX, props: { style: { ...size, opacity } } }]);
const words = ['short', 'a longer label'].map((value) => [{ op: 'update', id: LETTERS, props: { value } }]);
const send = (key, type, payload, extra) =>
  session.dispatchFromNative(root, element, null, key, type, payload, extra, null);
globalThis.__bnDispatch = (key, type, payload, extra) => send(key, type, payload, extra ?? '');

const show = (id) => ({ op: 'insert', id, parent: null });
const on = (id, type) => ({ op: 'event', id, type, listener: { id } });
run([
  { op: 'create', id: BOX, type: 'View', props: { style: { ...size, opacity: 1 } } },
  show(BOX),
  on(BOX, 'press'),
  on(BOX, 'scroll'),
  { op: 'create', id: LABEL, type: 'Text', props: { style: { alignSelf: 'flex-start' } } },
  { op: 'create', id: LETTERS, type: '#text', props: { value: 'short' } },
  { op: 'insert', id: LETTERS, parent: LABEL },
  show(LABEL),
  { op: 'create', id: FIELD, type: 'TextInput', props: { style: size } },
  show(FIELD),
  on(FIELD, 'input'),
  { op: 'create', id: SENDER, type: 'View', props: { style: size } },
  show(SENDER),
  on(SENDER, 'press'),
]);
const [box, field, sender] = [BOX, FIELD, SENDER].map((id) => bn.key(session.getHandle(id)));

// Operations in one sample, and the operation.
const rows = {
  commit: [100, (i) => run(paint[i & 1])],
  text: [100, (i) => run(words[i & 1])],
  'press-commit': [100, () => send(sender, 'press', 0, '')],
  press: [200, () => send(box, 'press', 0, '')],
  scroll: [200, () => send(box, 'scroll', 5, '')],
  input: [200, () => send(field, 'input', 0, 'typed')],
};
const WARM = 5;
const SAMPLES = 25;
const names = Object.keys(rows);
const result = {};
let samples = [];
/** One sample in one turn, so that the host draws between them. */
function turn() {
  const name = names[0];
  const [count, operation] = rows[name];
  const before = heard;
  const start = performance.now();
  for (let i = 0; i < count; i++) operation(i);
  samples.push(((performance.now() - start) * 1000) / count);
  if (samples.length === WARM + SAMPLES) {
    const sorted = samples.slice(WARM).sort((a, b) => a - b);
    const at = (part) => sorted[Math.round((SAMPLES - 1) * part)];
    result[name] = { median: at(0.5), low: at(0.1), high: at(0.9), heard: heard - before };
    samples = [];
    names.shift();
  }
  if (names.length) setTimeout(turn, 0);
  else finish();
}
/** A side that lost its work is fast. So the shown state must be the one that was set last. */
function finish() {
  const wide = (id) => bn.rect(session.getHandle(id)).width;
  for (const [name, { heard: events }] of Object.entries(result))
    if (events !== (name === 'commit' || name === 'text' ? 0 : rows[name][0]))
      throw new Error('BENCH638 ' + name + ' heard ' + events);
  const long = wide(LABEL);
  run(words[0]);
  if (!(long > wide(LABEL) && wide(LABEL) > 0)) throw new Error('BENCH638 the label did not change');
  console.log('BENCH638 ' + JSON.stringify(result));
}
setTimeout(turn, 0);
