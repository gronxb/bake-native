import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'e2e';
import { createAdb } from '@bake-native/testing/adb';
import { analyzeFirstFrame } from '@bake-native/testing/first-frame';
import { runFault } from './run-fault.ts';
import { TAP_MARK_AREA, withTapMark } from './tap-mark.ts';
import { guardFocus } from '../android/focus.ts';

// "The screen's first frame is there as soon as it is tapped": from the tap on a catalog row to
// the first frame of the screen's content, read from the device's screen recording (the OS's
// pixels, not the app's own report). No blank frame (white, or one flat color) may show in
// between, and the time must stay within the budget (README.md: how it was set).
//
// Heavy screens on purpose: the bug shows with a big bundle and a heavy first screen
// (showcase, norrow, shadcn, pretext, and a showcase whose app.hbc is padded to 10 MB).
// Three states, FIRST_FRAME_REPEAT (10) launches each:
//   cold       the device frame cache emptied at launch: the bundle's baked frame.baked
//   cached     the screen opened once before, so the frame cache has its frame
//   installed  the app installed again before each launch (FIRST_FRAME_APP: the .app / .apk):
//              its first Octane screen after an install, when the OS caches hold none of it
// Same test on iOS (examples/ios-brownfield) and Android (examples/android-brownfield), pipeline.first-frame.config.ts.

const REPEAT = Number(process.env.FIRST_FRAME_REPEAT ?? 10);
/** iOS simulator only: the app runs throttled (`taskpolicy -b`: background CPU and I/O) from
 *  before the tap, as a slow device would, since the simulator shares the Mac's fast cores. */
const THROTTLE = process.env.FIRST_FRAME_THROTTLE === '1';
/** FIRST_FRAME_WARMUP=off: the app skips its process warm-up (BakeNativePrewarm.process), for before numbers. */
const WARMUP_OFF = process.env.FIRST_FRAME_WARMUP === 'off';
/** The build `installed` installs fresh before every launch (.app / .apk). */
const INSTALL_FROM = process.env.FIRST_FRAME_APP ?? '';
const OUT = process.env.FIRST_FRAME_OUT ?? '.e2e/first-frame';
/** Tap to first content frame, ms (README.md). */
const BUDGET_MS = Number(process.env.FIRST_FRAME_BUDGET_MS ?? 500);
/** Catalog row titles, by example name. */
const ROWS: Record<string, string> = {
  showcase: 'Markets showcase',
  norrow: 'Norrow shop',
  shadcn: 'shadcn/ui',
  pretext: 'Pretext text layout',
  padded: 'Padded showcase (10 MB app.hbc)',
  // iOS starts with 100 tiles and adds the rest during the fly-in. Android starts with all 2,400.
  'stress-views': 'Stress views',
};
const EXAMPLES = (process.env.FIRST_FRAME_EXAMPLES ?? 'showcase,norrow,shadcn,pretext,padded').split(',');
const BUNDLE: Record<string, string> = {
  ios: 'com.bakenative.examples.brownfield',
  android: 'com.bakenative.examples.brownfield',
};

function launchArguments(platform: string, clearFrames: boolean): string[] {
  // The rows are the Octane tab's (the React tab, the home's default, has rows of the same titles).
  const flags: [string, string][] = [
    ['BakeE2ETab', 'octane'],
    ['BakeE2ENoTransitions', '1'],
    ...(clearFrames ? [['BakeE2EClearFrames', '1'] as [string, string]] : []),
    ...(WARMUP_OFF ? [['BakeWarmUp', '0'] as [string, string]] : []),
  ];
  // iOS: process arguments (UserDefaults' argument domain); Android: `am start` string extras.
  return platform === 'ios' ? flags.flatMap(([k, v]) => [`-${k}`, v]) : flags.flatMap(([k, v]) => ['-e', k, v]);
}

/** `taskpolicy -b` on this simulator's brownfield process (found by its device's path). */
function throttle(udid: string) {
  const pids = execFileSync('pgrep', ['-f', `Devices/${udid}/.*iOSBrownfield.app/iOSBrownfield`], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean);
  if (pids.length !== 1) throw new Error(`throttle: expected one brownfield process on ${udid}, found ${pids.length}`);
  execFileSync('taskpolicy', ['-b', '-p', pids[0]]);
}

/** Android: the recording is the demo app's only while its window has focus (android/focus.ts),
 *  checked before it starts and after it stops; otherwise the run fails with the window that had
 *  focus and its video is not judged. */
async function guardRecording(platform: string, what: string, waitMs?: number) {
  if (platform !== 'android') return;
  await guardFocus(androidAdb(), { pkg: BUNDLE.android, what, waitMs });
}

let adb: ReturnType<typeof createAdb> | undefined;
function androidAdb() {
  adb ??= createAdb({
    serial: process.env.E2E_ANDROID_SERIAL || process.env.BAKE_PC_ANDROID_SERIAL,
    server: process.env.E2E_ADB_SERVER_SOCKET || undefined,
  });
  return adb;
}

/** Where the catalog's navigation header ends (iOS: the navigation bar; Android: the toolbar),
 *  in screen points; 0 without one. */
async function headerBottom(screen: any): Promise<number> {
  for (const role of ['navigation', 'toolbar']) {
    const box = await screen
      .getByRole(role)
      .first()
      .boundingBox()
      .catch(() => undefined);
    if (box) return box.y + box.height;
  }
  return 0;
}

/** Scrolls the catalog until the row is on screen and clear of the header (no scrollIntoView on
 *  device targets). A row partly under the navigation header counts as visible but takes no tap
 *  (the header gets it): a swipe can stop with it there, or a run before left the list scrolled
 *  so. Then a short drag pulls it below the header. */
async function reveal(screen: any, text: string) {
  const row = screen.getByText(text).first();
  for (let i = 0; i < 8 && !(await row.isVisible()); i++) await screen.swipe({ direction: 'down' });
  const top = await headerBottom(screen);
  for (let i = 0; i < 4; i++) {
    const box = await row.boundingBox();
    if (!box || box.y >= top) break;
    const x = box.x + box.width / 2;
    const from = top + 40;
    await screen.swipe({ from: { x, y: from }, to: { x, y: from + (top - box.y) + 24 }, duration: 400 });
    await new Promise((r) => setTimeout(r, 300));
  }
  return row;
}

for (const example of EXAMPLES) {
  for (const cache of ['cold', 'cached', 'installed'] as const) {
    test(
      `first frame on tap: ${example} ${cache}`,
      { platforms: ['ios', 'android'] },
      async ({ app, screen, device, platform }) => {
        // installed: the app removed and installed again before each launch (its first Octane
        // screen after an install). Needs the build: FIRST_FRAME_APP (.app or .apk).
        if (cache === 'installed' && !INSTALL_FROM) return;
        const bundleId = BUNDLE[platform] ?? BUNDLE.ios;
        const row = ROWS[example] ?? example;
        const dir = join(
          OUT,
          platform,
          `${example}-${cache}${THROTTLE ? '-throttled' : ''}${WARMUP_OFF ? '-no-warmup' : ''}`,
        );
        mkdirSync(dir, { recursive: true });
        const runs = [];
        for (let i = 0; i < REPEAT; i++) {
          if (cache === 'cached') {
            // Open it once so the frame cache stores its frame, then launch again with that cache.
            await device.openApp(bundleId, { relaunch: true, launchArguments: launchArguments(platform, i === 0) });
            await (await reveal(screen, row)).tap();
            await new Promise((r) => setTimeout(r, 2500));
          }
          if (cache === 'installed') await device.installApp(INSTALL_FROM, { reinstall: true });
          await device.openApp(bundleId, {
            relaunch: true,
            launchArguments: launchArguments(platform, cache !== 'cached'),
          });
          const target = await reveal(screen, row);
          if (THROTTLE && platform === 'ios') throttle(process.env.E2E_IOS_DEVICE ?? '');
          const record = async () => {
            // The list at rest before the recording starts (prewarm of visible rows included).
            await new Promise((r) => setTimeout(r, 1000));
            await guardRecording(platform, `run ${i + 1}: recording start`);
            await app.startRecording({ name: `${example}-${cache}-${i + 1}` });
            await new Promise((r) => setTimeout(r, 600));
            await target.tap();
            await new Promise((r) => setTimeout(r, 2500));
            const [recorded] = await app.stopRecording();
            await guardRecording(platform, `run ${i + 1}: recording end (focus moved during the recording)`, 0);
            return recorded;
          };
          const android = platform === 'android';
          const video = await (android ? withTapMark(androidAdb(), record) : record());
          if (!('path' in video)) throw new Error('first-frame needs a local recording');
          // Kept next to the report (the runner replaces its results directory every run).
          const kept = join(dir, `run-${i + 1}.mp4`);
          copyFileSync(video.path, kept);
          // The tap comes 600 ms into the recording: the list at 400 ms is the reference.
          const r = analyzeFirstFrame(kept, { afterMs: 400, ...(android ? { startArea: TAP_MARK_AREA } : {}) });
          const fault = runFault(r);
          runs.push({ run: i + 1, video: kept, ...r, fault, tapToContentMs: fault ? null : r.tapToContentMs });
        }
        const report = {
          example,
          cache,
          platform,
          warmUp: !WARMUP_OFF,
          throttled: THROTTLE,
          budgetMs: BUDGET_MS,
          runs,
        };
        writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
        const ms = runs.flatMap((r) => r.tapToContentMs ?? []).sort((a, b) => a - b);
        const faults = runs.filter((r) => r.fault);
        console.log(
          `${platform} ${example} ${cache}${THROTTLE ? ' throttled' : ''}${WARMUP_OFF ? ' no-warmup' : ''}: blank runs ${runs.filter((r) => r.blankFrames > 0).length}/${runs.length}, tap->content ms p50 ${ms[Math.floor(ms.length / 2)]} max ${ms[ms.length - 1]}${faults.length ? `, not measured ${faults.length}/${runs.length}` : ''}`,
        );
        assert.equal(
          faults.length,
          0,
          `not measured: ${faults.map((r) => `run ${r.run} ${r.fault} ${r.video} (${JSON.stringify(r)})`).join('; ')}`,
        );
        if (THROTTLE || WARMUP_OFF) return;
        const blank = runs.filter((r) => r.blankFrames > 0);
        assert.equal(
          blank.length,
          0,
          `blank frames before the first screen: ${blank.map((r) => `run ${r.run} ${r.blankFrames} (levels ${r.blankLevels}) ${r.video}`).join('; ')}`,
        );
        const slow = runs.filter((r) => (r.tapToContentMs ?? Infinity) > BUDGET_MS);
        assert.equal(
          slow.length,
          0,
          `over ${BUDGET_MS} ms: ${slow.map((r) => `run ${r.run} ${r.tapToContentMs} ms ${r.video}`).join('; ')}`,
        );
      },
    );
  }
}
