#!/usr/bin/env node
// The built-in <video> on iOS (examples/video in examples/ios-brownfield, AVPlayerLayer behind it): the
// same checks as tests/e2e/video/web.test.ts and tools/bake-mac (bake-mac-video), driven with
// agent-device on an existing booted simulator.
//
//   E2E_IOS_DEVICE=<udid> E2E_IOS_SESSION=<name> node tests/e2e/video/ios.ts
//   VIDEO_SKIP_INSTALL=1   reuse the installed app
//
//   VIDEO_ONLY=bundle|file:|https  one of the launches
//
// Build first: BAKE_FRAME=1 examples/ios-brownfield/build-octane.sh, then xcodebuild into
// tests/e2e/.out/ios-build (tests/e2e/ios-build.ts does both). The clip is examples/video's
// 12 s, 160x120 H.264 clip (long enough that pause is checked mid-clip): bundled
// (`-BakeVideoSrc asset`, the bundle's assets/), copied into the app's Documents (a file: URL),
// and an https: stream. Checks: loadedmetadata (size, duration), play() / pause() resolve, the
// position moves and then stands still while paused, currentTime = 1, timeupdate at most every
// 250 ms as JS receives it, the toggle plays to the end, and the event order
// loadedmetadata play pause play pause ended. Ends by uninstalling the app and closing the session.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentDeviceCommand } from '../agent-device-runner.ts';
import { iosAppPath } from '../ios-configuration.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const udid = process.env.E2E_IOS_DEVICE;
if (!udid) throw new Error('E2E_IOS_DEVICE is not set (a booted simulator; this test never picks one)');
const session = process.env.E2E_IOS_SESSION || `e2e-ios-${udid}`;
const BUNDLE = 'com.bakenative.examples.brownfield';
const app = iosAppPath(join(repo, 'tests/e2e/.out/ios-build'));
const REMOTE = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4';

const ad = (...args) => {
  const [command, ...lead] = agentDeviceCommand();
  const r = spawnSync(command, [...lead, ...args, '--session', session, '--udid', udid, '--platform', 'ios'], {
    encoding: 'utf8',
  });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
};
const failures = [];
const ok = (s) => console.log(`ok   ${s}`);
const fail = (s) => {
  failures.push(s);
  console.log(`FAIL ${s}`);
};

/** The labels on screen (accessibility tree). */
function labels() {
  const r = ad('snapshot', '--json');
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
    const out = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      for (const k of ['label', 'value', 'name', 'text']) if (typeof n[k] === 'string' && n[k]) out.push(n[k]);
      for (const v of Object.values(n)) if (Array.isArray(v) || (v && typeof v === 'object')) walk(v);
    };
    walk(j);
    return out;
  } catch {
    return [];
  }
}
function waitFor(what, pred, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < end) {
    last = labels();
    const hit = last.find(pred);
    if (hit) {
      ok(`${what}: ${hit}`);
      return hit;
    }
  }
  fail(`${what}: never (${last.filter((l) => / s$| ok|updates|×|ended|failed|error/.test(l)).join(' | ')})`);
  return null;
}
const click = (label) => {
  const r = ad('click', `label="${label}"`);
  if (!r.ok) fail(`click ${label}: ${r.out.trim().split('\n').pop()}`);
};

/** The example's event line (media events in arrival order, repeated timeupdates once). */
const eventLine = () => labels().find((l) => l.startsWith('loadedmetadata')) ?? '';
/** The event line without timeupdate. */
const discrete = () =>
  eventLine()
    .split(' ')
    .filter((e) => e && e !== 'timeupdate');
/** The time JS shows ("1.23 s"), as a number. */
const shownTime = () => {
  const l = labels().find((x) => /^\d+\.\d\d s$/.test(x));
  return l ? parseFloat(l) : NaN;
};

function open(src, extra) {
  const opened = ad(
    'open',
    BUNDLE,
    '--relaunch',
    '--launch-args',
    '-BakeE2EOpen',
    '--launch-args',
    'video',
    '--launch-args',
    '-BakeVideoSrc',
    '--launch-args',
    src,
    ...extra,
  );
  if (!opened.ok) throw new Error(`open: ${opened.out}`);
}

/** The full checks on the 12 s clip (`src`: `asset` = the bundled clip, or a file: URL). */
function run(src, extra) {
  open(src, extra);
  waitFor('loadedmetadata (videoWidth × videoHeight, duration)', (l) => l === '160×120, 12.0 s', 20_000);
  click('play()');
  waitFor('play() resolved', (l) => l === 'play ok');
  waitFor('the time moves past 1 s', (l) => /^\d+\.\d\d s$/.test(l) && parseFloat(l) >= 1);
  click('pause()');
  waitFor('pause() resolved', (l) => l === 'pause ok');
  waitFor('pause reached JS', (l) => l.startsWith('loadedmetadata') && discrete().at(-1) === 'pause');
  const updates = waitFor('updates line', (l) => l.startsWith('updates '));
  if (updates) {
    const [n, min] = updates.match(/\d+/g).map(Number);
    if (n >= 2 && min >= 240) ok(`timeupdate at most every 250 ms (JS): ${updates}`);
    else fail(`timeupdate at most every 250 ms: ${updates}`);
  }
  // Paused mid-clip (12 s, far from the end): the position must stand still, not run on.
  const t1 = shownTime();
  spawnSync('sleep', ['1.5']);
  const t2 = shownTime();
  if (t1 > 0 && t1 < 10 && t1 === t2) ok(`paused at ${t1} s and the position stays`);
  else fail(`paused, yet the time moved ${t1} -> ${t2}`);
  if (!eventLine().includes('ended')) ok('no ended while paused');
  else fail(`ended while paused: ${eventLine()}`);
  click('currentTime = 1');
  waitFor('currentTime = 1 set', (l) => l === 'seek ok');
  waitFor('JS shows 1.00 s', (l) => l === '1.00 s');
  click('Play');
  waitFor('play again', (l) => l.startsWith('loadedmetadata') && discrete().at(-1) === 'play');
  // 11 s of clip left.
  waitFor('ended', (l) => l === 'ended', 25_000);
  waitFor('paused again (the toggle shows Play)', (l) => l === 'Play');
  const order = discrete().join(' ');
  if (order === 'loadedmetadata play pause play pause ended') ok(`event order: ${eventLine()}`);
  else fail(`event order: ${eventLine()} (want loadedmetadata play pause play pause ended, timeupdates aside)`);
  const end = shownTime();
  if (Math.abs(end - 12) < 0.3) ok(`the last timeupdate is at the end (${end} s)`);
  else fail(`the time at ended is ${end} s`);
  // The app's launch state (examples/ios-brownfield, E2E): which first screen it took.
  try {
    const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, BUNDLE, 'data'], {
      encoding: 'utf8',
    }).trim();
    const state = JSON.parse(readFileSync(join(data, 'Documents/bake-e2e.json'), 'utf8'));
    if (extra.length) {
      if (state.prewarm) ok(`the launch took the prewarm (${state.prewarm})`);
      else fail(`no prewarm outcome in the launch state (phase ${state.phase})`);
    }
    if (state.nativeAttached === 1) ok('one platform view attached');
    else fail(`nativeAttached ${state.nativeAttached}`);
  } catch (e) {
    fail(`launch state: ${e.message}`);
  }
}

/** An https: source streams (AVPlayer over the network): metadata, play, pause. */
function runRemote() {
  open(REMOTE, []);
  waitFor('loadedmetadata over https', (l) => /^\d+×\d+, \d+\.\d s$/.test(l), 45_000);
  click('play()');
  waitFor('play() resolved', (l) => l === 'play ok');
  waitFor('the time moves', (l) => /^\d+\.\d\d s$/.test(l) && parseFloat(l) >= 0.5, 20_000);
  click('pause()');
  waitFor('pause reached JS', (l) => l.startsWith('loadedmetadata') && discrete().at(-1) === 'pause');
  const order = discrete().join(' ');
  if (order === 'loadedmetadata play pause') ok(`https event order: ${eventLine()}`);
  else fail(`https event order: ${eventLine()}`);
}

const work = mkdtempSync(join(tmpdir(), 'bake-video-ios-'));
try {
  if (!process.env.VIDEO_SKIP_INSTALL) {
    if (!existsSync(app)) throw new Error(`${app} is missing: build the brownfield app first`);
    execFileSync('xcrun', ['simctl', 'install', udid, app]);
  }
  // The same 12 s clip as the bundled one, in the app's Documents (a file: source).
  const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, BUNDLE, 'data'], {
    encoding: 'utf8',
  }).trim();
  execFileSync('mkdir', ['-p', join(data, 'Documents')]);
  execFileSync('cp', [join(repo, 'examples/video/src/clip.mp4'), join(data, 'Documents/clip.mp4')]);
  const file = `file://${join(data, 'Documents/clip.mp4')}`;

  // The bundled clip (asset://), then a file: one on a prewarmed launch (`-BakeE2EPrewarm auto`:
  // the first screen prepared without JS before the screen opens; view events must still reach
  // JS), then an https: stream.
  const only = process.env.VIDEO_ONLY;
  for (const [label, src, extra] of [
    ['bundle asset, plain launch', 'asset', []],
    ['file:, prewarmed launch', file, ['--launch-args', '-BakeE2EPrewarm', '--launch-args', 'auto']],
  ]) {
    if (only && !label.startsWith(only)) continue;
    console.log(`---- ${label}`);
    run(src, extra);
  }
  if (!only || only === 'https') {
    console.log('---- https:');
    runRemote();
  }
} finally {
  ad('close');
  // agent-device's close keeps the XCUITest runner warm, holding the simulator: stop it.
  spawnSync(
    process.execPath,
    [join(repo, 'tests/e2e/agent-device-runner.ts'), 'cleanup', '--session', session, '--udid', udid],
    { stdio: 'inherit' },
  );
  spawnSync('xcrun', ['simctl', 'uninstall', udid, BUNDLE]);
  rmSync(work, { recursive: true, force: true });
}
console.log(failures.length ? `video ios: ${failures.length} failure(s)` : 'video ios: ok');
process.exit(failures.length ? 1 : 0);
