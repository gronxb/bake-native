import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'e2e';
import { test } from '../android/fixtures.ts';
import { CATALOG, PKG, apk } from './host.ts';

// examples/react-shadcn-base as the shadcn/ui row of the React tab (pipeline.android-brownfield.config.ts):
// on its first open, with no frame cached on the device, the settings card is in the window's first
// frame, drawn from the bundle's baked frame before Hermes starts, and adopting it creates no view.
// The app's probes report it in logcat: FrameProbe (tag BrownfieldFrames, `--ez probeFrames true`)
// the window's first frames by their pixels, OpenProbe (tag BrownfieldOpen) the open as the app saw
// it, BakeNative the first commit and the start of Hermes. That the card is on screen and works on
// every platform is scenarios/react-shadcn/; the iOS first frame is platform/react-shadcn/baked-card.e2e.ts.
// Artifacts: .e2e/react-shadcn/android/card-adopted.png.

const SCREEN = 'react/react-shadcn-base';
const NAME = 'react-shadcn-base';
const here = dirname(fileURLToPath(import.meta.url));

async function poll<T>(read: () => Promise<T> | T, ready: (value: T) => boolean, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ready(value)) return { value, settled: true };
    if (Date.now() >= deadline) return { value, settled: false };
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** The app's report of an open (OpenProbe): `open react-shadcn: <step> +12.3 ms`. */
const opened = (step: string) => `open ${NAME}: ${step}`;

test(
  'the React shadcn card is in its first frame, before Hermes starts, and adopted without creating a view',
  { platforms: ['android'], timeout: 600000, video: 'off' },
  async ({ adb }: any) => {
    await adb.install(apk());
    await adb.shell('input keyevent KEYCODE_WAKEUP');
    // A new process with the catalog in front and no frame cached on the device: the first frame is
    // the bundle's baked one.
    await adb.shell(`am force-stop ${PKG}`);
    await adb.shell(`am start -n ${CATALOG} -e BakeE2ENoTransitions 1 --ez clearFrames true`);
    const up = await poll(
      () => adb.shell('dumpsys activity activities'),
      (out: string) => /topResumedActivity=[^\n]*CatalogActivity/.test(out),
      30000,
    );
    if (!up.settled) throw new Error('the catalog did not come to the front');
    await adb.raw(['logcat', '-c']);
    await adb.shell(`am start -n ${CATALOG} --es open ${SCREEN} --ez probeFrames true`);

    const logcat = async () => (await adb.raw(['logcat', '-d', '-v', 'threadtime'])).toString('utf8').split(/\r?\n/);
    const line = (all: string[], text: string) => all.find((l) => l.includes(text)) ?? '';
    const reported = await poll(
      logcat,
      (all) => [`frames ${NAME}: `, opened('content +'), opened('phase adopted (')].every((text) => line(all, text)),
      30000,
    );
    const lines = reported.value;
    const dir = join(here, '../.e2e/react-shadcn/android');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'card-adopted.png'), await adb.screencap());

    const firstFrame = lines.findIndex((l) => /BakeNative\s*: first frame committed/.test(l));
    const hermes = lines.findIndex((l) => /BakeNative\s*: hermes: creating VM/.test(l));
    expect(line(lines, `frames ${NAME}: `)).toMatch(/: [1-9]\d* copied, blank 0, first non-blank #1\b/);
    expect(line(lines, opened('content +'))).toMatch(/blank frames 0, draws \d+, phases\s+frame\+/);
    expect(firstFrame).toBeGreaterThanOrEqual(0);
    expect(hermes).toBeGreaterThan(firstFrame);
    expect(line(lines, opened('phase adopted ('))).toMatch(/phase adopted \(matched [1-9]\d*, views 0\)/);
    await adb.shell(`am force-stop ${PKG}`);
  },
);
