// Pull to refresh: what a `ScrollView` or `List` with `onRefresh` shows, and when it sends its event.
// The rows of docs/design/pull-to-refresh/cases.json hold for every host.

export const FAR_ENOUGH = 64;
// The finger is down at the top edge and has not moved yet.
const READY = -1;

/** One scroller. `pull` is null without a pull, else READY or how far the spinner has come. */
export const createRefresh = (onRefresh, refreshing) => ({ onRefresh, refreshing, waits: false, pull: null });

/** The distance of the spinner during a pull (0: no spinner), or `waits` or `loads` while it stays. */
export function shows(state) {
  if (state.refreshing) return 'loads';
  return state.waits ? 'waits' : Math.max(0, state.pull);
}

/** A finger comes down with `above` px of content above the top edge that the reader sees. */
export function touch(state, above) {
  state.pull = above <= 0 && state.onRefresh && !state.refreshing && !state.waits ? READY : null;
}

/** The finger is `x` px to the right of where it came down, and `y` px below it. */
export function move(state, x, y) {
  if (state.pull === null || (state.pull === READY && !x && !y)) return;
  state.pull = state.pull === READY && y <= Math.abs(x) ? null : Math.max(0, y) / 2;
}

/** The finger lets go. Returns whether the event goes out. */
export function release(state) {
  const sends = state.pull >= FAR_ENOUGH;
  state.waits ||= sends;
  state.pull = null;
  return sends;
}

export function cancel(state) {
  state.pull = null;
}

/** Core writes the prop: a commit, or the answer to an event. */
export function setRefreshing(state, refreshing) {
  state.refreshing = refreshing;
  state.waits = false;
  if (refreshing) state.pull = null;
}

export function setOnRefresh(state, onRefresh) {
  state.onRefresh = onRefresh;
  if (!onRefresh) state.pull = null;
}

/** Which of the vertical scrollers around a touch, from the inner one outwards, gets a pull. */
export function pullOwner(scrollers) {
  for (const scroller of scrollers) {
    if (scroller.above > 0) return null;
    if (scroller.onRefresh) return scroller;
  }
  return null;
}

/** How far below the top of its box the spinner stands when a bar or the safe area covers the page down to `coveredTo`. */
export const spinnerTop = (boxTop, coveredTo) => Math.max(0, coveredTo - boxTop);

/** Runs the event with its commit, then answers it with the prop, also when the handler threw. `read` gives null for a scroller that is gone. */
export function answerRefresh(event, read, write) {
  try {
    event();
  } finally {
    const refreshing = read();
    if (refreshing !== null) write(refreshing);
  }
}
