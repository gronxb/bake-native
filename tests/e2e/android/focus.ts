// The Android capture focus guard: a display capture (screencap, a screen recording) is the test
// app's page only while the test app's window has focus. A window over it (an "isn't responding"
// dialog on a loaded emulator, the notification shade, a permission prompt, another app) would
// be captured as the page and judged as a difference of tens of percent. So before a capture the
// focused window (mCurrentFocus of `dumpsys window displays`, on API 28 of `dumpsys window windows`,
// because only that one prints it there) must be the test app's; if it is not, the guard
// waits a little (a dialog that goes away on its own), then fails with the window that has focus.
// It never closes another window and never captures one. A capture is checked again right after
// it is taken and thrown away if focus moved meanwhile.
//
// parity5 and flicker (parity5/android-host.ts `capture`), first-frame (its screen recording);
// the self-test is android/capture-focus.e2e.ts.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The test app did not have focus at a capture: the cell fails with this, nothing is captured. */
export class FocusLost extends Error {
  constructor(message, focused) {
    super(message);
    this.name = 'FocusLost';
    /** mCurrentFocus as dumpsys printed it ('' when there is none). */
    this.focused = focused;
  }
}

/** The focused window of the default display (mCurrentFocus, e.g.
 *  `Window{1a2b u0 com.bakenative.demo/com.bakenative.demo.Parity5Activity}`; '' for null). */
export async function focusedWindow(adb) {
  // One section at a time: the whole `dumpsys window` starts with the LAST ANR section, a copy of
  // the dump at the last ANR with that time's mCurrentFocus, so its first match can be a window
  // long gone. Read on an emulator of each level: API 34 prints the line in `displays` and not in
  // `windows`, API 28 the other way round. Display 0's line comes first.
  const read = async (section) =>
    (await adb.shell(`dumpsys window ${section} | grep mCurrentFocus || true`)).split('\n')[0].trim();
  // A `null` is an answer (nothing has focus), so only a missing line asks `windows`.
  const line = (await read('displays')) || (await read('windows'));
  const w = line.replace(/^mCurrentFocus=/, '');
  return w === 'null' ? '' : w;
}

/** Whether `focused` (focusedWindow) is a window of `pkg` (and of `activity`, a class name or a
 *  RegExp of class names, if given). */
export function isTestApp(focused, { pkg, activity }) {
  const ofActivity = !activity || (activity instanceof RegExp ? activity.test(focused) : focused.includes(activity));
  return focused.includes(` ${pkg}/`) && ofActivity;
}

/**
 * Resolves once the test app's window has focus; throws FocusLost after `waitMs` otherwise.
 * `what` names the capture in the message (the cell's report shows it).
 */
export async function guardFocus(adb, { pkg, activity, waitMs = 3000, what = 'capture' }) {
  const t0 = Date.now();
  let focused = '';
  for (;;) {
    focused = await focusedWindow(adb);
    if (isTestApp(focused, { pkg, activity })) return;
    if (Date.now() - t0 >= waitMs) break;
    await sleep(250);
  }
  const want = activity ? `${pkg} ${activity}` : pkg;
  throw new FocusLost(
    `${what}: the focused window is not the test app (${want}) after ${waitMs / 1000} s ` +
      `but ${focused || 'none'}; nothing was captured`,
    focused,
  );
}
