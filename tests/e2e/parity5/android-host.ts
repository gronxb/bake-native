// The parity5 Android test host (native/android/bakenative-demo `Parity5Activity`, debug APK built
// by `node tests/e2e/parity5/build.ts --targets web,android`) driven over the `adb` fixture
// (@bake-native/testing/adb.ts): what the Android parity5, flicker and a11y e2e tests share.
//
//   install       the local debug APK (BAKE_ANDROID_APK, else the bakenative-demo build); without one,
//                 on a remote adb server (E2E_ADB_SERVER_SOCKET), the demo app installed there
//                 (it must have Parity5Activity)
//   pushBundle    a variant's dist/android (+ the parity face, image assets, @font-face files) into
//                 the app's files/<area>/bundles/<name> (debug app: run-as)
//   start         `am start -W` of Parity5Activity with string / boolean extras
//   ensureTouchMode  the device back in touch mode (no focus highlight drawn over the page)
//   waitFile      a JSON file the activity writes into files/<dir> (its error.json fails it)
//   capture       `screencap` (device pixels) cropped to a rect, only while Parity5Activity has
//                 focus (android/focus.ts: otherwise the cell fails naming the window that has it)
//   setDisplay    `wm size` / `wm density` for a size class, waiting until the window manager
//                 reports it and answers promptly (a slow emulator GPU path once took 67-76 s for
//                 one change and the system_server watchdog restarted the system); a display that
//                 does not settle is an EmulatorFault, not a difference
import { existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PNG } from 'pngjs';
import { guardFocus } from '../android/focus.ts';
import { sameBars } from './full-window.ts';
import { FONT_FILES, out, repo } from './variants.ts';

export const PKG = 'com.bakenative.demo';
export const ACTIVITY = `${PKG}/.Parity5Activity`;
/** The test host's windows a capture may show: the native page and the WebView reference. */
const TEST_HOST = /Parity5(Web)?Activity/;
export const WEB_ACTIVITY = `${PKG}/.Parity5WebActivity`;
export const APK =
  process.env.BAKE_ANDROID_APK ??
  join(repo, 'native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk');

/** The emulator failed (system_server restarted, a display that did not settle, adb gone), not the cell. */
export class EmulatorFault extends Error {}

/** Failure text that names the emulator, not the app. */
export const EMULATOR_FAULT = /Can't find service|device offline|device '.*' not found|ETIMEDOUT|DeadSystemException/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** Intent extras as `am start` arguments: strings `--es`, booleans `--ez`. */
export function extras(map) {
  return Object.entries(map)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => (typeof v === 'boolean' ? `--ez ${k} ${v}` : `--es ${k} ${quote(v)}`))
    .join(' ');
}

/** @param {import('@bake-native/testing/adb').Adb} adb */
export function parity5Host(adb, { log = () => {} } = {}) {
  const sh = (cmd, opts?) => adb.shell(cmd, opts);
  const runAs = (cmd) => adb.runAs(PKG, cmd);
  let installed = false;
  const pushedWeb = new Set();
  const closed = Symbol('worker stopped');
  let display: string | symbol = 'unset';
  let displaySize: readonly number[] | null = null;

  const host = {
    adb,
    /** Installs the local APK once (see the header); returns how. */
    async install() {
      if (installed) return 'installed';
      installed = true;
      // An attached session has the parity host installed through agent-device before the run.
      const attached = process.env.E2E_ANDROID_CLOUD_SESSIONS?.trim();
      if (!attached && existsSync(APK)) {
        await adb.install(APK);
        return `installed ${APK}`;
      }
      if (!attached && !adb.server)
        throw new Error(`${APK} missing: node tests/e2e/parity5/build.ts --targets web,android`);
      if (!(await sh(`pm path ${PKG} || true`)).startsWith('package:')) {
        throw new Error(
          `${APK} missing and ${PKG} is not installed on ${adb.serial}: node tests/e2e/parity5/build.ts --targets web,android`,
        );
      }
      if (!(await sh(`cmd package resolve-activity --brief -n ${ACTIVITY} 2>&1 || true`)).includes('Parity5Activity')) {
        throw new Error(
          `${PKG} on ${adb.serial} has no Parity5Activity: install a current bakenative-demo debug APK there`,
        );
      }
      return `using ${PKG} as installed on ${adb.serial}`;
    },
    /** `getprop` release / API, for the reports. */
    async os() {
      return `${await adb.getprop('ro.build.version.release')} / API ${await adb.getprop('ro.build.version.sdk')}`;
    },
    /**
     * Pushes a variant's bundle into files/<area>/bundles/<name>. `frame`: with app.baked (else it
     * is left out: a first launch with no snapshot); `badFrame`: a damaged app.baked. Returns the
     * bundle path the activity takes (`<area>/bundles/<name>`).
     */
    async pushBundle(variant, { area = 'parity5', name = variant, frame = true, badFrame = false } = {}) {
      const dist = join(out, 'variants', variant, 'dist/android');
      if (!existsSync(join(dist, 'app.hbc'))) throw new Error(`${dist} missing: parity5/build.ts --targets android`);
      const tmp = `/data/local/tmp/${area}/${name}`;
      await sh(`rm -rf ${tmp} && mkdir -p ${tmp}/fonts`);
      for (const f of ['app.hbc', ...(frame ? ['frame.baked', 'app.baked'] : []), 'app.css', 'manifest.json'])
        if (existsSync(join(dist, f))) await adb.push(join(dist, f), `${tmp}/`);
      for (const file of Object.values(FONT_FILES))
        await adb.push(join(out, 'variants', variant, 'fonts', basename(file)), `${tmp}/fonts/`);
      for (const dir of ['assets', 'fonts', 'chunks'])
        if (existsSync(join(dist, dir))) await adb.push(join(dist, dir), `${tmp}/`);
      if (badFrame)
        await sh(
          `printf 'not a snapshot, 32 bytes long...' > ${tmp}/frame.baked && cp ${tmp}/frame.baked ${tmp}/app.baked`,
        );
      await sh(`chmod -R a+rX /data/local/tmp/${area}`);
      await runAs(
        `rm -rf files/${area}/bundles/${name} && mkdir -p files/${area}/bundles && cp -r ${tmp} files/${area}/bundles/${name}`,
      );
      return `${area}/bundles/${name}`;
    },
    /**
     * A variant's `dist/web` into the app's files/<area>/web/<variant> (once per run and
     * variant): what Parity5WebActivity serves to the reference WebView.
     */
    async pushWeb(webDir, variant, { area = 'parity5' } = {}) {
      const dest = `${area}/web/${variant}`;
      if (pushedWeb.has(dest)) return dest;
      if (!existsSync(join(webDir, 'index.html'))) throw new Error(`${webDir} missing: parity5/build.ts --targets web`);
      const tmp = `/data/local/tmp/${area}-web/${variant}`;
      await sh(`rm -rf ${tmp} && mkdir -p /data/local/tmp/${area}-web`);
      await adb.push(webDir, tmp);
      await sh(`chmod -R a+rX /data/local/tmp/${area}-web`);
      await runAs(`rm -rf files/${dest} && mkdir -p files/${area}/web && cp -r ${tmp} files/${dest}`);
      pushedWeb.add(dest);
      return dest;
    },
    /** `am start -W` of Parity5WebActivity (the reference WebView). */
    startWeb: (map) => sh(`am start -W -n ${WEB_ACTIVITY} ${extras(map)}`),
    stop: () => sh(`am force-stop ${PKG}`),
    /**
     * A shared emulator can be left out of touch mode (another run sent key events): focused views
     * then draw their focus highlight (a 12% black ripple over a clickable page), which is not what
     * a user who touches the screen sees. A tap on the status bar over the home screen restores it.
     */
    async ensureTouchMode() {
      const touch = async () => !/mInTouchMode=false/.test(await sh('dumpsys window | grep mInTouchMode || true'));
      if (await touch()) return;
      await sh('input keyevent KEYCODE_HOME');
      await sh('input tap 540 12');
      if (!(await touch())) throw new EmulatorFault('the emulator stays out of touch mode');
    },
    /** `am start -W` of Parity5Activity. */
    start: (map) => sh(`am start -W -n ${ACTIVITY} ${extras(map)}`),
    /** The activity's next phase. */
    next: () => sh(`am broadcast -a com.bakenative.parity5.NEXT -p ${PKG}`),
    /** files/<dir>/<name> as JSON once it exists (`ms` at most); the activity's error.json throws. */
    async waitFile(dir, name, ms = 40000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        // `|| true`: the directory does not exist until the activity starts writing, and adb
        // passes ls's exit status through.
        const ls = (await runAs(`ls files/${dir} 2>/dev/null || true`)).split(/\s+/);
        if (ls.includes('error.json'))
          throw new Error(`host: ${JSON.parse(await runAs(`cat files/${dir}/error.json`)).error}`);
        if (ls.includes(name)) return JSON.parse(await runAs(`cat files/${dir}/${name}`));
        await sleep(150);
      }
      throw new Error(`no ${name} after ${ms} ms`);
    },
    /** A file of files/<dir> (a PixelCopy dump) to `to`. */
    async pull(dir, name, to) {
      writeFileSync(to, await adb.execOut(`run-as ${PKG} cat files/${dir}/${name}`));
    },
    /** Crop the page and optional platform UI from one focused frame, preserving the raw display. */
    async capture(file, rect, whole?, screen?: { file: string; rect: number[] }) {
      const name = basename(file);
      await guardFocus(adb, { pkg: PKG, activity: TEST_HOST, what: `capture ${name}` });
      const png = await adb.screencap();
      await guardFocus(adb, {
        pkg: PKG,
        activity: TEST_HOST,
        waitMs: 0,
        what: `capture ${name} (focus moved during the screencap)`,
      });
      const img = PNG.sync.read(png);
      if (whole) writeFileSync(whole, png);
      // Android 9 gives the whole screen instead, with the page scaled into it and black strips beside it.
      if (displaySize && (img.width !== displaySize[0] || img.height !== displaySize[1]))
        throw new Error(
          `not judged: the picture is ${img.width}×${img.height}, the display was set to ${displaySize.join('×')}`,
        );
      function crop(path: string, bounds: number[]) {
        const [x, y, w, h] = bounds;
        if (x < 0 || y < 0 || x + w > img.width || y + h > img.height)
          throw new Error(`screencap ${img.width}×${img.height} does not contain ${bounds.join(',')}`);
        const out = new PNG({ width: w, height: h });
        PNG.bitblt(img, out, x, y, w, h, 0, 0);
        const encoded = PNG.sync.write(out);
        writeFileSync(path, encoded);
        return encoded;
      }
      const page = crop(file, rect);
      if (screen) {
        if (screen.rect.every((n, i) => n === rect[i])) writeFileSync(screen.file, page);
        else crop(screen.file, screen.rect);
      }
    },
    /** Runs `cell` without Android's "Viewing full screen" message, which takes the focus on an emulator that never
     *  confirmed it. The setting is put back and checked, also after a failure. A real device keeps its own. */
    async withoutFullScreenMessage<T>(cell: () => Promise<T>): Promise<T> {
      const qemu = await sh('getprop ro.boot.qemu; getprop ro.kernel.qemu');
      if (!String(adb.serial ?? '').startsWith('emulator-') && !/^1$/m.test(qemu)) return cell();
      const name = 'secure immersive_mode_confirmations';
      const set = async (value: string) => {
        await sh(value === 'null' ? `settings delete ${name}` : `settings put ${name} ${quote(value)}`);
        const now = (await sh(`settings get ${name}`)).trim();
        if (now !== value) throw new EmulatorFault(`the setting ${name} is ${now}, not ${value}`);
      };
      const before = (await sh(`settings get ${name}`)).trim() || 'null';
      try {
        await set('confirmed');
        return await cell();
      } finally {
        // With the page still there, the message would come up now.
        await host.stop();
        await set(before);
      }
    },
    /** Waits until two pictures, 400 ms apart, have the same pixels where the system bars are (`barsPx` of the dump). */
    async stillBars(bars: number[] | undefined, ms = 10000) {
      if (bars?.length !== 4) throw new Error('not judged: the host does not say where the system bars are');
      const end = Date.now() + ms;
      let last = PNG.sync.read(await adb.screencap());
      while (Date.now() < end) {
        await sleep(400);
        const now = PNG.sync.read(await adb.screencap());
        if (sameBars(last, now, bars)) return;
        last = now;
      }
      throw new Error(`not judged: the system bars still change after ${ms} ms`);
    },
    /** system_server's pid ('' when it is not up): a change during a cell means a restart. */
    async systemServer() {
      try {
        return await sh('pidof system_server');
      } catch {
        return '';
      }
    },
    /** Sets the display override (null = reset) and waits until it settled; ms taken (0: unchanged). */
    async setDisplay({ display: size = null, density = null }) {
      if (display === closed) throw new Error('display change cancelled');
      const key = `${size ?? '-'}@${density ?? '-'}`;
      if (key === display) return 0;
      // Worker teardown can start while the fixture is draining an interrupted write.
      const change = Symbol();
      display = change;
      const t0 = Date.now();
      try {
        await adb.display({ size, density });
        await settleDisplay({ size, density }, change);
      } catch (error) {
        if (display === change) throw error;
      }
      // A cancelled cell must not trigger the runner's emulator recovery loop.
      if (display !== change) throw new Error('display change cancelled');
      display = key;
      displaySize = size;
      return Date.now() - t0;
    },
    /** Invalidate pending reports and reject the cell's late native-window reset. */
    cancelDisplay() {
      display = closed;
    },
    /** Forget the display state (after a system restart). */
    forgetDisplay() {
      if (display !== closed) display = 'unset';
    },
    /** After a system_server restart: until boot completed and the services the runner uses answer. */
    async waitSystem(ms = 300000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try {
          const o = await sh(
            'getprop sys.boot_completed; service check window; service check activity; service check package',
            { timeoutMs: 30000 },
          );
          if (/^1/.test(o) && !/not found/.test(o)) return;
        } catch {
          /* adb or the shell is not back yet */
        }
        await sleep(2000);
      }
      throw new Error(`system services not back after ${ms} ms`);
    },
    async resetDisplay() {
      host.forgetDisplay();
      displaySize = null;
      const errors = await adb.reset();
      if (errors.length) throw new Error(`Failed to restore Android display: ${errors.join('; ')}`);
    },
    log,
  };

  /** Until `wm size` / `wm density` report the override, three times in a row within 1.5 s each. */
  async function settleDisplay({ size, density }, change: symbol, ms = 180000) {
    const end = Date.now() + ms;
    let prompt = 0;
    let last = '';
    while (Date.now() < end) {
      if (display !== change) return;
      const t0 = Date.now();
      try {
        last = await sh('wm size; wm density', { timeoutMs: 30000 });
      } catch (e) {
        last = String(e.message);
      }
      if (display !== change) return;
      const s = /Override size: (\S+)/.exec(last)?.[1] ?? null;
      const d = /Override density: (\d+)/.exec(last)?.[1] ?? /Physical density: (\d+)/.exec(last)?.[1];
      const ok =
        s === (size ? size.join('x') : null) && (density ? d === String(density) : !/Override density/.test(last));
      prompt = ok && Date.now() - t0 < 1500 ? prompt + 1 : 0;
      if (prompt >= 3) return;
      await sleep(500);
    }
    throw new EmulatorFault(`display did not settle in ${ms} ms (${last.replace(/\s+/g, ' ').trim()})`);
  }
  return host;
}
