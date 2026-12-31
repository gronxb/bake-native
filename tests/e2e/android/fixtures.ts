// The Android tests' `test`: e2e's, plus two worker fixtures for the device the run was given
// (E2E_ANDROID_SERIAL, else the PC emulator's BAKE_PC_ANDROID_SERIAL; E2E_ADB_SERVER_SOCKET for the
// adb server of another machine, e.g. the PC's through a tunnel):
//   adb  @bake-native/testing/adb.ts: shell, push, run-as, screencap at device pixels, display and
//        font scale overrides (undone when the worker ends)
//   p5   the parity5 test host on it (parity5/android-host.ts): its APK installed once, crash and
//        ANR dialogs hidden while the worker runs; when it ends the app is stopped and the display,
//        the font scale and the dialog setting are restored
// Worker fixtures: a display override stays set from one cell to the next of the same size
// class (each change is a configuration change of the whole system), as in the old scripts.
import { test as base } from 'e2e';
import { createAdb } from '@bake-native/testing/adb';
import { withHiddenErrorDialogs } from './hide-error-dialogs.ts';
import { parity5Host } from '../parity5/android-host.ts';

export const test = base.extend({
  adb: [
    async ({}, use) => {
      const adb = createAdb({
        serial: process.env.E2E_ANDROID_SERIAL || process.env.BAKE_PC_ANDROID_SERIAL,
        server: process.env.E2E_ADB_SERVER_SOCKET || undefined,
      });
      try {
        await use(adb);
      } finally {
        await adb.reset();
      }
    },
    { scope: 'worker' },
  ],
  p5: [
    async ({ adb }, use) => {
      const host = parity5Host(adb);
      console.log(`[android] ${await host.install()}`);
      await withHiddenErrorDialogs(adb, host, () => use(host));
    },
    { scope: 'worker' },
  ],
});
