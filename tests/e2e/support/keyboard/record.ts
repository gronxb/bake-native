import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { type Adb, createAdb } from '@bake-native/testing/adb';
import { resolveCloudBinary } from '@bake-native/testing/providers';
import type { Device } from '@e2e-dev/mobile';
import { withAnimationScales } from '../animation-scale.ts';
import { adbShell } from '../device-motion.ts';
import { parseRawFrames } from '../raw-frames.ts';
import { frameTimes } from './pace.ts';
import { FRAME_WIDTH } from './track.ts';

/** Waits up to 5 s on the device until `test` holds; then runs `failed`. */
const waitFor = (test: string, failed: string) =>
  `n=0; until ${test}; do n=$((n+1)); if [ $n -gt 50 ]; then ${failed}; exit 1; fi; sleep 0.1; done`;

/** Ends a recording that nobody stopped. Longer than any action here, shorter than the 120 s a test may take. */
const RECORDING_LIMIT_S = 60;

/**
 * Logs the time and the size of the film ($2) while the recording ($1) runs, and stops it at the limit ($3).
 * Then it also removes the film, so that a recording cut short fails to load and is not measured.
 * It counts seconds, not rounds: a slow device takes much longer for the same number of rounds.
 */
const LOG_SIZES =
  'while kill -0 $1; do if [ $SECONDS -ge $3 ]; then kill -1 $1; rm -f $2; break; fi; ' +
  's=$(stat -c %s $2); echo "$EPOCHREALTIME $s"; sleep 0.01; done';

/**
 * Records raw frames to `path` while `action` runs. Only Android 9 (API 28) needs this: the encoder of its emulator
 * fails ("Encoder failed (err=-38)"), and raw frames use none. Later releases keep the encoder. The frames go to a
 * file on the device first, so a slow connection drops none.
 */
async function recordRawFrames<T>(adb: Adb, path: string, action: () => Promise<T>) {
  const size = [...(await adb.shell('wm size')).matchAll(/(\d+)x(\d+)/g)].at(-1);
  if (!size) throw new Error('`wm size` does not print the size of the display');
  const height = 2 * Math.round((FRAME_WIDTH * Number(size[2])) / Number(size[1]) / 2);
  const film = `/data/local/tmp/${basename(path)}`;
  const log = `${film}.log`;
  const errors = `${film}.err`;
  // In this mode screenrecord knows no time limit and stops on a signal. LOG_SIZES runs in a shell of its own: on
  // Android 9 a `( … ) &` keeps the sockets of `adb shell` open, and the call returns only when the loop ends.
  const start = [
    `screenrecord --output-format=frames --size ${FRAME_WIDTH}x${height} ${film} ` +
      `</dev/null >/dev/null 2>${errors} & p=$!`,
    `sh -c '${LOG_SIZES}' log-sizes $p ${film} ${RECORDING_LIMIT_S} </dev/null >${log} 2>/dev/null & ` +
      waitFor(`[ -s ${film} ]`, `kill -1 $p; echo no frame: >&2; cat ${errors} >&2`),
    'echo $p',
  ].join('; ');
  try {
    const pid = await adb.shell(start);
    let result: T;
    try {
      result = await action();
    } finally {
      const stopped = waitFor(`! kill -0 ${pid} 2>/dev/null`, 'echo screenrecord does not stop >&2');
      await adb.shell(`kill -1 ${pid}; ${stopped}`);
    }
    await adb.raw(['pull', film, path]);
    const frames = parseRawFrames(readFileSync(path));
    return { result, raw: { frames, times: frameTimes(frames, await adb.shell(`cat ${log}`)) } };
  } finally {
    await adb.shell(`rm -f ${film} ${log} ${errors}`);
  }
}

/** `scale`: how much slower Android's animations ran in the recording. `raw`: the frames, where `path` is no video. */
export async function recordKeyboard<T>(device: Device, action: () => Promise<T>) {
  const { client, platform } = device.unstable_raw;
  const dir = process.env.AGENT_TMP ?? tmpdir();
  const name = join(dir, `keyboard-${randomUUID()}`);
  const capture = async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return action();
  };

  // Emulator screenrecord can deliver only a few frames over a normal IME animation.
  // The control layer checks that this adb device is the attached session's own.
  const { E2E_ANDROID_SERIAL: serial, E2E_ADB_SERVER_SOCKET: server } = process.env;
  if (platform === 'android' && serial && server && !serial.includes(',')) {
    const adb = createAdb({ serial, server });
    return withAnimationScales(adbShell(serial, server), { animator: 4 }, async () => {
      if (Number(await adb.getprop('ro.build.version.sdk')) <= 28) {
        const path = name + '.rgb';
        return { path, ...(await recordRawFrames(adb, path, capture)), scale: 4 };
      }
      const [video, result] = await Promise.all([
        adb.execOut('screenrecord --output-format=h264 --time-limit 8 -'),
        capture(),
      ]);
      const path = name + '.h264';
      writeFileSync(path, video);
      return { path, result, scale: 4, raw: null };
    });
  }

  // The attached-session proxy does not serve the SDK's artifact download endpoint.
  // Run record stop in the output directory so the remote export lands beside its telemetry.
  const path = name + '.mp4';
  const sessions = process.env[`E2E_${platform.toUpperCase()}_CLOUD_SESSIONS`]?.split(',');
  const slot = Number(device.unstable_raw.session.split('-').at(-1));
  const session = sessions?.length === 1 ? sessions[0] : sessions?.[slot];
  const record = async (action: 'start' | 'stop') => {
    if (!session)
      return client.recording.record({ action, path: action === 'start' ? path : undefined, hideTouches: true });
    execFileSync(
      resolveCloudBinary(undefined, process.env),
      ['record', action, ...(action === 'start' ? [path] : []), '--hide-touches', '--session', session],
      { cwd: dir, timeout: 60000 },
    );
  };
  await record('start');
  try {
    return { path, result: await capture(), scale: 1, raw: null };
  } finally {
    await record('stop');
  }
}
