import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'e2e';
import { test } from '../android/fixtures.ts';
import { bundleFrame } from '../support/bundle-frame.ts';
import { CATALOG, OCTANE_TAB, PKG, apk, findRow, pushBundle, repo } from './host.ts';
import { analyze, record, stressStage } from './screen-frames.ts';

// Tap -> the first frame with the screen's content, measured by the OS: a real tap on the catalog
// row, the display's frames from `screenrecord --output-format=frames` (what SurfaceFlinger
// composited, transitions included), on the heavy screens: norrow, shadcn, showcase, pretext, and a
// pushed test bundle (BROWNFIELD_HEAVY_BUNDLE=<dist dir>: e.g. a 10 MB app.hbc), tapped as "Test:
// heavy". The catalog runs both with the cache cleared and after one open. Each tap checks for a
// blank frame (a white or background-only content area)
// from the tap until the screen settles, by the OS frames; and the new window's first frame within
// the budget by the OS's own figure, ActivityTaskManager's "Displayed" (the intent to the window's
// first drawn frame; BROWNFIELD_TAP_BUDGET_MS, default 500). The app's own report (BrownfieldOpen)
// is logged next to them.
//   BROWNFIELD_TAP_SCREENS=norrow,pretext   these rows (catalog ids)  BROWNFIELD_TAP_RUNS=3   taps each
//   BROWNFIELD_STRESS_CACHE=1             use a Release APK with Stress Views embedded without a
//                                          baked frame. Measure its next open after a cache write.
// Artifacts: .e2e/android-brownfield/tap-first-frame.json.

const here = dirname(fileURLToPath(import.meta.url));
const artifacts = join(here, '../.e2e/android-brownfield');
const SCREENS = (process.env.BROWNFIELD_TAP_SCREENS ?? 'norrow,shadcn,showcase,pretext').split(',').filter(Boolean);
const RUNS = Number(process.env.BROWNFIELD_TAP_RUNS ?? 3);
const BUDGET = Number(process.env.BROWNFIELD_TAP_BUDGET_MS ?? 500);
const STRESS_CACHE = process.env.BROWNFIELD_STRESS_CACHE === '1';
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const opts = { platforms: ['android'], timeout: 1800000, video: 'off' } as const;
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

test(
  'android brownfield: a tap on a heavy screen shows its content at once, with no blank frame (OS frames)',
  opts,
  async ({ adb }: any) => {
    mkdirSync(artifacts, { recursive: true });
    const evidenceDir = mkdtempSync(join(artifacts, 'tap-'));
    const apkFile = apk();
    const serial = process.env.E2E_ANDROID_SERIAL!;
    const assets = join(repo, 'examples/android-brownfield/build/octane');
    const catalog = JSON.parse(readFileSync(join(assets, 'examples.json'), 'utf8')) as {
      name: string;
      title: string;
    }[];
    const { commit } = JSON.parse(readFileSync(join(assets, 'build.json'), 'utf8'));
    const apkSha256 = sha256(apkFile);
    const subjects = SCREENS.map((id) => ({
      id,
      title: catalog.find((r) => r.name === id)?.title ?? id,
      bundle: join(assets, id),
    }));
    const heavy = process.env.BROWNFIELD_HEAVY_BUNDLE;
    if (heavy) subjects.push({ id: 'heavy', title: 'Test: heavy', bundle: heavy });
    if (STRESS_CACHE) {
      if (!SCREENS.includes('stress-views'))
        throw new Error('BROWNFIELD_STRESS_CACHE=1 requires BROWNFIELD_TAP_SCREENS=stress-views');
      const bundle = join(assets, 'stress-views');
      const manifest = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8'));
      if (manifest.frame || manifest.frames || readdirSync(bundle).some((file) => file.endsWith('.baked'))) {
        throw new Error('BROWNFIELD_STRESS_CACHE=1 requires a Release APK with no embedded Stress Views frame');
      }
    }
    if (!subjects.length || !Number.isSafeInteger(RUNS) || RUNS < 1)
      throw new Error('Select a screen and at least one tap');
    await adb.install(apkFile);
    if (heavy) await pushBundle(adb, heavy, 'heavy');
    const sh = (cmd: string) => adb.shell(cmd);
    const openLog = async (name: string) =>
      (await adb.raw(['logcat', '-d', '-s', 'BrownfieldOpen:I']))
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line: string) => line.includes(`open ${name}:`));
    const results: any[] = [];
    try {
      await sh('input keyevent KEYCODE_WAKEUP');
      for (const s of subjects) {
        const stress = s.id === 'stress-views';
        const requireHit = stress && STRESS_CACHE;
        const hasBakedFrame = bundleFrame(s.bundle) !== null;
        const bytecodeSha256 = sha256(join(s.bundle, 'app.hbc'));
        for (const cache of requireHit ? [true] : [false, true]) {
          for (let run = 0; run < RUNS; run++) {
            let cacheStored = null;
            if (cache) {
              // Prime the launch. The unbaked cache test starts from an empty cache on every sample.
              await sh(`am force-stop ${PKG}`);
              await sh(`am start -n ${CATALOG} ${OCTANE_TAB}${requireHit ? ' --ez clearFrames true' : ''}`);
              await pause(2000);
              const [x, y] = await findRow(adb, s.title);
              if (requireHit) await adb.raw(['logcat', '-c']);
              await sh(`input tap ${x} ${y}`);
              if (requireHit) {
                const deadline = performance.now() + 10000;
                while (!cacheStored) {
                  const entries = await openLog(s.id);
                  cacheStored = entries.find((line: string) => line.includes(': frame cache stored +')) ?? null;
                  if (cacheStored) break;
                  if (entries.some((line: string) => line.includes(': frame cache failed +'))) {
                    throw new Error(`${s.id}: the runtime could not store an on-device frame`);
                  }
                  if (performance.now() >= deadline)
                    throw new Error(`${s.id}: initial open did not store an on-device frame`);
                  await pause(250);
                }
              } else {
                await pause(3000);
              }
            }
            await sh(`am force-stop ${PKG}`);
            await sh(`am start -n ${CATALOG} ${OCTANE_TAB}${cache ? '' : ' --ez clearFrames true'}`);
            await pause(2500);
            const [x, y] = await findRow(adb, s.title);
            await pause(1200); // the catalog settles: its rows prewarm, the scroll stops
            await adb.raw(['logcat', '-c']);
            const evidence = stress
              ? join(evidenceDir, `${s.id}-${cache ? 'primed' : 'cleared'}-${run + 1}`)
              : undefined;
            const rec = record(serial, { evidence });
            let tapMs = 0;
            let frames;
            try {
              await rec.started;
              await pause(400);
              tapMs = performance.now();
              await sh(`cmd input tap ${x} ${y}`);
              await pause(2200);
            } finally {
              frames = await rec.stop();
            }
            const r = analyze(frames, tapMs, { settleMs: stress ? Infinity : 1500 });
            const log = (await adb.raw(['logcat', '-d', '-v', 'threadtime'])).toString('utf8') as string;
            const lines = log.split(/\r?\n/);
            const entries = lines.filter((l) => l.includes('BrownfieldOpen') && l.includes(`open ${s.id}:`));
            const app = entries.find((l) => l.includes(': content +'))?.replace(/^.*open /, '') ?? 'no report';
            const frameCacheHit = entries.some((l) => l.includes(': frame cache hit +'));
            const firstFrame = lines.findIndex((line) => /BakeNative\s*: first frame committed/.test(line));
            const vmStart = lines.findIndex((line) => /BakeNative\s*: hermes: creating VM/.test(line));
            const thread = lines[vmStart]?.match(/^\S+\s+\S+\s+(\d+)\s+(\d+)\s+D\s+/);
            const vmOnMain = thread?.[1] !== undefined && thread[1] === thread[2];
            const vmAfterFrame = firstFrame >= 0 && vmStart > firstFrame;

            const prewarm = app.match(/, prewarm (\w+)/)?.[1] ?? null;
            const adopted = entries.find((l) => l.includes(': phase adopted ('))?.match(/ \+([\d.]+) ms$/)?.[1];
            const adoptedMs = adopted === undefined ? null : Number(adopted);
            // The OS's own figure: ActivityTaskManager's "Displayed" (the intent to the new window's first drawn frame).
            const shown = log.match(/Displayed \S*ExampleActivity[^:]*: \+(?:(\d+)s)?(\d+)ms/);
            const displayedMs = shown ? Number(shown[1] ?? 0) * 1000 + Number(shown[2]) : null;
            const stage = stress ? stressStage(frames, tapMs) : null;
            const processAlive = /\b\d+\b/.test(await sh(`pidof ${PKG} || true`));
            if (evidence) writeFileSync(`${evidence}.logcat`, log);
            const row = {
              screen: s.id,
              cache,
              run,
              commit,
              apkSha256,
              bytecodeSha256,
              ...r,
              displayedMs,
              adoptedMs,
              cacheStored,
              frameCacheHit,
              hasBakedFrame,
              vmOnMain,
              vmAfterFrame,
              prewarm,
              app,
              stage,
              stress,
              requireHit,
              processAlive,
              tapMs,
              evidence,
            };
            results.push(row);
            console.log(
              `  ${s.id} ${cache ? 'primed' : 'cleared'} #${run + 1}, frame-cache hit ${frameCacheHit}, Displayed +${displayedMs} ms, blank ${r.blankFrames} | app: ${app}`,
            );
            await sh('input keyevent KEYCODE_BACK');
          }
        }
      }
    } finally {
      const report = JSON.stringify(results, null, 2);
      writeFileSync(join(evidenceDir, 'report.json'), report);
      writeFileSync(join(artifacts, 'tap-first-frame.json'), report);
      await sh(`am force-stop ${PKG}`);
      await sh('am start -a android.intent.action.MAIN -c android.intent.category.HOME');
    }
    for (const r of results) {
      const what = `${r.screen} ${r.cache ? 'primed' : 'cleared'} #${r.run + 1}`;
      expect(r.contentMs, `${what}: the content frame was seen`).not.toBeNull();
      expect(r.blankFrames, `${what}: blank frames before the content`).toBe(0);
      expect(r.processAlive, `${what}: the app survived the launch`).toBe(true);
      expect(r.vmOnMain, `${what}: Hermes was created on the main Looper`).toBe(true);
      if (r.hasBakedFrame || r.frameCacheHit) {
        expect(r.vmAfterFrame, `${what}: the first frame committed before Hermes started`).toBe(true);
      }
      if (r.requireHit) expect(r.frameCacheHit, `${what}: runtime reported a frame-cache hit`).toBe(true);
      if (!r.cache) expect(r.frameCacheHit, `${what}: the frame cache was cleared`).toBe(false);
      if (r.stress) {
        expect(r.adoptedMs, `${what}: the runtime adopted the first frame`).not.toBeNull();
        expect(r.stage?.firstStage?.tileCells, `${what}: tiles across the first completely visible stage`).toBe(16);
        expect(r.stage?.tileFreeFrames, `${what}: frames with an empty stage`).toBe(0);
      }
      // Time: the OS's own figure. The frames' arrival times carry the screenrecord / USB pipeline's
      // delay (the press highlight, a frame after the tap on the device, arrives 300-450 ms after
      // the injection here), so they only order frames and count blank ones.
      expect(r.displayedMs, `${what}: ActivityTaskManager reported Displayed`).not.toBeNull();
      expect(
        r.displayedMs,
        `${what}: Displayed (ActivityTaskManager) within ${BUDGET} ms of the intent`,
      ).toBeLessThanOrEqual(BUDGET);
    }
  },
);
