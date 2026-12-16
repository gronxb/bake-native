import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'e2e';
import { test } from '../android/fixtures.ts';
import { CATALOG, PKG, apk, repo } from './host.ts';

// The first open of an Octane screen in examples/android-brownfield (pipeline.android-brownfield.config.ts).
// For each screen: a cold process with the device's frame cache cleared, the catalog shown (its
// rows prewarm their screens, as a user's tap finds them), then the screen opened; then a second
// open in the same process. The app's OpenProbe logs one line per open (tag BrownfieldOpen):
//   open app: content +90 ms, first draw +90 ms, blank frames 0, draws 3, phases frame+76 adopted+190, prewarm hit
// Each open must show the screen's content in the window's first frame (blank frames 0), and on
// the first open the window's first frames, copied (FrameProbe, --ez probeFrames true), are not
// blank by their pixels either (a white or background-only frame), from
// the first-screen snapshot (`frame`, not a JS `mounted` after Hermes booted), within 1 s of the
// tap. Before the bundles shipped their snapshot (`bake build --bake`) a first open drew 3-4 frames
// of background and took 350-1000 ms on an SM-A185N; later opens had the device's cached frame.
//   BROWNFIELD_SCREENS=app,shadcn   these catalog rows (default below; `all`: every row)
// Artifacts: .e2e/android-brownfield/first-open.json.

const here = dirname(fileURLToPath(import.meta.url));
const artifacts = join(here, '../.e2e/android-brownfield');
const DEFAULT = ['app', 'showcase', 'norrow', 'navigation', 'tabs', 'shadcn', 'stress-views'];
const MAX_CONTENT_MS = 1000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const opts = { platforms: ['android'], timeout: 600000, video: 'off' } as const;

type Open = {
  name: string;
  contentMs: number;
  firstDrawMs: number;
  blank: number;
  phases: string;
  prewarm: string;
  line: string;
};

function parse(line: string): Open | null {
  const m = line.match(
    /open (\S+): content \+(-?\d+) ms, first draw \+(-?\d+) ms, blank frames (\d+), draws \d+, phases ([^,]*), prewarm (\w+)/,
  );
  return m
    ? {
        name: m[1],
        contentMs: Number(m[2]),
        firstDrawMs: Number(m[3]),
        blank: Number(m[4]),
        phases: m[5].trim(),
        prewarm: m[6],
        line,
      }
    : null;
}

test(
  'android brownfield: the first open of each screen shows its content in its first frame',
  opts,
  async ({ adb }: any) => {
    mkdirSync(artifacts, { recursive: true });
    await adb.install(apk());
    const sh = (cmd: string) => adb.shell(cmd);
    const report = async (name: string): Promise<Open | null> => {
      for (let i = 0; i < 40; i++) {
        await pause(250);
        const log = (await adb.raw(['logcat', '-d', '-s', 'BrownfieldOpen:I'])).toString('utf8') as string;
        const line = log
          .split('\n')
          .reverse()
          .find((l) => l.includes(`open ${name}: content +`));
        if (line) return parse(line);
      }
      return null;
    };
    /** The first open's pixels (FrameProbe, tag BrownfieldFrames): frames copied and blank ones. */
    const pixels = async (name: string): Promise<{ copied: number; blank: number; line: string } | null> => {
      for (let i = 0; i < 40; i++) {
        await pause(250);
        const log = (await adb.raw(['logcat', '-d', '-s', 'BrownfieldFrames:I'])).toString('utf8') as string;
        const line = log
          .split(/\r?\n/)
          .reverse()
          .find((l) => l.includes(`frames ${name}: `));
        const m = line?.match(/: (\d+) copied, blank (\d+)/);
        if (m) return { copied: Number(m[1]), blank: Number(m[2]), line: line!.replace(/^.*frames /, 'frames ') };
      }
      return null;
    };
    const wanted = process.env.BROWNFIELD_SCREENS;
    const screens = !wanted
      ? DEFAULT
      : wanted === 'all'
        ? JSON.parse(
            execFileSync(
              process.execPath,
              [
                '-e',
                `process.stdout.write(JSON.stringify(require(${JSON.stringify(join(repo, 'examples/android-brownfield/build/octane/examples.json'))}).map((r) => r.name).filter((n) => n !== 'brownfield-embed')))`,
              ],
              { encoding: 'utf8' },
            ),
          )
        : wanted.split(',');
    const results: {
      first: Open | null;
      second: Open | null;
      pixels: { copied: number; blank: number; line: string } | null;
    }[] = [];
    try {
      await sh('input keyevent KEYCODE_WAKEUP');
      for (const name of screens) {
        // First open: a cold process, no cached frame, the catalog up (its rows prewarm).
        await sh(`am force-stop ${PKG}`);
        await adb.raw(['logcat', '-c']);
        await sh(`am start -n ${CATALOG} --ez clearFrames true`);
        await pause(2000);
        await sh(`am start -n ${CATALOG} --es open ${name} --ez probeFrames true`);
        const first = await report(name);
        const shown = await pixels(name);
        // Second open, same process.
        await sh('input keyevent KEYCODE_BACK');
        await pause(1000);
        await adb.raw(['logcat', '-c']);
        await sh(`am start -n ${CATALOG} --es open ${name}`);
        const second = await report(name);
        await sh('input keyevent KEYCODE_BACK');
        results.push({ first, second, pixels: shown });
        console.log(`  ${name}: ${shown?.line ?? 'no pixel report'}`);
        console.log(`  ${name}: first ${first?.line.replace(/^.*: content/, 'content') ?? 'no report'}`);
        console.log(`  ${name}: second ${second?.line.replace(/^.*: content/, 'content') ?? 'no report'}`);
      }
    } finally {
      writeFileSync(join(artifacts, 'first-open.json'), JSON.stringify(results, null, 2));
      await sh(`am force-stop ${PKG}`);
      await sh('am start -a android.intent.action.MAIN -c android.intent.category.HOME');
    }
    for (const [i, name] of screens.entries()) {
      // What the window showed (its pixels), whatever the view tree says: no blank frame.
      const shown = results[i].pixels;
      expect(shown, `${name} first open: a BrownfieldFrames report`).not.toBeNull();
      expect(shown!.copied, `${name} first open: frames copied`).toBeGreaterThan(0);
      expect(shown!.blank, `${name} first open: blank frames by pixels (${shown!.line})`).toBe(0);
      for (const [which, o] of [
        ['first', results[i].first],
        ['second', results[i].second],
      ] as const) {
        expect(o, `${name} ${which} open: a BrownfieldOpen report`).not.toBeNull();
        expect(o!.blank, `${name} ${which} open: blank frames (${o!.line})`).toBe(0);
        expect(o!.phases.startsWith('frame'), `${name} ${which} open: the snapshot first (${o!.phases})`).toBe(true);
        expect(
          o!.contentMs,
          `${name} ${which} open: content within ${MAX_CONTENT_MS} ms of the tap`,
        ).toBeLessThanOrEqual(MAX_CONTENT_MS);
      }
    }
  },
);
