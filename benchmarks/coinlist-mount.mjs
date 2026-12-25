#!/usr/bin/env node
// A measurement, not for `main`: how long the first screen of the benchmark CoinList (React) takes on Android, from
// the stamps that the host writes to logcat. Release build, a new process for each start, from its snapshot.
//
// It ends at the first draw, before the app's own code starts, so the chunks of the bundle are not needed.
//
//   node benchmarks/coinlist-mount.mjs bundle <width>x<height>    the snapshot, for the size of the device in dp
//   node benchmarks/coinlist-mount.mjs apk                        once: the release APK
//   node benchmarks/coinlist-mount.mjs run <serial> [starts=20]
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { prepareCoinData } from './coin-data.ts';
import { REPO } from './fingerprint.ts';

const app = resolve(REPO, 'benchmarks/apps/bake-native/coinlist-react');
const dist = resolve(app, 'dist/android');
const native = resolve(REPO, 'native/android');
const apk = resolve(native, 'bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk');
const PACKAGE = 'com.bakenative.demo';
const DEVICE_DIR = '/data/local/tmp/bake_mount';
const [mode, serial, count = '20'] = process.argv.slice(2);
let lastCreated = 0;

const run = (file, args, cwd) => execFileSync(file, args, { cwd, stdio: 'inherit' });
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

if (mode === 'bundle' && serial) {
  prepareCoinData();
  const cli = resolve(REPO, 'packages/cli/dist/bake.js');
  run(process.execPath, [cli, 'build', '--target', 'android', '--viewport', serial], app);
} else if (mode === 'apk') {
  run('sh', [resolve(native, 'bakenative/build-rust.sh')], REPO);
  run('sh', ['./gradlew', ':bakenative-demo:assembleRelease', '--console=plain'], native);
} else if (mode === 'run' && serial && Number(count) > 0) {
  await measure(Number(count));
} else {
  throw new Error('usage: coinlist-mount.mjs bundle <width>x<height> | apk | run <serial> [starts]');
}

async function measure(starts) {
  for (const file of [apk, `${dist}/app.hbc`, `${dist}/frame.baked`]) {
    if (!existsSync(file)) throw new Error(`there is no ${file}`);
  }
  adb('install', '-r', apk);
  adb('shell', `rm -rf ${DEVICE_DIR} && mkdir -p ${DEVICE_DIR}`);
  for (const file of ['app.hbc', 'frame.baked']) adb('push', `${dist}/${file}`, `${DEVICE_DIR}/${file}`);
  adb('shell', `chmod 755 ${DEVICE_DIR} && chmod 644 ${DEVICE_DIR}/*`);
  const device = adb('shell', 'echo "$(getprop ro.product.model), API $(getprop ro.build.version.sdk)"').trim();
  const rows = [];
  try {
    // The first start is not counted: the system prepares the app after its install.
    for (let round = 0; round <= starts; round++) {
      const row = await start();
      console.log(`MOUNT RAW ${device}, ${round || 'warm-up'}: ${JSON.stringify(row)}`);
      if (round) rows.push(row);
    }
  } finally {
    adb('shell', `am force-stop ${PACKAGE}; rm -rf ${DEVICE_DIR}`);
  }
  for (const key of Object.keys(rows[0])) {
    const values = rows.map((row) => row[key]).sort((a, b) => a - b);
    const at = (part) => values[Math.round((values.length - 1) * part)];
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    console.log(
      `MOUNT ${device}, ${key}: median ${at(0.5)}, mean ${mean.toFixed(2)}, p10 ${at(0.1)}, p90 ${at(0.9)}, n ${values.length}`,
    );
  }
}

async function start() {
  adb('shell', `am force-stop ${PACKAGE}`);
  adb('logcat', '-c');
  await pause(500);
  const extras = `--es bundle ${DEVICE_DIR}/app.hbc --es baked ${DEVICE_DIR}/frame.baked --ez pss false`;
  const answer = adb('shell', `am start -W -n ${PACKAGE}/.BenchActivity ${extras}`);
  let log = '';
  for (let look = 0; look < 100; look++) {
    // Only the newest start: `logcat -c` can leave the lines of an older one.
    log = adb('logcat', '-d', '-v', 'raw', '-s', 'bn:*');
    log = log.slice(Math.max(0, log.lastIndexOf('activityCreate=')));
    if (log.includes('firstDraw=') && !log.startsWith(`activityCreate=${lastCreated}\n`)) break;
    await pause(100);
  }
  const stamp = (name) => {
    const found = log.match(new RegExp(`\\b${name}=([\\d.]+)`));
    if (!found) throw new Error(`no "${name}" in\n${log}`);
    return Number(found[1]);
  };
  const created = stamp('activityCreate');
  if (created === lastCreated) throw new Error(`no new start in\n${log}`);
  lastCreated = created;
  // Without the snapshot there is no first commit before the app's code.
  if (log.includes('bakedUnavailable')) throw new Error(`the snapshot was not used\n${log}`);
  const total = Number(answer.match(/TotalTime: (\d+)/)?.[1]);
  if (!total) throw new Error(`no TotalTime in\n${answer}`);
  return {
    // The system's own time, from the start of the process to the first frame.
    'start to first frame ms': total,
    'activity to first draw ms': stamp('firstDraw') - created,
    'activity to first commit ms': stamp('firstCommit') - created,
    'layout of the first commit ms': stamp('layoutMs'),
    'views of the first commit': stamp('views'),
  };
}
