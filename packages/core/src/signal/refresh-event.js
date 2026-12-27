// Pull to refresh between the renderers and a native host (docs/design/pull-to-refresh/cases.json). Two attributes of a
// scroller carry it: whether someone listens, and the `refreshing` prop. The host sends one `refresh` for a pull.
import { answerRefresh } from '../refresh-pull.js';
import { TAG_ID } from './style-keys.js';

const REFRESHING = 'data-bake-refreshing';
const ON_REFRESH = 'data-bake-on-refresh';

/** Tells the host whether the scroller has a `refresh` listener, when that changed. Returns whether it wrote something. */
export function syncRefreshListener(bn, rec) {
  const hears = Boolean(rec.listeners?.has('refresh'));
  // Without a view yet it is written with the view.
  if (!rec.handle || hears === Boolean(rec.hearsRefresh)) return false;
  if (rec.kind !== TAG_ID.ScrollView && rec.kind !== TAG_ID.List) return false;
  rec.hearsRefresh = hears;
  bn.attr(rec.handle, ON_REFRESH, hears ? 'true' : null);
  return true;
}

/**
 * Runs the `refresh` event with the commit in it, then answers the host with the prop as it is now. The spinner of
 * a pull waits for this answer, so it is written also when the prop did not change.
 */
export function runRefreshEvent(bn, rec, run, scheduleCommit) {
  answerRefresh(
    run,
    () => (rec.destroyed || !rec.handle ? null : String(rec.props?.[REFRESHING]) === 'true'),
    (refreshing) => {
      bn.attr(rec.handle, REFRESHING, String(refreshing));
      scheduleCommit();
    },
  );
}

const NO_REFRESH = Object.freeze({});
// One caller for each function of the app, or a render with the same function would change the listener.
const callers = new WeakMap();

/** The props that a renderer puts on its native vertical scroller for `refreshing` and `onRefresh`. */
export function refreshProps({ refreshing, onRefresh, horizontal }) {
  if (horizontal || (refreshing === undefined && !onRefresh)) return NO_REFRESH;
  let caller;
  if (typeof onRefresh === 'function') {
    // The app's function takes nothing: `onRefresh={load}` must not get an event as the first argument of `load`.
    caller = callers.get(onRefresh);
    if (!caller) callers.set(onRefresh, (caller = () => void onRefresh()));
  }
  return { [REFRESHING]: refreshing === true, onRefresh: caller };
}
