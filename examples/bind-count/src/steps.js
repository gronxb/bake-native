// The steps of the page and the counter. A row's text and test id name its key and the version of the data.
const rows = (from, count, version) => Array.from({ length: count }, (_, i) => ({ key: String(from + i), version }));

export const first = { shown: false, version: 0, data: rows(0, 60, 0) };

/** The state after `step`. `jump` changes no state: it calls `scrollToIndex`. */
export function next(state, step) {
  const version = state.version + 1;
  const { data } = state;
  const again = (items) => items.map((item) => ({ ...item, version }));
  if (step === 'mount') return { ...state, shown: true };
  if (step === 'change') return { ...state, version, data: again(data) };
  if (step === 'append') return { ...state, version, data: [...again(data), ...rows(1000, 5, version)] };
  if (step === 'prepend') return { ...state, version, data: [...rows(2000, 3, version), ...again(data)] };
  if (step === 'shrink') return { ...state, version, data: again(data.slice(0, 8)) };
  if (step === 'grow') return { ...state, version, data: [...again(data), ...rows(3000, 40, version)] };
  return state;
}
/** Known to the Swift test too. */
export const height = (key, dynamic) => (dynamic ? 40 + (Number(key) % 3) * 25 : 50);
export const label = (item) => 'row-' + item.key + '-v' + item.version;

let inside = 0;
let after = 0;
let depth = 0;
/** Counts the binds of the host. Runs before the list mounts. */
export function count() {
  const bn = globalThis.__bn;
  const { commit } = bn;
  bn.commit = (...args) => {
    depth++;
    try {
      return commit(...args);
    } finally {
      depth--;
    }
  };
  const dispatch = globalThis.__bnDispatch;
  globalThis.__bnDispatch = (key, type, payload, extra) => {
    if (type === 'bind') {
      if (depth) inside++;
      else after++;
    }
    return dispatch(key, type, payload, extra);
  };
}
/** 'field input hide event' shows a new field. It hides or removes its row in its own focus event, or on 'leave'.
 * 'field' takes it away. */
export function nextField(field, step) {
  if (step === 'leave') return { ...field, gone: field.action };
  const [, kind, action, when] = step.split(' ');
  return kind && { kind, action, when, gone: '' };
}
/** An event of the field: the state that the handler sees, and whether a commit runs. */
export const heard = (name, field) =>
  console.log('FIELD ' + name + ' saw=' + (field.gone || 'shown') + ' commit=' + depth);

/** The rows that the page has rendered last. */
let labels = [];
export const rendered = (data) => {
  labels = data.map(label);
};
/** The Swift test sends `bindStep` with the name of a step, then `rows`, and `report` after the layout. */
export function listen(run) {
  const listeners = (globalThis.__bakeHostListeners ??= new Map());
  const onStep = (step) => {
    if (step === 'rows') return console.log('ROWS ' + labels.join(' '));
    if (step !== 'report') return run(step);
    console.log('BINDS inside=' + inside + ' after=' + after);
    inside = after = 0;
  };
  listeners.set('bindStep', new Set([onStep]));
  console.log('READY');
}
