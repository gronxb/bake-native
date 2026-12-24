// The page of layout_commit.rs: 100 boxes with an `onLayout`, one box above them and one below. bundle.mjs puts the checkout's own session in.
import { createSignalSession } from 'gate:session';

const ROWS = 100;
const HEAD = 1;
const FIRST = 2;
const LAST = FIRST + ROWS - 1;
const FOOT = LAST + 1;
/** The box whose height changes. All three commits are the same command, so only the number of observed boxes that move differs. */
const CHANGED = { none: FOOT, one: LAST, all: HEAD }[globalThis.GATE_CASE];

const session = createSignalSession(globalThis.__bn);
const element = (id) => ({ id });
let told = 0;
let high = false;
let probed = 0;
const root = {
  dispatchEvent() {
    told += 1;
  },
};
const apply = (commands) => session.applyBatch({ commands }, root, element);
const ids = Array.from({ length: FOOT }, (_, i) => i + 1);

const calls = {
  /** One commit, as a renderer makes it. */
  commit() {
    high = !high;
    apply([{ op: 'update', id: CHANGED, props: { style: { height: high ? 21 : 20 } } }]);
    return 1;
  },
  /** How many handlers ran since the last question. */
  told() {
    const count = told;
    told = 0;
    return count;
  },
  /** Asks for a frame itself, so that the counter of frames is known to count. */
  probe() {
    requestAnimationFrame(() => {
      probed += 1;
    });
    return 1;
  },
  probed: () => probed,
};
globalThis.__bnDispatch = (_key, type) => calls[type]();

apply([
  ...ids.flatMap((id) => [
    { op: 'create', id, type: 'View', props: { style: { height: 20 } } },
    { op: 'insert', id, parent: null },
  ]),
  // React and Octane listen for `parentlayout`.
  ...ids
    .filter((id) => id !== HEAD && id !== FOOT)
    .map((id) => ({ op: 'event', id, type: 'parentlayout', listener: { id } })),
]);
