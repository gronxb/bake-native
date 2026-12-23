import type { Adb } from '@bake-native/testing/adb';
import type { Area } from '@bake-native/testing/first-frame';

/**
 * Android: a sign of the tap that does not depend on the app. A short tap on a catalog row draws no
 * highlight, so the recording shows nothing before the new screen. The system setting
 * `pointer_location` draws a line of numbers at the top of the screen. On a touch `X:` and `Y:`
 * become `dX:` and `dY:` and stay so, even when the finger goes up at once.
 * Not `show_touches`: its dot is drawn where a real finger's events are read, and `input tap`
 * (agent-device's tap too) enters after that point.
 */
const SETTING = 'system pointer_location';

/** The two columns of that line (of seven), below any cutout or round corner. The clock is left of it. */
export const TAP_MARK_AREA: Area = { x: 1 / 7, y: 0, width: 2 / 7, height: 0.1 };

/** Switches the line on for `record` and gives the device its own value back, after a failure too. */
export async function withTapMark<T>(adb: Pick<Adb, 'shell'>, record: () => Promise<T>): Promise<T> {
  const before = (await adb.shell(`settings get ${SETTING}`)).trim();
  try {
    // Off and on: the line starts without the numbers of an earlier swipe.
    await adb.shell(`settings put ${SETTING} 0`);
    await adb.shell(`settings put ${SETTING} 1`);
    return await record();
  } finally {
    await adb.shell(
      before === '' || before === 'null' ? `settings delete ${SETTING}` : `settings put ${SETTING} ${before}`,
    );
  }
}
