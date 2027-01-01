// Promise rejections no JS code handled. A debug core hands them to its red error overlay
// (`__bakeReportError`, `bake inspect errors`). A release core logs them at error level, worded
// as Chromium's console words them, so the host writes the raw Hermes stack to its log (stderr
// and the unified log on desktop, NSLog on iOS, Logcat on Android) for `bake symbolicate`.

/** `String(value)`, also for a value that has no text, such as `Object.create(null)`. */
export function textOf(value) {
  try {
    return String(value);
  } catch {
    return '[object Object]';
  }
}

function stackOf(e) {
  try {
    return typeof e?.stack === 'string' ? e.stack : '';
  } catch {
    return '';
  }
}

/** `Uncaught <stack>`: the stack an Error carries, else the value as a string. It throws for no value. */
export const describeUncaught = (e, where = '') => `Uncaught ${where}${stackOf(e) || textOf(e)}`;

/** `console.error`, which an app can replace. An error of that function must not stop the event that logs. */
export function logError(text) {
  try {
    console.error(text);
  } catch {}
}

/** Tracks unhandled rejections through Hermes' tracker: to `report` when given, else console.error. */
export function trackUnhandledRejections(g, report) {
  g.HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: report
      ? (_id, e) => report('unhandledRejection', e)
      : (_id, e) => g.console?.error(describeUncaught(e, '(in promise) ')),
  });
}
