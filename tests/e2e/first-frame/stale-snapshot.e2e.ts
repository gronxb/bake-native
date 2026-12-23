import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'e2e';
import { analyzeFirstFrame } from '@bake-native/testing/first-frame';
import { bakedHbcHash, hbcIdentity } from '../../../packages/cli/src/bundle-files.ts';
import { runFault } from './run-fault.ts';
import { STALE_ROWS } from './stale-fixture.ts';

// An update that replaced app.hbc and not the rest (stale-fixture.ts, built by each target's
// build: first-frame/build.ts on iOS):
//   `stale`      build B's app.hbc (opens on Stats) and manifest.json, build A's frame.baked (Starter)
//   `stale-hbc`  build A's bundle (manifest.json, app.css, frame.baked) with only its code
//                (app.hbc and chunks/) replaced by B's: its frame cache key (manifest.json's app.hbc sha) is A's, the one `app` uses
// The first screen checks the pair before it shows a snapshot, whether frame.baked or a cached
// frame: A's screen must never appear. From the tap, the device's recording must show only B's
// screen once anything shows (no frame of another screen before it).
//   1. no frame cache (-BakeE2EClearFrames 1): the bundle's stale frame.baked is the only snapshot
//   2. the opens after: the frame cache stored after B mounted draws the first screen at once
//      (a cached frame of B's app.hbc, touched by each hit: BakeNativeFrameCache.frame; no blank
//      frame, where the mount had some)
//   3. `stale-hbc`: its frame cache key is A's (A's manifest.json); A's frame.baked is refused, B
//      mounts and stores its frame under that key, which the next opens draw at once
// A cached frame goes through the same pair check as frame.baked (core_document.rs `first_screen`:
// every snapshot, wherever it comes from); `app` never stores one here (its frame.baked is good).

const REPEAT = Number(process.env.FIRST_FRAME_REPEAT ?? 5);
/** FIRST_FRAME_PAIRING=off: the pair checked at adoption only (before numbers): only records. */
const PAIRING_OFF = process.env.FIRST_FRAME_PAIRING === 'off';
const OUT = process.env.FIRST_FRAME_OUT ?? '.e2e/first-frame';
const ROWS = { stale: STALE_ROWS.stale.title, 'stale-hbc': STALE_ROWS['stale-hbc'].title };
/** The brownfield catalogs (examples/ios-brownfield, examples/android-brownfield). */
const BUNDLE: Record<string, string> = {
  ios: 'com.bakenative.examples.brownfield',
  android: 'com.bakenative.examples.brownfield',
};
const here = dirname(fileURLToPath(import.meta.url));
/** Build B's app.hbc as bundled (iOS: first-frame/build.ts). */
const B_HBC = join(here, '../../../examples/ios-brownfield/App/OctaneBundle/stale/app.hbc');

function launchArguments(platform: string, clearFrames: boolean): string[] {
  const flags: [string, string][] = [
    ['BakeE2ENoTransitions', '1'],
    ...(clearFrames ? [['BakeE2EClearFrames', '1'] as [string, string]] : []),
    ...(PAIRING_OFF ? [['BakeSnapshotPairing', 'off'] as [string, string]] : []),
  ];
  return platform === 'ios' ? flags.flatMap(([k, v]) => [`-${k}`, v]) : flags.flatMap(([k, v]) => ['-e', k, v]);
}

/** iOS: the frame cache files (name -> [mtime ms, the hbcHash in the header]). */
function cachedFrames(platform: string): Map<string, [number, bigint | null]> {
  const out = new Map<string, [number, bigint | null]>();
  if (platform !== 'ios') return out;
  const udid = process.env.E2E_IOS_DEVICE;
  if (!udid) return out;
  const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, BUNDLE.ios, 'data'], {
    encoding: 'utf8',
  }).trim();
  const dir = join(data, 'Library/Caches/BakeNative/Frames');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.baked'))) {
    out.set(f, [statSync(join(dir, f)).mtimeMs, bakedHbcHash(readFileSync(join(dir, f)))]);
  }
  return out;
}

type Ctx = { app: any; screen: any; device: any; platform: string };

/** Relaunch, open `row` from the catalog while recording, analyze the recording. */
async function recordOpen(
  { app, screen, device, platform }: Ctx,
  row: string,
  dir: string,
  name: string,
  clearFrames: boolean,
) {
  await device.openApp(BUNDLE[platform] ?? BUNDLE.ios, {
    relaunch: true,
    launchArguments: launchArguments(platform, clearFrames),
  });
  const cell = screen.getByText(row);
  // The stale rows are near the end of the catalog: 9 screens on a folded iPhone Duo.
  for (let k = 0; k < 24 && !(await cell.isVisible()); k++) await screen.swipe({ direction: 'down' });
  await new Promise((r) => setTimeout(r, 1000));
  await app.startRecording({ name });
  await new Promise((r) => setTimeout(r, 600));
  await cell.tap();
  await new Promise((r) => setTimeout(r, 3000));
  const [video] = await app.stopRecording();
  if (!('path' in video)) throw new Error('needs a local recording');
  const kept = join(dir, `${name}.mp4`);
  copyFileSync(video.path, kept);
  const r = analyzeFirstFrame(kept, { afterMs: 400 });
  // Only the frames are judged here. Without a visible tap (Android) there is no time.
  return { name, video: kept, ...r, tapToContentMs: runFault(r) ? null : r.tapToContentMs };
}

function outDir(platform: string, name: string) {
  const dir = join(OUT, platform, PAIRING_OFF ? `${name}-pairing-off` : name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function assertOnlyB(runs: Array<{ name: string; video: string; contentFrame: number; jumpFrames: number }>) {
  for (const r of runs) {
    assert.ok(r.contentFrame >= 0, `${r.name}: no screen in ${r.video}`);
    assert.equal(
      r.jumpFrames,
      0,
      `${r.name}: ${r.jumpFrames} frames of another screen before the app's own (${r.video})`,
    );
  }
}

test(
  'a snapshot of another app.hbc is never shown',
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    const ctx: Ctx = { app, screen, device, platform };
    const dir = outDir(ctx.platform, 'stale-snapshot');
    const runs = [];
    for (let i = 0; i < REPEAT; i++) runs.push(await recordOpen(ctx, ROWS.stale, dir, `stale-${i + 1}`, true));
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify({ platform: ctx.platform, pairing: PAIRING_OFF ? 'off' : 'on', runs }, null, 2),
    );
    console.log(
      `${ctx.platform} stale snapshot, pairing ${PAIRING_OFF ? 'off' : 'on'}: runs with another screen first ${runs.filter((r) => r.jumpFrames > 0).length}/${runs.length} [${runs.map((r) => r.jumpFrames).join(' ')}]`,
    );
    if (PAIRING_OFF) return;
    assertOnlyB(runs);
  },
);

test(
  'after a stale frame.baked, the frame cache of the new app.hbc draws the first screen',
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    const ctx: Ctx = { app, screen, device, platform };
    if (PAIRING_OFF) return;
    const dir = outDir(ctx.platform, 'stale-then-cached');
    // The first open: the stale frame.baked refused, B mounts from JS and stores its first commit.
    const first = await recordOpen(ctx, ROWS.stale, dir, 'mount', true);
    const stored = cachedFrames(ctx.platform);
    const runs = [];
    for (let i = 0; i < REPEAT; i++) runs.push(await recordOpen(ctx, ROWS.stale, dir, `cached-${i + 1}`, false));
    const after = cachedFrames(ctx.platform);
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify(
        {
          platform: ctx.platform,
          first,
          runs,
          stored: [...stored].map(([f, [, h]]) => [f, h?.toString(16)]),
          after: [...after].map(([f, [, h]]) => [f, h?.toString(16)]),
        },
        null,
        2,
      ),
    );
    console.log(
      `${ctx.platform} stale frame.baked, then cached: blank frames [${runs.map((r) => r.blankFrames).join(' ')}], tap -> content ms [${runs.map((r) => r.tapToContentMs).join(' ')}]`,
    );
    assertOnlyB([first, ...runs]);
    for (const r of runs)
      assert.equal(
        r.blankFrames,
        0,
        `${r.name}: ${r.blankFrames} blank frames: the cached frame did not draw the first screen (${r.video})`,
      );
    if (ctx.platform === 'ios') {
      const b = hbcIdentity(B_HBC);
      const ofB = [...stored].filter(([, [, h]]) => h === b);
      assert.ok(
        ofB.length > 0,
        `no cached frame of the new app.hbc (${b.toString(16)}) after it mounted: ${JSON.stringify([...stored].map(([f, [, h]]) => [f, h?.toString(16)]))}`,
      );
      // A hit touches its file (LRU, utimes) and stores nothing new; the file still holds B's frame.
      for (const [f, [mtime]] of ofB) {
        assert.equal(after.get(f)?.[1], b, `${f} no longer holds the new app.hbc's frame`);
        assert.ok((after.get(f)?.[0] ?? 0) > mtime, `${f} was not touched: the opens after did not hit it`);
      }
    }
  },
);

test(
  "only app.hbc replaced: the old build's first screen is not shown, the new one's cached frame is",
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    const ctx: Ctx = { app, screen, device, platform };
    if (PAIRING_OFF) return;
    const dir = outDir(ctx.platform, 'stale-hbc');
    const first = await recordOpen(ctx, ROWS['stale-hbc'], dir, 'refused', true);
    const runs = [];
    for (let i = 0; i < REPEAT; i++) runs.push(await recordOpen(ctx, ROWS['stale-hbc'], dir, `cached-${i + 1}`, false));
    const after = cachedFrames(ctx.platform);
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify(
        { platform: ctx.platform, first, runs, after: [...after].map(([f, [, h]]) => [f, h?.toString(16)]) },
        null,
        2,
      ),
    );
    console.log(
      `${ctx.platform} only app.hbc replaced: another screen first [${[first, ...runs].map((r) => r.jumpFrames).join(' ')}], blank frames after [${runs.map((r) => r.blankFrames).join(' ')}]`,
    );
    assertOnlyB([first, ...runs]);
    for (const r of runs)
      assert.equal(
        r.blankFrames,
        0,
        `${r.name}: ${r.blankFrames} blank frames: the new app.hbc's cached frame did not draw the first screen (${r.video})`,
      );
    if (ctx.platform === 'ios') {
      const b = hbcIdentity(B_HBC);
      assert.ok(
        [...after].some(([, [, h]]) => h === b),
        'no cached frame of the new app.hbc after it mounted',
      );
    }
  },
);
