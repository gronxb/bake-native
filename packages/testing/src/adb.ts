// The adb fixture: what the Android parity5 and flicker tests do on the device that the engine
// protocol has no method for: display overrides (`wm size` / `wm density`), the system font scale,
// bundle pushes into a debug app (`run-as`), broadcasts to the test activity, and captures at
// device pixels (`screencap`). e2e's own screenshots are stored at 1x, so pixel gates read these.
//
// The adb server may be local or on another machine: `server: 'tcp:127.0.0.1:15037'` sets
// ADB_SERVER_SOCKET for every call (the Windows PC's adb server through an SSH tunnel). The client
// must then be the same platform-tools version as that server: a client of another version
// restarts the server it connects to.
//
// Snapshot each setting before the first write. Teardown and stop signals restore that snapshot.
import { execFile } from 'node:child_process';

/** Emulators another project's release gate owns: never driven from here. */
export const RESERVED_ANDROID_SERIALS = Object.freeze(['emulator-5554', 'emulator-5556', 'emulator-5558']);

/** Throws unless `serial` names a device we may drive. */
export function checkAndroidSerial(serial, from = 'serial') {
  if (!serial) throw new Error(`${from} is required: an Android device you booted (nothing here picks or boots one)`);
  if (RESERVED_ANDROID_SERIALS.includes(serial))
    throw new Error(`${serial} is reserved for another project; use another emulator`);
  return serial;
}

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// One stop handler for the process: finish every active device before resending a signal.
const active = new Set<() => Promise<string[]>>();
const signals = ['SIGINT', 'SIGTERM'] as const;
let stopping: Promise<void> | undefined;

function report(errors: string[]) {
  for (const error of errors) console.error('adb restore failed:', error);
}

function unlisten() {
  for (const signal of signals) process.off(signal, onStop);
}

// An enclosing parity worker owns termination while it is listening. Let it identify
// this listener and wait for all devices without exposing a new fixture method.
Object.assign(onStop, { [Symbol.for('bake.testing.adbDrain')]: () => stopping });

async function onStop(signal: NodeJS.Signals) {
  if (stopping) return;
  const terminate = process.listenerCount(signal) === 1;
  stopping = Promise.all(Array.from(active, (reset) => reset())).then((results) => {
    for (const errors of results) report(errors);
  });
  try {
    await stopping;
  } finally {
    stopping = undefined;
  }
  if (terminate) {
    unlisten();
    process.kill(process.pid, signal);
  }
}

function displayOverride(key: 'size' | 'density', text: string) {
  const value = key === 'size' ? '\\d+x\\d+' : '\\d+';
  const match = new RegExp(`^(?:Physical ${key}: ${value}(?:\\r?\\n|$))?(?:Override ${key}: (${value}))?$`).exec(text);
  if (!text || !match) throw new Error(`Cannot read wm ${key}: ${text}`);
  return match[1] ?? 'reset';
}

/**
 * @param {object} options
 * @param {string} options.serial      the device (`adb -s`)
 * @param {string} [options.server]    ADB_SERVER_SOCKET, e.g. tcp:127.0.0.1:15037 (a remote adb server)
 * @param {string} [options.adb]       the adb executable (default `adb` on PATH)
 * @param {Record<string, string|undefined>} [options.env]  base environment (default process.env)
 * @param {number} [options.timeoutMs] per call (default 120 000)
 * @param {Function} [options.exec]    (file, args, opts) => Promise<{ stdout: Buffer, stderr: Buffer }> (tests)
 */
export function createAdb({ serial, server, adb = 'adb', env = process.env, timeoutMs = 120000, exec }: any = {}) {
  checkAndroidSerial(serial, 'createAdb({ serial })');
  const callEnv = { ...env, ...(server ? { ADB_SERVER_SOCKET: server } : {}) };
  const spawn =
    exec ??
    ((file, args, opts) =>
      new Promise((resolve, reject) => {
        execFile(file, args, { ...opts, encoding: 'buffer', maxBuffer: 256 << 20 }, (error, stdout, stderr) => {
          if (error) {
            error.message = `${file} ${args.join(' ')}: ${String(stderr || error.message)
              .trim()
              .split('\n')
              .slice(-3)
              .join(' | ')}`;
            reject(error);
          } else resolve({ stdout, stderr });
        });
      }));

  /** `adb -s <serial> <args>`; stdout as a Buffer. `timeoutMs`: this call's limit. */
  const raw = async (args, { timeoutMs: limit = timeoutMs } = {}) =>
    (await spawn(adb, ['-s', serial, ...args], { env: callEnv, timeout: limit })).stdout;
  /** `adb shell <cmd>`; stdout as trimmed text. */
  const shell = async (cmd: any, opts?: any) => (await raw(['shell', cmd], opts)).toString('utf8').trim();

  // Restore after any in-flight writes, even when a signal arrives inside display().
  let pending: Promise<unknown> = Promise.resolve();
  function enqueue<T>(run: () => Promise<T>) {
    // A failed write still has to be followed by its cleanup.
    const result = pending.then(run, run);
    pending = result;
    return result;
  }

  const originals = new Map<string, string>();
  let changing = 0;
  function releaseIfIdle() {
    if (!changing && !originals.size && active.delete(reset) && !active.size) unlisten();
  }

  // Include pending reads in the stop handler's snapshot. A stop drains queued work,
  // but only a write that already started may finish before restoration.
  function change(run: () => Promise<void>) {
    if (stopping) return Promise.resolve();
    if (!active.size) for (const signal of signals) process.prependListener(signal, onStop);
    active.add(reset);
    changing++;
    return enqueue(async () => {
      try {
        if (!stopping) await run();
      } finally {
        changing--;
        releaseIfIdle();
      }
    });
  }

  /** Never throw from teardown. Retain failed commands for the next reset. */
  function reset() {
    return enqueue(async () => {
      const errors: string[] = [];
      for (const [key, command] of originals) {
        try {
          await shell(command);
          originals.delete(key);
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
      releaseIfIdle();
      return errors;
    });
  }

  async function changeDisplay(key: 'size' | 'density', value: string) {
    if (!originals.has(key)) {
      const previous = displayOverride(key, await shell(`wm ${key}`));
      if (stopping) return;
      originals.set(key, `wm ${key} ${previous}`);
    }
    await shell(`wm ${key} ${value}`);
  }

  const api = {
    serial,
    server: server ?? null,
    raw,
    shell,
    /** `adb exec-out <cmd>`: binary-safe stdout. */
    execOut: (cmd) => raw(['exec-out', cmd]),
    /** The screen as a PNG at device pixels. */
    screencap: () => raw(['exec-out', 'screencap -p']),
    push: (local, remote) => raw(['push', local, remote]).then(() => undefined),
    install: (apk, { replace = true } = {}) => raw(['install', ...(replace ? ['-r'] : []), apk]).then(() => undefined),
    /** A command as the debug app `pkg` (its files/ directory and data). */
    runAs: (pkg, cmd) => shell(`run-as ${pkg} sh -c ${quote(cmd)}`),
    /** `am broadcast -a <action>`, with string extras. */
    broadcast: (action, extras = {}) =>
      shell(
        [
          'am broadcast -a',
          quote(action),
          ...Object.entries(extras).map(([k, v]) => `--es ${quote(k)} ${quote(v)}`),
        ].join(' '),
      ),
    getprop: (name) => shell(`getprop ${quote(name)}`),
    /** Display override: `size` [w, h] px (null resets it), `density` dpi (null resets it). */
    display({ size, density }: any = {}) {
      return change(async () => {
        if (size !== undefined) await changeDisplay('size', size ? `${size[0]}x${size[1]}` : 'reset');
        if (!stopping && density !== undefined) await changeDisplay('density', density ? String(density) : 'reset');
      });
    },
    /** Re-read on each request to avoid unnecessary system-wide configuration changes. */
    fontScale(scale) {
      return change(async () => {
        const current = await shell('settings get system font_scale');
        if (current !== 'null' && !/^\d+(?:\.\d+)?$/.test(current))
          throw new Error(`Cannot read font_scale: ${current}`);
        const want = Number(scale);
        if (stopping || want === (current === 'null' ? 1 : Number(current))) return;
        if (!originals.has('fontScale'))
          originals.set(
            'fontScale',
            current === 'null' ? 'settings delete system font_scale' : `settings put system font_scale ${current}`,
          );
        await shell(`settings put system font_scale ${want}`);
      });
    },
    reset,
  };
  return api;
}

/**
 * The `adb` test fixture, for `test.extend({ adb: adbFixture(...) })`. Options are resolved per
 * test from the run's environment: `serial` (default E2E_ANDROID_SERIAL) and `server` (default
 * E2E_ADB_SERVER_SOCKET, e.g. tcp:127.0.0.1:15037 for the PC's adb server). Overrides are undone
 * after every test.
 */
export function adbFixture({ serial, server, ...rest }: any = {}) {
  return async ({}, use) => {
    const adb = createAdb({
      serial: serial ?? process.env.E2E_ANDROID_SERIAL,
      server: server ?? (process.env.E2E_ADB_SERVER_SOCKET || undefined),
      ...rest,
    });
    try {
      await use(adb);
    } finally {
      report(await adb.reset());
    }
  };
}
