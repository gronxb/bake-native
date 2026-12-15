import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'e2e';
import { test } from '../android/fixtures.ts';
import { APK } from '../parity5/android-host.ts';

// The red error overlay on the Android host (pipeline.android-legs.config.ts): the demo app
// (native/android/bakenative-demo `DemoActivity`) opens the error fixture
// (native/rust/crates/bake-host-windows/tests/error-fixture/App.tsrx, bundled as `errors`), on a
// debug-featured core (a release core writes no error records). Build:
//   BAKE_RUST_FEATURES=perf-monitor node tests/e2e/parity5/build.ts --targets android --variants app-starter --error-fixture
// The page and the overlay are read and tapped with e2e's locators (agent-device: what TalkBack
// reads); the overlay's keys go through adb (Esc = KEYCODE_ESCAPE, R = KEYCODE_R), and a tap under
// the overlay is a tap at the page button's point (agent-device refuses to tap a covered node).
// The host logs every record it shows (`error overlay: shown <kind> #<id> (<n> record(s)):
// <message>`), each Dismiss and Reload (logcat, tag `BakeNative`): the records are checked there,
// since Android serves no `bake inspect` transport yet.
// For each of the four ways the fixture fails (timer, unhandled rejection, native module call,
// render): the overlay appears with the right title (kind) and message, a tap under it does not
// reach the page, Esc dismisses it and the page underneath still works. Then the last good frame
// stays after the render error, and R reloads: the page is back at its first state, and the next
// record is #1 (the new root started with none).

const PKG = 'com.bakenative.demo';
const artifacts = join(dirname(fileURLToPath(import.meta.url)), '../.e2e/error-overlay/android');
const CASES = [
  { button: 'Throw in a timer', kind: 'uncaught', title: 'Uncaught error', message: 'fixture: thrown in a timer' },
  {
    button: 'Reject a promise',
    kind: 'unhandledRejection',
    title: 'Unhandled promise rejection',
    message: 'fixture: rejected with no handler',
  },
  {
    button: 'Call native wrongly',
    kind: 'native',
    title: 'Native module error',
    message: 'Platform.info: expected no arguments, got 1',
  },
  // Last: the sequence ends with it.
  { button: 'Throw in render', kind: 'render', title: 'Render error', message: 'fixture: thrown while rendering Boom' },
] as const;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Shown {
  kind: string;
  id: number;
  records: number;
  message: string;
}

/** The overlay's log lines since the logcat was cleared. */
async function overlayLog(adb: any) {
  const out = (await adb.raw(['logcat', '-d', '-s', 'BakeNative:*'])).toString('utf8') as string;
  const lines = out.split(/\r?\n/).filter((l) => l.includes('error overlay:'));
  const shown: Shown[] = [];
  for (const l of lines) {
    const m = /error overlay: shown (\w+) #(\d+) \((\d+) record\(s\)\): (.*)$/.exec(l);
    if (m) shown.push({ kind: m[1], id: Number(m[2]), records: Number(m[3]), message: m[4] });
  }
  return {
    lines,
    shown,
    dismissed: lines.filter((l) => l.includes('error overlay: dismissed')).length,
    reloads: lines.filter((l) => l.includes('error overlay: reload')).length,
  };
}

async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`${what}: not within ${ms} ms`);
    await pause(200);
  }
}

test(
  'error overlay on Android: four failures, Esc, R',
  { platforms: ['android'], timeout: 240000, video: 'off' },
  async ({ adb, screen }: any) => {
    rmSync(artifacts, { recursive: true, force: true });
    mkdirSync(artifacts, { recursive: true });
    await adb.install(APK);
    await adb.shell(`am force-stop ${PKG}`);
    await adb.raw(['logcat', '-c']);
    await adb.shell(`am start -W -n ${PKG}/.DemoActivity --es example errors`);
    try {
      await expect(screen.getByText('Error overlay fixture')).toBeVisible({ timeout: 20000 });
      await expect(screen.getByText('Dismiss', { exact: true })).toHaveCount(0);
      // The page works: the counter goes to 1 (Reload must bring it back to 0).
      await screen.getByText('Count: 0').tap();
      await expect(screen.getByText('Count: 1')).toBeVisible();

      for (const [i, c] of CASES.entries()) {
        const before = (await overlayLog(adb)).shown.length;
        const count = i === 0 ? 'Count: 1' : 'Count: 2';
        const box = await screen.getByText(count).boundingBox();
        await screen.getByText(c.button).tap();
        const shown = await until(`${c.kind}: the overlay appears`, async () => (await overlayLog(adb)).shown[before]);
        writeFileSync(join(artifacts, `error-${i + 1}-${c.kind}.png`), await adb.screencap());
        expect(shown.kind).toBe(c.kind);
        expect(shown.message).toContain(c.message);
        expect(shown.records).toBe(before + 1);
        // The overlay's own views: the kind as the title, the message, the buttons.
        await expect(screen.getByText(c.title, { exact: false }).first()).toBeVisible();
        await expect(screen.getByText(c.message, { exact: false }).first()).toBeVisible();
        await expect(screen.getByText('Dismiss', { exact: true })).toBeVisible();
        await expect(screen.getByText('Reload', { exact: true })).toBeVisible();
        // A tap under the overlay does not reach the page.
        await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        await pause(300);
        // Esc dismisses it: the page underneath is back and still works.
        await adb.shell('input keyevent 111');
        await until(`${c.kind}: Esc hides the overlay`, async () => (await overlayLog(adb)).dismissed > i, 3000);
        await expect(screen.getByText('Dismiss', { exact: true })).toHaveCount(0);
        await expect(screen.getByText(count)).toBeVisible();
        if (i === 0) {
          await screen.getByText('Count: 1').tap();
          await expect(screen.getByText('Count: 2')).toBeVisible();
        }
      }
      // The failed render committed nothing: the last good frame stays.
      await expect(screen.getByText('Count: 2')).toBeVisible();
      await expect(screen.getByText('never rendered')).toHaveCount(0);

      // R reloads from the overlay: the bundle again in the same view, a new root with no records.
      await screen.getByText('Throw in a timer').tap();
      await until('the overlay before Reload', async () => (await overlayLog(adb)).shown.length > CASES.length);
      await adb.shell('input keyevent 46');
      await until('R reloads', async () => (await overlayLog(adb)).reloads === 1, 5000);
      await expect(screen.getByText('Count: 0')).toBeVisible({ timeout: 10000 });
      await expect(screen.getByText('Dismiss', { exact: true })).toHaveCount(0);
      await screen.getByText('Count: 0').tap();
      await expect(screen.getByText('Count: 1')).toBeVisible();
      writeFileSync(join(artifacts, 'error-reloaded.png'), await adb.screencap());
      // The first error after the reload is #1: the new root started with no records.
      await screen.getByText('Throw in a timer').tap();
      const after = await until(
        'the first error after Reload',
        async () => (await overlayLog(adb)).shown[CASES.length + 1],
      );
      expect({ id: after.id, records: after.records }).toEqual({ id: 1, records: 1 });
      await adb.shell('input keyevent 111');
    } finally {
      await adb.shell(`am force-stop ${PKG}`);
    }
  },
);
