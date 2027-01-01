// Promise rejections no JS code handled. A debug core hands them to its red error overlay
// (`__bakeReportError`, `bake inspect errors`). A release core logs them at error level, worded
// as Chromium's console words them, so the host writes the raw Hermes stack to its log (stderr
// and the unified log on desktop, NSLog on iOS, Logcat on Android) for `bake symbolicate`.

/** `Uncaught <stack>`: the stack an Error carries, else the value as a string. */
export function describeUncaught(e, where = '') {
  const stack = typeof e?.stack === 'string' && e.stack ? e.stack : '';
  return `Uncaught ${where}${stack || String(e)}`;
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
