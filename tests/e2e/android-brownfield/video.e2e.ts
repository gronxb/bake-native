import { expect } from 'e2e';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '../android/fixtures.ts';
import { PKG, apk, buildBundle, openScreen, pushBundle, repo } from './host.ts';

// The built-in <video> in the Brownfield app (examples/android-brownfield, pipeline.android-brownfield.config.ts):
// the scenario of android-app/video.e2e.ts on the app users run. The test builds examples/video
// with its 12 s clip under a filename unique to the pushed test bundle (no network)
// and opens it through the catalog's test entry (--es open video --es bundle e2e/video). Then:
// loadedmetadata, play() (a Promise), timeupdate cadence (one per ~250 ms), pause() mid-clip,
// currentTime = 1, play to the end (ended), and the element's event order. The page logs
// `video load|timeupdate|end|note|event ...` to the console, read from logcat.

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Line {
  ms: number;
  text: string;
}

test(
  'android brownfield video: load, play / pause mid-clip / currentTime, time updates, ended, event order',
  { platforms: ['android'], timeout: 600000, video: 'off' },
  async ({ adb, screen }: any) => {
    await adb.install(apk());
    const clip = 'e2e-brownfield-clip.mp4';
    const dist = buildBundle('examples/video', { VITE_VIDEO_SOURCE: `asset://${clip}` });
    copyFileSync(join(repo, 'examples/video/src/clip.mp4'), join(dist, 'assets', clip));
    const bundle = await pushBundle(adb, dist, 'video');
    const lines = async (): Promise<Line[]> => {
      const out = (await adb.raw(['logcat', '-d', '-v', 'epoch'])).toString('utf8');
      const res: Line[] = [];
      for (const l of out.split(/\r?\n/)) {
        const m = l.match(/^\s*(\d+)\.(\d+)\s.*?(video (?:load|timeupdate|end|note|event).*)$/);
        if (m)
          res.push({
            ms: Number(m[1]) * 1000 + Number(m[2].slice(0, 3).padEnd(3, '0')),
            text: m[3].replace(/\s*\(\d+ us since load\)\s*$/, '').trim(),
          });
      }
      return res;
    };
    const until = async (pred: (ls: Line[]) => Line | undefined, ms: number) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const hit = pred(await lines());
        if (hit) return hit;
        await pause(250);
      }
      return null;
    };
    // Resolve the controls before playback. From then on the coordinates stay fixed, so
    // pausing mid-clip doesn't have to wait for a fresh Android accessibility snapshot.
    const controls = { 'play()': 'play', 'pause()': 'pause', 'currentTime = 1': 'seek' } as const;
    const where = new Map<keyof typeof controls, [number, number]>();
    const front = async () =>
      (await adb.shell('dumpsys activity activities')).match(/topResumedActivity=.*?\s(\S+)\//)?.[1];
    const tap = async (label: keyof typeof controls) => {
      const at = where.get(label);
      expect(at, `the "${label}" button on screen`).toBeTruthy();
      expect(await front(), `${PKG} in front before tapping "${label}"`).toBe(PKG);
      await adb.shell(`input tap ${at![0]} ${at![1]}`);
    };
    await adb.raw(['logcat', '-c']);
    await openScreen(adb, 'video', { bundle });
    try {
      // 1. load: loadedmetadata with the clip's duration and size.
      const load = await until(
        (ls) => ls.find((l) => l.text.startsWith('video load ') || l.text.startsWith('video note error ')),
        30000,
      );
      const payload = load?.text.startsWith('video load ') && JSON.parse(load.text.slice('video load '.length));
      console.log(`[video] ${load?.text}`);
      expect(payload, load?.text).toEqual({ duration: 12, width: 160, height: 120 });
      for (const label of Object.keys(controls) as (keyof typeof controls)[]) {
        const button = screen.getByTestId(controls[label]);
        await expect(button).toBeVisible();
        const { x, y, width, height } = (await button.boundingBox())!;
        where.set(label, [Math.floor(x + width / 2), Math.floor(y + height / 2)]);
      }

      // 2. play(): resolves; time updates follow, throttled to one per ~250 ms.
      await tap('play()');
      const played = await until(
        (ls) => ls.find((l) => l.text === 'video note play ok' || l.text.startsWith('video note play failed')),
        10000,
      );
      expect(played?.text).toBe('video note play ok');
      await pause(3000);
      const after = (await lines()).filter(
        (l) => l.text.startsWith('video timeupdate ') && played && l.ms >= played.ms - 50,
      );
      const gaps = after
        .slice(1)
        .map((l, i) => l.ms - after[i].ms)
        .sort((a, b) => a - b);
      const median = gaps.length ? gaps[gaps.length >> 1] : null;
      console.log(
        `[video] ${after.length} time updates in 3 s, gaps ${gaps[0]}..${gaps.at(-1)} ms, median ${median} ms`,
      );
      expect(after.length).toBeGreaterThanOrEqual(8);
      expect(gaps[0]).toBeGreaterThanOrEqual(200);
      // The native timer waits 250 ms before dispatch. These timestamps also include the
      // main looper, MediaPlayer calls, and JS delivery (especially on an emulator).
      expect(median).toBeLessThanOrEqual(300);
      const times = after.map((l) => Number(l.text.split(' ')[2]));
      expect(times.at(-1)!).toBeGreaterThan(times[0]);

      // 3. pause() mid-clip: allow a pending throttled update, then require silence.
      await tap('pause()');
      const paused = await until(
        (ls) => ls.find((l) => l.text === 'video note pause ok' || l.text.startsWith('video note pause failed')),
        10000,
      );
      expect(paused?.text).toBe('video note pause ok');
      expect(
        (await lines()).some((l) => l.text === 'video end' && !!paused && l.ms <= paused.ms),
        'pause() landed before the end of the clip',
      ).toBe(false);
      await pause(1700);
      expect(
        (await lines())
          .filter((l) => l.text.startsWith('video timeupdate ') && paused && l.ms > paused.ms + 500)
          .map((l) => l.text),
      ).toEqual([]);

      // 4. currentTime = 1: the next time update is at ~1 s.
      await tap('currentTime = 1');
      const sought = await until(
        (ls) => ls.find((l) => l.text === 'video note seek ok' || l.text.startsWith('video note seek failed')),
        10000,
      );
      expect(sought?.text).toBe('video note seek ok');
      const at = await until(
        (ls) => ls.find((l) => l.text.startsWith('video timeupdate ') && !!sought && l.ms >= sought.ms - 50),
        5000,
      );
      expect(Math.abs(Number(at?.text.split(' ')[2]) - 1)).toBeLessThan(0.25);

      // 5. Play to the end: ended.
      await tap('play()');
      const end = await until(
        (ls) => ls.find((l) => l.text === 'video end' && at && l.ms >= at.ms),
        Math.max(20000, (payload?.duration ?? 10) * 1000 + 8000),
      );
      expect(end?.text).toBe('video end');

      // 6. Event order: loadedmetadata first, no timeupdate before play, pause then ended at the end.
      await pause(600);
      const events: string[] = [];
      for (const l of await lines()) {
        const e = l.text.match(/^video event (\w+)/)?.[1];
        if (e && events.at(-1) !== e) events.push(e);
      }
      console.log(`[video] events: ${events.join(' ')}`);
      expect(events[0]).toBe('loadedmetadata');
      expect(events.indexOf('timeupdate')).toBeGreaterThan(events.indexOf('play'));
      expect(events.filter((e) => e !== 'timeupdate').slice(-2)).toEqual(['pause', 'ended']);
      // The decoder the platform picked (logcat: MediaCodec / Codec2).
      const codec = (await adb.raw(['logcat', '-d'])).toString('utf8').match(/(c2\.[\w.]+decoder|OMX\.[\w.]+)/)?.[1];
      console.log(`[video] decoder: ${codec ?? 'not logged'}`);
    } finally {
      await adb.shell(`am force-stop ${PKG}`);
      await adb.shell('input keyevent KEYCODE_HOME');
    }
  },
);
