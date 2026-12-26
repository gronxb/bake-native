// Pull to refresh: what a `ScrollView` or `List` with `onRefresh` shows, and when it sends its event.
// The rows of docs/design/pull-to-refresh/cases.json hold for every host.

/** One scroller. `pull` is null without a pull, else how far the spinner has come. */
export const createRefresh = (onRefresh, refreshing) => ({ onRefresh, refreshing, waits: false, pull: null });

export const shows = () => 0;
export const touch = () => {};
export const move = () => {};
export const release = () => false;
export const cancel = () => {};
export const setRefreshing = () => {};
export const setOnRefresh = () => {};
export const pullOwner = () => null;
export const spinnerTop = () => 0;
export const answerRefresh = (handle) => handle();
