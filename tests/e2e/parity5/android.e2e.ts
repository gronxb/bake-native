import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _android } from 'playwright';
import { ParityError, expectParity } from '@bake-native/testing/parity';
import { test } from '../android/fixtures.ts';
import { FocusLost } from '../android/focus.ts';
import { EMULATOR_FAULT, EmulatorFault } from './android-host.ts';
import { variantOf } from './cell.ts';
import { isFullWindow, windowFault } from './full-window.ts';
import { artifactNote, knownArtifacts } from './known-artifacts.ts';
import { platformChecks } from './platform.ts';
import { classifyDesktopReference } from './reference-raster.ts';
import { snapPage } from './web.ts';
import { ALL, ANDROID_NOT_APPLICABLE, MUTATIONS, VARIANTS, actionCells, onTarget, scrollCells } from './variants.ts';

// parity5, Android leg (pipeline.android-legs.config.ts on this machine's emulator, pipeline.android-legs-pc.config.ts
// for the PC's): every test variant (swift-ui is n/a: SwiftUI is iOS only) in the parity5
// Android test host (native/android/bakenative-demo `Parity5Activity`, debug APK built by
// `node tests/e2e/parity5/build.ts --targets web,android`), light and dark, at the size classes
// below, against Playwright Chromium at the same viewport and device scale.
//
// Sizes: the view is exactly W×H dp inside the system bars (no safe insets); the display is set
// for the cell with `wm size` / `wm density` (reset when the worker ends, also on failure):
//   phone    390×844 at 2x (density 320)            the main matrix runs at an integer scale
//   tablet   820×1180 at 2x (display 1640×2600)
//   desktop  1280×800 at 2x (display 2560×1840)
// (the display leaves room for the status bar, 145 px, and the navigation bar, 64 px)
//   phone-native  392×784 at the AVD's own density (420 = 2.625x: fractional device pixels)
//
// Per cell: a warm launch (control sizes are measured once and cached per configuration), then the
// measured one: the held snapshot frame and the hydrated screen twice, each a `screencap` (device
// pixels, never e2e's 1x screenshot) cropped to the page through the `adb` fixture; `expectParity`
// judges it against Chromium (parity5's comparator, unchanged) with the adoption check and the
// host's errors counted in, and the platform UI checks for the variants that have platform UI.
// A cell during which the emulator failed (system_server restarted, a display that did not
// settle, adb gone) is run once more after the system is back (PARITY5_EMULATOR_RETRIES), and
// fails as `invalid (emulator)` if it fails that way again.
// Artifacts: .e2e/parity5/android/<cell>/ (report.json, raw/, diff PNGs), as before. Self-test
// cells (mutated variants) pass when every injected difference was caught.
//   PARITY5_ONLY=app-starter   only the cells whose name contains one of these (comma separated)

const here = dirname(fileURLToPath(import.meta.url));
/** dp size of the view, display override (px) and density (dpi) per size class. */
const SIZES = {
  phone: { size: [390, 844], display: null, density: 320 },
  tablet: { size: [820, 1180], display: [1640, 2600], density: 320 },
  desktop: { size: [1280, 800], display: [2560, 1840], density: 320 },
  'phone-native': { size: [392, 784], display: null, density: null },
} as const;
type Size = keyof typeof SIZES;
/** At 2.625x a whole window is not a whole number of CSS px. Only for the full-window cells
 *  (full-window.ts), the display is 392×784 dp there, and the device's own size is
 *  put back and checked after each of them, also a failed one. */
const FULL_WINDOW_NATIVE = { size: SIZES['phone-native'].size, display: [1029, 2058], density: null } as const;
const nativeWindow = (c: Cell) => c.size === 'phone-native' && isFullWindow(c.name);
interface Cell {
  name: string;
  variant: string;
  scheme: 'light' | 'dark';
  size: Size;
  innerScroll?: Record<string, [number, number]>;
  actions?: Array<{ tap?: string; focus?: string; fill?: string; value?: string; key?: string }>;
}

const variants = [
  ...ALL.filter((v: string) => !ANDROID_NOT_APPLICABLE.includes(v) && onTarget(v, 'android')),
  ...Object.keys(MUTATIONS),
];
const cells: Cell[] = [];
for (const variant of variants) {
  const one = (VARIANTS as any)[variant]?.oneCell;
  const sizes: Size[] = MUTATIONS[variant] || one ? ['phone'] : (Object.keys(SIZES) as Size[]);
  for (const scheme of one ? (['light'] as const) : (['light', 'dark'] as const))
    for (const size of sizes) cells.push({ name: `${variant}-${scheme}-${size}`, variant, scheme, size });
  // The same screen after the page (`root`) and inner containers were scrolled, per state.
  for (const { suffix, innerScroll } of scrollCells(variant)) {
    for (const size of sizes)
      cells.push({ name: `${variant}-${suffix}-light-${size}`, variant, scheme: 'light', size, innerScroll });
  }
  for (const { suffix, actions } of actionCells(variant)) {
    cells.push({ name: `${variant}-${suffix}-light-phone`, variant, scheme: 'light', size: 'phone', actions });
  }
}
const only = process.env.PARITY5_ONLY?.split(',').filter(Boolean);
// Grouped by size class (each display change is a configuration change of the whole system), in
// the matrix order within a size.
const order = Object.keys(SIZES);
const selected = (only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells)
  .map((c, i) => ({ c, i }))
  .sort((a, b) => order.indexOf(a.c.size) - order.indexOf(b.c.size) || a.i - b.i)
  .map((x) => x.c);
const retries = Number(process.env.PARITY5_EMULATOR_RETRIES ?? 1);
// PARITY5_ANDROID_REFERENCE=webview: the text ink is judged against the page in an Android System
// WebView on the device under test (Parity5WebActivity: the same OS's glyph raster, the cell's
// size and the display density the cell set); structure, glyph positions and pixels stay desktop
// Chromium's (cell.ts). android-reference.json pins the WebView version per device model.
const WEBVIEW = process.env.PARITY5_ANDROID_REFERENCE === 'webview';
const pinned =
  JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'android-reference.json'), 'utf8')).webview ??
  {};

/** The reference for a cell from the device's WebView (cell.ts judge `reference`). */
function webviewReference(p5: any, c: Cell, notes: string[]) {
  return async (o: any) => {
    const web = await p5.pushWeb(o.webDir, c.variant);
    const out = `parity5/out/${c.name}-web`;
    await p5.stop();
    await p5.startWeb({ web, out, scheme: o.scheme, size: `${o.width}x${o.height}` });
    const info = await p5.waitFile(out, 'web.json');
    if (Math.abs(info.scale - o.scale) > 0.001)
      throw new Error(`the reference WebView draws at ${info.scale}x, the cell at ${o.scale}x`);
    const model = String(info.os).split(' ').slice(3).join(' ');
    const version = info.webview.version;
    if (pinned[model] && pinned[model] !== version)
      notes.push(`reference changed: ${model} WebView ${version}, pinned ${pinned[model]} (android-reference.json)`);
    const serial = p5.adb.serial;
    const device = (await _android.devices()).find((d: any) => d.serial() === serial);
    if (!device) throw new Error(`Playwright does not see ${serial} for the reference WebView`);
    try {
      const wv = await device.webView({ pkg: 'com.bakenative.demo' });
      const page = await wv.page();
      await page.emulateMedia({ colorScheme: o.scheme, reducedMotion: 'reduce' });
      const engine = `android webview ${version} (${info.webview.package}) on ${info.os}`;
      return await snapPage(o, page, 'https://parity5.test/index.html', engine, (path: string) =>
        p5.capture(path, info.screen),
      );
    } finally {
      await device.close();
    }
  };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One attempt of a cell. `emulator`: the failure is the emulator's, not a difference. */
async function runCell(p5: any, c: Cell, os: string) {
  const dir = join(here, '../.e2e/parity5/android', c.name);
  rmSync(dir, { recursive: true, force: true });
  const raw = join(dir, 'raw');
  mkdirSync(raw, { recursive: true });
  const failures: string[] = [];
  const referenceNotes: string[] = [];
  let report: any;
  let error: any;
  // Milliseconds per step (a remote emulator's round trips show here, against waitFile's 40 s).
  const times: Record<string, number> = {};
  const timed = async <T>(k: string, f: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try {
      return await f();
    } finally {
      times[k] = (times[k] ?? 0) + Date.now() - t0;
    }
  };
  const before = await p5.systemServer();
  let emulator: string | null = null;
  try {
    const s = nativeWindow(c) ? FULL_WINDOW_NATIVE : SIZES[c.size];
    const fullWindow = isFullWindow(c.name);
    const settle = await p5.setDisplay(s);
    // The default system font size (a flicker -font<N> cell in the same worker leaves its own).
    await p5.adb.fontScale(1);
    if (settle) times.display = settle;
    const bundle = await timed('push', () => p5.pushBundle(c.variant));
    await p5.ensureTouchMode();
    const o = `parity5/out/${c.name}`;
    const innerScroll = c.innerScroll
      ? Object.entries(c.innerScroll)
          .map(([id, [x, y]]) => `${id}=${x},${y}`)
          .join(';')
      : undefined;
    // A cell's actions run in the app, by data-testid, before the hydrated dump. Only taps are
    // driven on Android so far; any other kind fails the cell rather than being skipped.
    const unsupported = (c.actions ?? []).filter((a) => !a.tap);
    if (unsupported.length) throw new Error(`parity5 android: no driver for actions ${JSON.stringify(unsupported)}`);
    const tap = c.actions?.map((a) => a.tap).join(';');
    const { readyText } = variantOf(c.variant);
    for (const warm of [true, false]) {
      await p5.stop();
      await p5.start({
        bundle,
        out: o,
        scheme: c.scheme,
        size: fullWindow ? 'window' : s.size.join('x'),
        hold: !warm,
        innerScroll,
        readyText,
        tap,
      });
      if (warm) {
        await timed('warm', () => p5.waitFile(o, 'hydrated.json'));
        continue;
      }
      const snap = await timed('snapshot', () => p5.waitFile(o, 'snapshot.json'));
      const fault = fullWindow && windowFault(snap);
      if (fault) throw new Error(fault);
      await pause(200);
      if (fullWindow) await timed('bars', () => p5.stillBars(snap.barsPx));
      await timed('capture', () => p5.capture(join(raw, 'snapshot.png'), snap.page));
      writeFileSync(join(raw, 'snapshot.json'), JSON.stringify(snap, null, 2));
      await p5.next();
      const h1 = await timed('hydrated', () => p5.waitFile(o, 'hydrated.json'));
      const hydratedFault = fullWindow && windowFault(h1);
      if (hydratedFault) throw new Error(hydratedFault);
      if (fullWindow) await timed('bars', () => p5.stillBars(h1.barsPx));
      await timed('capture', () =>
        p5.capture(join(raw, 'hydrated.png'), h1.page, join(raw, 'display.png'), {
          file: join(raw, 'hydrated-screen.png'),
          rect: h1.screen,
        }),
      );
      await p5.next();
      const h2 = await timed('hydrated', () => p5.waitFile(o, 'hydrated-again.json'));
      await timed('capture', () => p5.capture(join(raw, 'hydrated-again.png'), h2.page));
      await p5.next();
      await p5.waitFile(o, 'done.json', 5000).catch(() => {});
      writeFileSync(join(raw, 'hydrated.json'), JSON.stringify(h1, null, 2));
      writeFileSync(join(raw, 'hydrated-again.json'), JSON.stringify(h2, null, 2));
      // A scrolled cell's hydrated screen is not the snapshot's (scrolled after adoption), nor is a
      // `hydratedOnly` variant's (JS opens popovers after the first commit).
      const snapshot =
        c.innerScroll || c.actions || variantOf(c.variant).hydratedOnly
          ? undefined
          : { dump: snap, png: join(raw, 'snapshot.png') };
      if (h1.phase !== 'adopted') failures.push(`phase ${h1.phase} after hydration (${h1.launch?.detail || '-'})`);
      const check =
        h1.adoption?.visible_differences > 0
          ? { count: h1.adoption.visible_differences, first: String(h1.adoption.check).split('\n')[0] }
          : null;
      if (check) failures.push(`adoption check: ${check.count} difference(s); first: ${check.first}`);
      if (h1.errors?.length) failures.push(`host errors: ${h1.errors.slice(0, 2).join(' | ')}`);
      // The page's viewport is the view below the header bar (navigation) and above the native
      // tab bar (`tabBar`: x, y, w, h).
      const tabBar = Array.isArray(h1.tabBar) ? h1.tabBar[3] : 0;
      const expectViewport = nativeWindow(c)
        ? [...s.size]
        : fullWindow
          ? undefined // the window's, which windowFault checked
          : [s.size[0], Math.round((s.size[1] - (h1.pageInView ?? 0) - tabBar) * 1000) / 1000];
      // The WebView's page stays inside the system bars, so it cannot be as high as the window.
      if (WEBVIEW && fullWindow) referenceNotes.push('text ink judged against desktop Chromium: full-window cell');
      try {
        report = await expectParity({
          dir,
          platform: 'android',
          variant: c.variant,
          expectViewport,
          innerScroll: c.innerScroll,
          actions: c.actions,
          reference: WEBVIEW && !fullWindow ? webviewReference(p5, c, referenceNotes) : undefined,
          hydrated: { dump: h1, png: join(raw, 'hydrated.png'), dump2: h2, png2: join(raw, 'hydrated-again.png') },
          snapshot,
          meta: {
            device: 'Android emulator',
            os,
            cell: c.name,
            size: c.size,
            adoptionCheck: check,
            launch: h1.launch,
            pageInView: h1.pageInView,
            ...(fullWindow ? { systemBars: 'hidden', window: h1.window, displayPx: s.display ?? 'own' } : {}),
          },
          failures,
          after: (r: any) => {
            if (!variantOf(c.variant).platformUI) return [];
            r.platformUI = platformChecks({
              platform: 'android',
              device: 'Android-emulator',
              variant: c.variant,
              cell: c.name,
              dir,
              dump: h1,
              screen: join(raw, 'hydrated-screen.png'),
            });
            return r.platformUI.failures;
          },
        });
      } catch (e) {
        if (!(e instanceof ParityError)) throw e;
        report = e.report;
        error = e;
      }
      // Against the desktop Chromium raster: name the text ink failures that reference makes
      // (reference-raster.ts); they stay failures. With the WebView judging the ink
      // (report.inkReference.used) there is no desktop raster to name; its notes go in instead.
      // Known device artifacts (known-artifacts.ts): named in the report, never masked.
      const known = knownArtifacts({
        platform: 'android',
        emulator: String(p5.adb.serial ?? '').startsWith('emulator-'),
        variant: c.variant,
      });
      if (report) {
        report.notes = [...(report.notes ?? []), ...referenceNotes, ...known.map(artifactNote)];
        writeFileSync(
          join(dir, 'report.json'),
          JSON.stringify(report.inkReference?.used ? report : classifyDesktopReference(report), null, 2),
        );
      }
    }
  } catch (e: any) {
    const msg = String(e.stderr || e.message).trim();
    failures.push(msg);
    error = e;
    if (e instanceof EmulatorFault || EMULATOR_FAULT.test(msg)) emulator = msg;
    // A capture without the test host's focus (android/focus.ts) fails the cell as itself,
    // with the window that had focus.
    else
      writeFileSync(
        join(dir, 'report.json'),
        JSON.stringify(
          {
            platform: 'android',
            variant: c.variant,
            cell: c.name,
            failures,
            times,
            ...(e instanceof FocusLost ? { focusLost: e.focused || 'none' } : {}),
          },
          null,
          2,
        ),
      );
  }
  const after = await p5.systemServer();
  if (before && after !== before)
    emulator = `system_server restarted during the cell (pid ${before} -> ${after || 'none'})`;
  if (emulator)
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify(
        { platform: 'android', variant: c.variant, cell: c.name, invalid: 'emulator', emulator, failures, times },
        null,
        2,
      ),
    );
  return { error, emulator, times };
}

let os = '';
for (const c of selected) {
  test(`parity5 android: ${c.name}`, { platforms: ['android'], timeout: 600000, video: 'off' }, async ({ p5 }: any) => {
    os ||= await p5.os();
    let r: Awaited<ReturnType<typeof runCell>>;
    const attempts = async () => {
      for (let attempt = 0; ; attempt++) {
        r = await runCell(p5, c, os);
        if (!r.emulator || attempt >= retries) return;
        console.log(
          `[parity5 android] ${c.name}: emulator fault (${r.emulator.slice(0, 150)}); waiting for the system, then again`,
        );
        await p5.waitSystem();
        p5.forgetDisplay();
      }
    };
    try {
      await (isFullWindow(c.name) ? p5.withoutFullScreenMessage(attempts) : attempts());
    } finally {
      // Waits until the device reports its own size again, and throws if it does not.
      if (nativeWindow(c)) await p5.setDisplay(SIZES['phone-native']);
    }
    console.log(
      `[parity5 android] ${c.name}: ${Object.entries(r.times)
        .map(([k, v]) => `${k} ${v} ms`)
        .join(', ')}`,
    );
    if (r.emulator) throw new Error(`parity5 android ${c.name}: invalid (emulator): ${r.emulator}`);
    if (r.error) throw r.error;
  });
}

test('parity5 android: SwiftUI is iOS only', { platforms: ['android'] }, async () => {
  // Kept as one visible line in the run, as the old harness printed `n/a` per variant.
  if (ANDROID_NOT_APPLICABLE.some((v: string) => variants.includes(v)))
    throw new Error('a not-applicable variant is in the Android matrix');
});
