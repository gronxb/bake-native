import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'e2e';
import { analyzeFirstFrame } from '@bake-native/testing/first-frame';
import { STALE_ROWS } from './stale-fixture.ts';
import { type BundleFiles, type OpenReport, assertOpen, assertOtherCode } from './stale-proof.ts';

// An update that replaced app.hbc and not the rest (stale-fixture.ts, built by each target's
// build: first-frame/build.ts on iOS):
//   `stale`      build B's app.hbc (opens on Stats) and manifest.json, build A's frame.baked (Starter)
//   `stale-hbc`  build A's bundle (manifest.json, app.css, frame.baked) with only its code
//                (app.hbc and chunks/) replaced by B's
// The first screen checks the pair before it shows a snapshot: A's screen must never appear. From the tap,
// the device's recording must show only B's screen once anything shows (no frame of another screen before it).
//   1. `stale`: the bundle's frame.baked of build A is refused in every open
//   2. `stale` again: every open, the first and the ones after it, also has no blank frame
//   3. `stale-hbc`: the same with only the code replaced
//   4. build A itself: the same frame.baked is adopted beside its own app.hbc
// The recording cannot tell a refused snapshot from a missing or broken one, so each open also asks the
// app's report (`-BakeE2EReport 1`) and the installed files (stale-proof.ts): the root read a whole
// frame.baked of build A and did not use it.
// There is no frame cache (docs/design/first-screen-locales/native-hosts.md), so B mounts from JS each time.

const REPEAT = Number(process.env.FIRST_FRAME_REPEAT ?? 5);
/** FIRST_FRAME_PAIRING=off: the pair checked at adoption only (before numbers): only records. */
const PAIRING_OFF = process.env.FIRST_FRAME_PAIRING === 'off';
const OUT = process.env.FIRST_FRAME_OUT ?? '.e2e/first-frame';
const ROWS = { app: 'Starter app', stale: STALE_ROWS.stale.title, 'stale-hbc': STALE_ROWS['stale-hbc'].title };
type Bundle = keyof typeof ROWS;
/** The brownfield catalogs (examples/ios-brownfield, examples/android-brownfield). */
const BUNDLE: Record<string, string> = {
  ios: 'com.bakenative.examples.brownfield',
  android: 'com.bakenative.examples.brownfield',
};
function launchArguments(platform: string): string[] {
  const flags: [string, string][] = [
    ['BakeE2ETab', 'octane'],
    ['BakeE2ENoTransitions', '1'],
    ['BakeE2EReport', '1'],
    ...(PAIRING_OFF ? [['BakeSnapshotPairing', 'off'] as [string, string]] : []),
  ];
  return platform === 'ios' ? flags.flatMap(([k, v]) => [`-${k}`, v]) : flags.flatMap(([k, v]) => ['-e', k, v]);
}

type Ctx = { app: any; screen: any; device: any; platform: string };

const container = (device: any, kind: 'app' | 'data') =>
  execFileSync('xcrun', ['simctl', 'get_app_container', device.unstable_raw.deviceId, BUNDLE.ios, kind], {
    encoding: 'utf8',
  }).trim();

const reportPath = (device: any) => join(container(device, 'data'), 'Documents/bake-e2e.json');

async function openReport(device: any): Promise<OpenReport> {
  const path = reportPath(device);
  await expect.poll(() => existsSync(path), { message: 'the app wrote no report of this open' }).toBe(true);
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** The files of an installed bundle, as the root reads them. */
function installed(device: any, bundle: Bundle): BundleFiles {
  const read = (file: string) => readFileSync(join(container(device, 'app'), 'OctaneBundle', bundle, file));
  return { frame: read('frame.baked'), hbc: read('app.hbc') };
}

/** Relaunch with no report of an open before, and find `row` in the catalog. */
async function openCatalog({ screen, device, platform }: Ctx, row: string) {
  // The Android app has no stale rows (first-frame/build.ts adds them on iOS).
  if (platform === 'android') throw new Error('stale snapshot: Android is not supported yet (#665)');
  rmSync(reportPath(device), { force: true });
  await device.openApp(BUNDLE[platform] ?? BUNDLE.ios, {
    relaunch: true,
    launchArguments: launchArguments(platform),
  });
  const cell = screen.getByText(row);
  // The stale rows are near the end of the catalog: 9 screens on a folded iPhone Duo.
  for (let k = 0; k < 24 && !(await cell.isVisible()); k++) await screen.swipe({ direction: 'down' });
  return cell;
}

/** Open `bundle`'s row from the catalog while recording, analyze the recording. */
async function recordOpen(ctx: Ctx, bundle: Bundle, dir: string, name: string) {
  const { app, device } = ctx;
  const cell = await openCatalog(ctx, ROWS[bundle]);
  await new Promise((r) => setTimeout(r, 1000));
  await app.startRecording({ name });
  await new Promise((r) => setTimeout(r, 600));
  await cell.tap();
  await new Promise((r) => setTimeout(r, 3000));
  const [video] = await app.stopRecording();
  if (!('path' in video)) throw new Error('needs a local recording');
  const kept = join(dir, `${name}.mp4`);
  copyFileSync(video.path, kept);
  return { name, video: kept, report: await openReport(device), ...analyzeFirstFrame(kept, { afterMs: 400 }) };
}

function outDir(platform: string, name: string) {
  const dir = join(OUT, platform, PAIRING_OFF ? `${name}-pairing-off` : name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Each open read the snapshot of build A and refused it, and the code beside it is the only reason. */
function assertRefused({ device }: Ctx, bundle: Bundle, runs: Array<{ name: string; report: OpenReport }>) {
  for (const r of runs) assertOpen(r.name, r.report, bundle, 'mounted');
  assertOtherCode(bundle, installed(device, bundle), installed(device, 'app'));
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
    for (let i = 0; i < REPEAT; i++) runs.push(await recordOpen(ctx, 'stale', dir, `stale-${i + 1}`));
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify({ platform: ctx.platform, pairing: PAIRING_OFF ? 'off' : 'on', runs }, null, 2),
    );
    console.log(
      `${ctx.platform} stale snapshot, pairing ${PAIRING_OFF ? 'off' : 'on'}: runs with another screen first ${runs.filter((r) => r.jumpFrames > 0).length}/${runs.length} [${runs.map((r) => r.jumpFrames).join(' ')}]`,
    );
    if (PAIRING_OFF) return;
    assertOnlyB(runs);
    assertRefused(ctx, 'stale', runs);
  },
);

/** The first open and REPEAT more: each shows only build B's screen, without a blank frame. */
async function opensShowOnlyB(ctx: Ctx, bundle: Bundle, folder: string, what: string) {
  const dir = outDir(ctx.platform, folder);
  const runs = [];
  for (let i = 0; i <= REPEAT; i++) runs.push(await recordOpen(ctx, bundle, dir, `open-${i + 1}`));
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ platform: ctx.platform, runs }, null, 2));
  console.log(
    `${ctx.platform} ${what}: another screen first [${runs.map((r) => r.jumpFrames).join(' ')}], blank frames [${runs.map((r) => r.blankFrames).join(' ')}], tap -> content ms [${runs.map((r) => r.tapToContentMs).join(' ')}]`,
  );
  assertOnlyB(runs);
  assertRefused(ctx, bundle, runs);
  for (const r of runs)
    assert.equal(r.blankFrames, 0, `${r.name}: ${r.blankFrames} blank frames before the first screen (${r.video})`);
}

test(
  "after a stale frame.baked, every open draws the new app.hbc's first screen without a blank frame",
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    if (PAIRING_OFF) return;
    await opensShowOnlyB({ app, screen, device, platform }, 'stale', 'stale-opens', 'stale frame.baked');
  },
);

test(
  "only app.hbc replaced: every open draws the new build's first screen, never the old one's or a blank frame",
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    if (PAIRING_OFF) return;
    await opensShowOnlyB({ app, screen, device, platform }, 'stale-hbc', 'stale-hbc', 'only app.hbc replaced');
  },
);

test(
  'the same frame.baked is adopted beside its own app.hbc',
  { platforms: ['ios', 'android'] },
  async ({ app, screen, device, platform }) => {
    if (PAIRING_OFF) return;
    const ctx: Ctx = { app, screen, device, platform };
    await (await openCatalog(ctx, ROWS.app)).tap();
    assertOpen('build A', await openReport(device), 'app', 'adopted');
  },
);
