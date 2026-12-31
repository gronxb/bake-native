import { withSimulatorSettings } from '../support/ios-simulator-settings.ts';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'e2e';
import { simctlDisplays, simctlScreenshot } from '@bake-native/testing/simctl';
import { blankPNG, diffPNG } from './pixels.ts';

// "First screen before JS, then a takeover nobody can see": the frame drawn from the snapshot
// (hydration held) must look exactly like the frame right after adoption. One test per cell:
//
//   example   app (text-heavy starter page) · controls (native controls) · swift-ui · ui
//             (examples/ui: @bake-native/octane/ui Universal components, a Host's tree drawn by SwiftUI,
//             content-sized: SwiftUI measures it on the first screen) · navigation
//             · showcase (gradients, SVG, List; its gradients used to appear only
//             at hydration). Its 100 ms market ticker runs on the core's injected clock,
//             held still with `-BakeClock driven` so snapshot and adopted frame show the same tick.
//             · tabs (examples/tabs: the native tab bar, TabBar; the first committed frame
//             must already show the UITabBar with the page laid out above it)
//             · scroll (tests/scroll: inner scroll containers; its `held-inner-scroll`
//             cells scroll two of them on the held snapshot: the offsets must survive adoption)
//             · safe-area (tests/safe-area, edge to edge: the header under the status bar
//             with env(safe-area-inset-top), the composer above the home indicator; the
//             snapshot must already be laid out for the device's insets)
//             · norrow (the promo app: SVG product art, Header with a badge, signals; its
//             live delivery and refresh only start on a tap, so the first screen holds still)
//   source    cache: the frame BakeNativeKit caches on device after a first mount (Rust core: a v4
//             snapshot of JS's first commit)
//             v4:    the build-time snapshot (app.baked, BAKE_FRAME=1 build-octane.sh)
//   scheme    light · dark
//   text      default (large) · large Dynamic Type (accessibility-large)
//   + crossings: the snapshot is on screen in light and the device switches to dark before
//     hydration; the snapshot was baked/cached at the default text size and the app is launched
//     at the large one.
//
// Per cell: warm launch (the cache source mounts from scratch and stores its frame), relaunch with
// `-BakeHydration manual`, screenshot the held snapshot twice (the second is the noise floor),
// `notifyutil -p com.bakenative.hydrate`, screenshot again after adoption, diff. The app reports
// its launch state to Documents/bake-e2e.json (cache hit, phase, views drawn/created, and the
// in-process AdoptionCheck), so a run that never showed a snapshot cannot pass.
// The adopted frame is captured three times: by the app itself 100 ms after adoption (rendering
// its window; compared with the same in-app render of the held snapshot), by simctl as soon as it
// can after adoption, and by simctl 1.5 s after (anything that stays).
// Artifacts: .e2e/flicker/<cell>/{snapshot,snapshot-again,adopted-early,adopted,diff-early,diff}.png
// + report.json.
//
// Prewarm cells (`-prewarm-*`): the screen's first frame is prepared off main before it
// opens (`BakeNativeBundle.prewarm`, no JS), then opened; the first frame must still be exactly the
// adopted one, whatever size the prewarm guessed:
//   hit       prewarmed at the screen's real viewport: the prepared frame is shown as is
//   smaller   prewarmed narrower than the screen (e.g. Duo folded, opened unfolded): laid out again
//   bigger    prewarmed wider (unfolded, opened folded): laid out again
//   inflight  prewarmed wider and opened while its layout is still running (held 1 s)
//   resize    hit, then the screen narrows while the snapshot is held (before adoption)
//   guess     no size given: the prewarm guesses in a new process, once the catalog is on screen
//             (v4: the navigation bar's real extent; cache: the slot the warm launch stored),
//             and must still hit
//
// Run everything (build, install, test): pnpm --filter @bake-native/e2e-tests flicker
// One cell or a subset: FLICKER_ONLY=app-cache-dark  (substring match on the cell name)
// iPhone Duo: E2E_IOS_DEVICE=<udid> FLICKER_MASK_TOP=0 (the lit panel is picked: display 3 unfolded,
// 1 folded; FLICKER_DISPLAY=<id> forces one). A blank capture (one color: an unlit panel) fails the cell.
// FLICKER_POSE=closed|open puts the Duo in that pose before each cell (the fold cells set their own).
//
// Foldable (iPhone Duo E9E906B7 only): FLICKER_FOLD=1 adds cells that store the
// device cache (the app's only first screen when the bundle has no app.baked: a cache is stored
// only after a mount) in one pose and launch in the other (closed 466x678 pt <-> open 669x951 pt, a
// real hinge event: the same panel switch as the device), FLICKER_REPEAT=<n> runs each n times:
//   E2E_IOS_DEVICE=E9E906B7-C0A8-4637-B306-C830718DCF20 FLICKER_FOLD=1 FLICKER_REPEAT=20 \
//   FLICKER_ONLY=fold FLICKER_MASK_TOP=0 pnpm --filter @bake-native/e2e-tests flicker
// The display is picked per pose (FLICKER_DISPLAY_CLOSED / FLICKER_DISPLAY_OPEN, `simctl io
// <udid> enumerate`). The cache is stored in one pose's slot, so the other pose must miss (one
// failed open, reported in µs) and mount at its own viewport; a hit there fails. Per pose pair:
//   fold-X-to-Y          stored in X, launched in Y from the device cache only: a miss, then a
//                        mount laid out at Y's viewport from its first commit
//   fold-X-to-Y-prewarm  prewarmed for X's screen (app.baked), opened in Y: laid out again
//   fold-X-to-Y-baked    stored in X, launched in Y with the bundle's app.baked (the app's own
//                        path): a miss, and the baked snapshot = the adopted frame
//   fold-X-held-Y        a hit in X (cache, and -v4: app.baked), then the device goes to Y while
//                        the snapshot is held: laid out again for Y before JS takes over
// Every fold cell also checks the app's per-commit log (`frameLog`): no committed frame laid out
// at a width other than the view's viewport, from the first screen to the adopted one.
// Examples: app, showcase, safe-area (edge to edge: the pose's insets), tabs (bottom bar closed,
// side rail open); FLICKER_FOLD_EXAMPLES=<list> picks others.

const BUNDLE = 'com.bakenative.examples.brownfield';
const here = dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = join(here, '../.e2e/flicker');

/** A pixel differs when a channel moves by more than this (0..255). Measured on main: the held
 *  snapshot is pixel-stable (0 px between two captures) and snapshot vs adopted differs by at most
 *  2/255 per channel in passing cells (8-bit colors in the snapshot vs exact colors live), so 2. */
const CHANNEL_THRESHOLD = 2;
/** Fail above this share of changed pixels (status bar excluded): 0.01% ≈ 380 px on a 1320×2868
 *  screen, about one glyph at 3×. A changed word, color, corner radius or line break is above. */
const MAX_DIFF_RATIO = 0.0001;
/** Status bar rows (pixels) left out of the diff; its clock is frozen too. */
const MASK_TOP = Number(process.env.FLICKER_MASK_TOP ?? 180);
/** Devices with several displays (iPhone Duo) need the lit one: FLICKER_DISPLAY=<id>, else the one
 *  display of several whose capture is not blank (`litDisplay`). The status bar may also not be at
 *  the top there (FLICKER_MASK_TOP=0, its clock is frozen anyway). */
const DISPLAY_ENV = process.env.FLICKER_DISPLAY ? [`--display=${process.env.FLICKER_DISPLAY}`] : null;

/** `--display` arguments for the panel the app is on: none for a one-display simulator; with
 *  several (iPhone Duo, one panel lit at a time), the only one whose capture is not blank. */
function litDisplay(udid: string, dir: string): string[] {
  if (DISPLAY_ENV) return DISPLAY_ENV;
  const displays = simctlDisplays(udid);
  if (!displays.length) return [];
  const lit = displays.filter((d) => {
    const probe = join(dir, `display-${d.id}.png`);
    simctlScreenshot(udid, probe, { args: [`--display=${d.id}`] });
    return !blankPNG(probe).blank;
  });
  if (lit.length !== 1) {
    throw new Error(
      `${displays.length} displays (${displays.map((d) => `${d.id}: ${d.width}x${d.height}`).join(', ')}), ` +
        `${lit.length} showing something: set FLICKER_DISPLAY=<id> (\`xcrun simctl io ${udid} enumerate\`)`,
    );
  }
  return [`--display=${lit[0].id}`];
}

/** A simctl capture of the screen; throws when it is blank: an unlit display captures one color,
 *  and two such captures would diff to 0 and pass. */
function captureScreen(udid: string, out: string, args: string[], what: string) {
  simctlScreenshot(udid, out, { args });
  const b = blankPNG(out, { maskTop: MASK_TOP });
  if (b.blank) {
    throw new Error(
      `the ${what} capture is blank (${b.color} over ${(b.share * 100).toFixed(2)}% of ${out}): ` +
        `not the display the app is on (${args.join(' ') || 'no --display'}); set FLICKER_DISPLAY=<id>`,
    );
  }
}
const SETTLE_MS = 1500;
/** The early post-adoption capture, ms after adoption (a capture itself takes ~100–300 ms). */
const EARLY_MS = 100;

type Size = 'large' | 'accessibility-large';
interface Cell {
  name: string;
  example: string;
  /** default: the app's own path (the device cache, else the bundled app.baked). */
  source: 'cache' | 'v4' | 'default';
  scheme: 'light' | 'dark';
  size: Size;
  /** Text size the snapshot was baked/cached at, when different from the launch size. */
  bakeSize?: Size;
  /** Appearance the device switches to while the held snapshot is on screen. */
  switchTo?: 'light' | 'dark';
  /** Foldable: the pose the cache is stored in, then the pose of the held launch. */
  fold?: [Pose, Pose];
  /** Foldable: the source the warm launch stores the device cache with, when not `source`
   *  (`cache`: the cache is stored, then the held launch takes the app's own path). */
  storeSource?: 'cache';
  /** Foldable: the pose the device switches to while the held snapshot is on screen. */
  heldFold?: Pose;
  /** After the cache is stored, change its header's slot key (bytes 72..80): the next launch
   *  must not use the file (a miss, the file deleted). */
  corruptSlotKey?: boolean;
  prewarm?: Prewarm;
  /// Points the inner containers `strip` and `panel` are scrolled to on the held snapshot.
  innerScroll?: number;
}
type Pose = 'closed' | 'open';
/** The pose every cell without one of its own runs in (iPhone Duo); unset: the device's current pose. */
const POSE = process.env.FLICKER_POSE as Pose | undefined;
if (POSE && POSE !== 'closed' && POSE !== 'open') throw new Error(`FLICKER_POSE=${POSE}: closed or open`);
const DISPLAY_FOR: Record<Pose, string[]> = {
  closed: [`--display=${process.env.FLICKER_DISPLAY_CLOSED ?? '1'}`],
  open: [`--display=${process.env.FLICKER_DISPLAY_OPEN ?? '3'}`],
};

type Prewarm = 'hit' | 'smaller' | 'bigger' | 'inflight' | 'resize' | 'pose' | 'guess';
const PREWARMS: Prewarm[] = ['hit', 'smaller', 'bigger', 'inflight', 'resize', 'guess'];
/** Points the `resize` cell narrows the screen by, on each side. */
const RESIZE_PT = 40;

/** Launch arguments of a prewarm cell, from the viewport the warm launch reported. */
function prewarmArgs(p: Prewarm, [w, h]: [number, number]): string[] {
  const size = (pw: number) => ['-BakeE2EPrewarm', `${pw}x${h}`];
  switch (p) {
    case 'hit':
      return size(w);
    case 'smaller':
      return size(w - 150);
    case 'bigger':
      return size(w + 250);
    // (c) The size differs and the layout is still running (held 1 s) when the screen opens.
    case 'inflight':
      return [...size(w + 250), '-BakeE2EPrewarmInflight', '1', '-BakeE2EPrewarmDelay', '1000'];
    case 'resize':
      return [...size(w), '-BakeE2EResizeHeld', String(RESIZE_PT)];
    // Foldable: prewarmed at the other pose's viewport (the warm launch's), opened in this pose.
    case 'pose':
      return ['-BakeE2EPrewarm', `${w}x${h}`];
    case 'guess':
      return ['-BakeE2EPrewarm', 'auto'];
  }
}

/** The outcome the held launch must report (`LaunchMetrics.prewarm`); null: any. */
const PREWARM_OUTCOME: Record<Prewarm, string[]> = {
  hit: ['hit'],
  smaller: ['relayout'],
  bigger: ['relayout'],
  inflight: ['file', 'cold'],
  resize: ['hit'],
  pose: ['relayout'],
  guess: ['hit'],
};

const EXAMPLES = [
  'app',
  'controls',
  'swift-ui',
  'ui',
  'navigation',
  'tabs',
  'showcase',
  'scroll',
  'norrow',
  'sticky',
  'images',
  'safe-area',
];
/** Launch arguments per example (deterministic content). */
const EXTRA_ARGS: Record<string, string[]> = { showcase: ['-BakeClock', 'driven'], video: ['-BakeVideoSrc', 'none'] };
const SOURCES = ['cache', 'v4'] as const;
/** Examples whose device cache never hits yet, so their cache cells would compare two live
 *  frames: `ui` (a Header and a TabBar on one screen) is stored at a 402x675 pt viewport after
 *  the mount and looked up at 402x672 on the next launch (iPhone 17 Pro). Seen with the element
 *  implementation as well, so it is not the SwiftUI Host's. Its build-time snapshot (v4) runs. */
const NO_CACHE_HIT = new Set(['ui']);
const cells: Cell[] = [];
for (const example of EXAMPLES) {
  for (const source of SOURCES) {
    if (source === 'cache' && NO_CACHE_HIT.has(example)) continue;
    for (const scheme of ['light', 'dark'] as const) {
      for (const size of ['large', 'accessibility-large'] as const) {
        cells.push({
          name: `${example}-${source}-${scheme}-${size === 'large' ? 'text' : 'bigtext'}`,
          example,
          source,
          scheme,
          size,
        });
      }
    }
    cells.push({
      name: `${example}-${source}-light-to-dark`,
      example,
      source,
      scheme: 'light',
      size: 'large',
      switchTo: 'dark',
    });
    cells.push({
      name: `${example}-${source}-baked-text-launched-bigtext`,
      example,
      source,
      scheme: 'light',
      size: 'accessibility-large',
      bakeSize: 'large',
    });
  }
}
// A cached file whose header slot key is not its slot's is not drawn (fail closed).
cells.push({
  name: 'app-cache-light-wrong-slot-key',
  example: 'app',
  source: 'cache',
  scheme: 'light',
  size: 'large',
  corruptSlotKey: true,
});
// Native views (examples/video, docs/design/native-views.md): the first screen shows the box
// only (a placeholder, no platform view); the AVPlayerLayer view is attached after adoption. Its
// box is masked (the platform's pixels), the rest of the screen must not move. No clip loads
// (`-BakeVideoSrc none`), so the page's text stays as the snapshot drew it.
for (const source of SOURCES) {
  for (const scheme of ['light', 'dark'] as const) {
    cells.push({ name: `video-${source}-${scheme}-text`, example: 'video', source, scheme, size: 'large' });
  }
}
// Inner scroll containers (tests/scroll) scrolled while the snapshot is held keep their
// offset through adoption (the same scroll views, 0 created) and the screen does not change.
for (const source of SOURCES) {
  cells.push({
    name: `scroll-${source}-light-held-inner-scroll`,
    example: 'scroll',
    source,
    scheme: 'light',
    size: 'large',
    innerScroll: 60,
  });
}
for (const example of ['app', 'showcase']) {
  for (const prewarm of PREWARMS) {
    cells.push({
      name: `${example}-v4-light-prewarm-${prewarm}`,
      example,
      source: 'v4',
      scheme: 'light',
      size: 'large',
      prewarm,
    });
  }
  cells.push({
    name: `${example}-cache-light-prewarm-hit`,
    example,
    source: 'cache',
    scheme: 'light',
    size: 'large',
    prewarm: 'hit',
  });
  cells.push({
    name: `${example}-cache-light-prewarm-guess`,
    example,
    source: 'cache',
    scheme: 'light',
    size: 'large',
    prewarm: 'guess',
  });
  cells.push({
    name: `${example}-v4-light-bigtext-prewarm-guess`,
    example,
    source: 'v4',
    scheme: 'light',
    size: 'accessibility-large',
    prewarm: 'guess',
  });
  // Prewarmed at a large Dynamic Type size: the prewarm's environment carries the window's text
  // size (FontScale), so the view takes the prepared frame as is.
  cells.push({
    name: `${example}-v4-light-bigtext-prewarm-hit`,
    example,
    source: 'v4',
    scheme: 'light',
    size: 'accessibility-large',
    prewarm: 'hit',
  });
}
const FOLD_EXAMPLES = (process.env.FLICKER_FOLD_EXAMPLES ?? 'app,showcase,safe-area,tabs').split(',').filter(Boolean);
if (process.env.FLICKER_FOLD) {
  const repeat = Math.max(1, Number(process.env.FLICKER_REPEAT ?? 1));
  // safe-area: edge to edge, so the page's env(safe-area-inset-*) differs per pose (part of the
  // slot key, laid out again when it changes); tabs: the tab bar is a bottom bar folded and a
  // side rail open, so the viewport changes shape and not just size.
  for (const example of FOLD_EXAMPLES) {
    for (const [from, to] of [
      ['closed', 'open'],
      ['open', 'closed'],
    ] as [Pose, Pose][]) {
      for (let i = 1; i <= repeat; i++) {
        const n = repeat > 1 ? `-${i}` : '';
        cells.push({
          name: `${example}-fold-${from}-to-${to}${n}`,
          example,
          source: 'cache',
          scheme: 'light',
          size: 'large',
          fold: [from, to],
        });
        // Prewarm (a)/(b): prewarmed for the first pose's screen, opened in the other pose.
        cells.push({
          name: `${example}-fold-${from}-to-${to}-prewarm${n}`,
          example,
          source: 'v4',
          scheme: 'light',
          size: 'large',
          fold: [from, to],
          prewarm: 'pose',
        });
        // The user's case: the device cache stored in one pose, the app reopened in the other
        // with its bundled app.baked. The other pose's slot misses and the baked snapshot draws.
        cells.push({
          name: `${example}-fold-${from}-to-${to}-baked${n}`,
          example,
          source: 'default',
          storeSource: 'cache',
          scheme: 'light',
          size: 'large',
          fold: [from, to],
        });
        // The pose changes while the held snapshot is on screen (a cache hit, then the baked
        // snapshot): it is laid out again for the new screen, and adoption shows no change.
        cells.push({
          name: `${example}-fold-${from}-held-${to}${n}`,
          example,
          source: 'cache',
          scheme: 'light',
          size: 'large',
          fold: [from, from],
          heldFold: to,
        });
        cells.push({
          name: `${example}-fold-${from}-held-${to}-v4${n}`,
          example,
          source: 'v4',
          scheme: 'light',
          size: 'large',
          fold: [from, from],
          heldFold: to,
        });
      }
    }
  }
}
const only = process.env.FLICKER_ONLY?.split(',').filter(Boolean);
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

type State = Record<string, any>;

function readState(udid: string): State | null {
  const path = join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Documents/bake-e2e.json');
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** Removes the state file before a relaunch. The app is stopped first: one that is still
 *  running writes its state again after adoption (its capture 100 ms later, its later checks),
 *  and a write that lands after the removal would be read as the next launch's state. */
function clearState(udid: string) {
  try {
    simctl('terminate', udid, BUNDLE);
  } catch {
    /* not running */
  }
  try {
    rmSync(join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Documents/bake-e2e.json'), { force: true });
  } catch {
    /* not installed yet */
  }
}

async function waitState(
  udid: string,
  what: string,
  ok: (s: State) => boolean,
  ms = 20000,
  poll = 150,
): Promise<State> {
  const end = Date.now() + ms;
  let last: State | null = null;
  while (Date.now() < end) {
    last = readState(udid);
    if (last && ok(last)) return last;
    await pause(poll);
  }
  throw new Error(`timed out waiting for ${what}; last state: ${JSON.stringify(last)}`);
}

const DONE = ['adopted', 'remounted', 'mounted'];
const isDone = (s: State) => DONE.includes(s.phase) || String(s.phase).startsWith('failed');

for (const cell of selected) {
  test(
    `snapshot = adopted frame: ${cell.name}`,
    { platforms: ['ios'], timeout: 240000, video: 'off' },
    async ({ device }: any) => {
      const udid: string = device.unstable_raw.deviceId;
      const dir = join(ARTIFACTS, cell.name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const launch = (args: string[], source: string = cell.source) =>
        device.openApp(BUNDLE, {
          relaunch: true,
          launchArguments: [
            '-BakeE2EOpen',
            cell.example,
            '-BakeE2ESource',
            source,
            ...(EXTRA_ARGS[cell.example] ?? []),
            ...args,
          ],
        });
      const failures: string[] = [];
      const report: Record<string, any> = { cell };
      let DISPLAY = cell.fold ? DISPLAY_FOR[cell.heldFold ?? cell.fold[1]] : (DISPLAY_ENV ?? []);
      await withSimulatorSettings(simctl, udid, async (set) => {
        set('appearance', cell.scheme);
        set('content_size', cell.bakeSize ?? cell.size);

        // 1. Warm launch: the cache source mounts from scratch and stores the frame for this
        //    scheme/width; the v4 source adopts its app.baked (and fills the layout cache).
        if (cell.fold || POSE) {
          try {
            simctl('terminate', udid, BUNDLE);
          } catch {
            /* not running */
          }
          await device.fold(cell.fold?.[0] ?? POSE);
        }
        clearState(udid);
        const stores =
          cell.source === 'cache' || !!cell.storeSource || (!!cell.fold && !cell.prewarm && cell.source !== 'v4');
        await launch(
          stores ? ['-BakeE2EClearFrames', '1', '-BakeHydration', 'load'] : ['-BakeHydration', 'load'],
          cell.storeSource ?? cell.source,
        );
        const warm = stores
          ? await waitState(udid, 'the frame to be cached', (s) => s.cache === 'stored')
          : await waitState(udid, 'the warm launch', isDone);
        if (cell.bakeSize) set('content_size', cell.size);
        if (cell.fold) {
          // The user closes the app in one pose and opens it in the other.
          report.stored = readState(udid);
          try {
            simctl('terminate', udid, BUNDLE);
          } catch {
            /* already gone */
          }
          await device.fold(cell.fold[1]);
        }

        if (cell.corruptSlotKey) {
          try {
            simctl('terminate', udid, BUNDLE);
          } catch {
            /* already gone */
          }
          const frames = join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Library/Caches/BakeNative/Frames');
          const files = readdirSync(frames).filter((f) => f.endsWith('.baked'));
          if (files.length !== 1) throw new Error(`expected one cached frame, found ${JSON.stringify(files)}`);
          const file = join(frames, files[0]);
          const data = readFileSync(file);
          data[72] ^= 0xff;
          writeFileSync(file, data);
          clearState(udid);
          await launch(['-BakeHydration', 'load']);
          const s = await waitState(udid, 'the launch with the altered file', isDone);
          report.held = s;
          if (s.cache !== 'miss' && s.cache !== 'stored')
            failures.push(`frame cache ${s.cache}: a file with another slot key was used`);
          if (s.phase !== 'mounted')
            failures.push(`phase ${s.phase}: expected a mount (the altered file is not a first screen)`);
          // The altered file is gone; the mount stores a correct one under the same name.
          const after = existsSync(file) ? readFileSync(file) : null;
          if (after && after[72] === data[72]) failures.push('the file with the wrong slot key is still there');
          if (failures.length) throw new Error(failures.join('\n'));
          return;
        }

        // 2. Held launch: the snapshot alone (prewarm cells: prepared before the screen opens).
        clearState(udid);
        // Not rounded: at large Dynamic Type sizes the navigation bar leaves a fractional height, and
        // a prewarm `hit` needs the exact viewport.
        const viewport = (warm.viewport ?? [0, 0]) as [number, number];
        const prewarmed = cell.prewarm ? prewarmArgs(cell.prewarm, viewport) : [];
        report.prewarmArgs = prewarmed;
        const innerArgs = cell.innerScroll ? ['-BakeE2EInnerScroll', String(cell.innerScroll)] : [];
        await launch(['-BakeHydration', 'manual', ...prewarmed, ...innerArgs]);
        let held = await waitState(udid, 'the held snapshot', (s) => s.phase === 'frame' || isDone(s));
        if (cell.innerScroll) {
          held = await waitState(
            udid,
            'the inner containers to be scrolled',
            (s) => Object.keys(s.innerHeld ?? {}).length > 0 || isDone(s),
          );
          const moved = Object.entries(held.innerHeld ?? {})
            .filter(([, p]: any) => p[0] > 0 || p[1] > 0)
            .map(([k]) => k);
          if (!moved.includes('strip') || !moved.includes('panel'))
            failures.push(`inner containers not scrolled on the snapshot: ${JSON.stringify(held.innerHeld)}`);
        }
        if (cell.prewarm === 'resize')
          held = await waitState(
            udid,
            'the held snapshot to be resized',
            (s) => typeof s.resizedAtMs === 'number' || isDone(s),
          );
        if (cell.heldFold && held.phase === 'frame') {
          // Unfold / fold with the snapshot on screen and JS held: the view gets the other
          // screen's size and the snapshot must be laid out again for it before anyone sees it.
          // `envLog`: every viewport the view laid out at (the last one is now).
          report.heldBeforeFold = held;
          const now = (s: State) => JSON.stringify((s.envLog ?? []).at(-1)?.slice(0, 2) ?? null);
          const before = now(held);
          await device.fold(cell.heldFold);
          held = await waitState(
            udid,
            `the held snapshot on the ${cell.heldFold} screen`,
            (s) => now(s) !== before || isDone(s),
          );
          await pause(SETTLE_MS);
          held = readState(udid) ?? held;
          report.heldViewport = now(held);
          if (now(held) === before)
            failures.push(`the view kept its ${before} viewport after the ${cell.heldFold} pose`);
        }
        report.held = held;
        report.cacheOutcome = held.cache;
        if (cell.prewarm) {
          const want = PREWARM_OUTCOME[cell.prewarm];
          if (!held.prewarm) failures.push(`no prewarm outcome reported (state ${JSON.stringify(held)})`);
          else if (!want.includes(held.prewarm))
            failures.push(`prewarm outcome ${held.prewarm}, expected ${want.join(' or ')}`);
          if (cell.prewarm === 'resize' && Math.round(held.viewport?.[0]) !== Math.round(viewport[0]) - 2 * RESIZE_PT) {
            failures.push(`held snapshot viewport ${held.viewport}, expected width ${viewport[0] - 2 * RESIZE_PT}`);
          }
        }
        if (
          cell.source === 'cache' &&
          (cell.bakeSize || cell.fold) &&
          held.cache !== 'hit' &&
          held.phase === 'mounted'
        ) {
          // The frame cache is keyed by text size: a frame cached at another size is not drawn,
          // so nothing can flicker (the screen mounts from JS and caches a frame for this size).
          report.note = `frame cached ${cell.fold ? `in the ${cell.fold[0]} pose (another viewport)` : 'at another text size'} was not used (cache miss in ${held.cacheLookupUs} µs): no stale snapshot`;
          // The mount that follows is the first frame then: laid out at this screen's viewport.
          const first = held.firstContentWidth,
            vp = held.viewportWidth;
          if (cell.fold && !(typeof first === 'number' && typeof vp === 'number' && Math.abs(first - vp) <= 0.5)) {
            throw new Error(
              `${cell.name}:\n  - first commit after the miss laid out ${first} pt wide on a ${vp} pt viewport`,
            );
          }
          return;
        }
        if (held.hook !== 1)
          failures.push(
            `app has no e2e hook (state ${JSON.stringify(held)}): rebuild and reinstall the brownfield app`,
          );
        if (held.phase !== 'frame')
          failures.push(
            `no held snapshot: phase ${held.phase} (cache ${held.cache}); the test would compare two live frames`,
          );
        if (!(held.viewsDrawn > 0)) failures.push(`snapshot drew no views (viewsDrawn ${held.viewsDrawn})`);
        if (cell.source === 'cache' && (!cell.fold || cell.heldFold) && held.cache !== 'hit')
          failures.push(`frame cache ${held.cache}, expected hit`);
        // Stored in the other pose: that slot is not this screen's, so it must miss (one lookup)
        // and the bundled snapshot draws.
        if (cell.storeSource && held.cache !== 'miss')
          failures.push(`frame cache ${held.cache}, expected a miss (cached in the ${cell.fold?.[0]} pose)`);
        if (
          cell.source === 'cache' &&
          cell.fold &&
          !cell.heldFold &&
          cell.fold[0] !== cell.fold[1] &&
          held.cache === 'hit'
        ) {
          // The other pose's slot answered for this screen: slots are keyed by viewport.
          failures.push(
            `frame cache hit with the frame cached in the ${cell.fold[0]} pose (expected a miss: another slot)`,
          );
        }
        const sizeName = (z: Size) =>
          z === 'large' ? 'UICTContentSizeCategoryL' : 'UICTContentSizeCategoryAccessibilityL';
        if (held.colorScheme !== cell.scheme) failures.push(`app is in ${held.colorScheme}, cell wants ${cell.scheme}`);
        if (held.contentSize !== sizeName(cell.size))
          failures.push(`app text size ${held.contentSize}, cell wants ${sizeName(cell.size)}`);
        if (cell.example === 'safe-area') {
          // Edge to edge (tests/safe-area): the held snapshot is laid out for the device's
          // env(safe-area-inset-*) already, not for 0. Which edges are inset depends on the device
          // (the 17 Pro: the status bar on top; the folded Duo: the camera on the right, top 0), so
          // only "something is inset" here; after adoption the held insets must equal the live ones.
          const insets: number[] = held.safeInsets ?? [];
          if (!insets.some((v) => v > 0))
            failures.push(
              `held snapshot sent safe-area insets ${JSON.stringify(held.safeInsets ?? null)}: expected the device's insets, not 0`,
            );
        }
        if (cell.example === 'tabs') {
          // The tab bar is chrome of the first screen: on screen in the first committed frame, and
          // the snapshot laid out at the viewport above it (what the held frame shows now).
          const ff = held.firstFrame;
          if (!ff?.tabBar) failures.push(`no UITabBar in the first committed frame (${JSON.stringify(ff ?? null)})`);
          else if (ff.tabBar[2] >= ff.tabBar[3]) {
            // A bottom bar: the page's bottom inset covers it.
            if (!(ff.insetBottom >= ff.tabBar[3] - 0.5))
              failures.push(`first frame: bottom inset ${ff.insetBottom} < tab bar height ${ff.tabBar[3]}`);
          } else if (ff.tabBar[0] > 0 && !(ff.viewport[0] <= ff.tabBar[0] + 0.5)) {
            // A side rail (iPhone Duo, iPad): the page is laid out beside it.
            failures.push(`first frame: page ${ff.viewport[0]} pt wide overlaps the tab rail at x ${ff.tabBar[0]}`);
          }
          if (ff?.coreTabBar?.selected !== 'home')
            failures.push(`first frame tab bar selection ${JSON.stringify(ff?.coreTabBar ?? null)}`);
        }
        if (cell.example === 'video') {
          // Positive evidence: one native box, no platform view while the snapshot is held.
          if (held.nativeBoxes?.length !== 1)
            failures.push(`held snapshot: ${held.nativeBoxes?.length ?? 0} native view boxes, want 1`);
          if (held.nativeAttached !== 0)
            failures.push(`held snapshot: ${held.nativeAttached} platform views attached, want 0 (placeholder only)`);
        }
        if (failures.length) throw new Error(failures.join('\n'));
        await pause(SETTLE_MS);
        if (cell.switchTo) {
          set('appearance', cell.switchTo);
          await pause(SETTLE_MS);
        }
        const snapshot = join(dir, 'snapshot.png');
        const again = join(dir, 'snapshot-again.png');
        // The held snapshot is on screen: find the lit panel now (iPhone Duo).
        if (!cell.fold) DISPLAY = litDisplay(udid, dir);
        report.display = DISPLAY;
        captureScreen(udid, snapshot, DISPLAY, 'held snapshot');
        await pause(400);
        captureScreen(udid, again, DISPLAY, 'held snapshot (again)');
        const stillHeld = readState(udid);
        if (stillHeld?.phase !== 'frame')
          failures.push(`hydration was not held: phase ${stillHeld?.phase} before the trigger`);

        // The app renders the held window itself too (exact timing, no status bar).
        simctl('spawn', udid, 'notifyutil', '-p', 'com.bakenative.e2e.capture');
        await waitState(
          udid,
          'the in-process capture of the held snapshot',
          (st) => typeof st.heldCapturedAtMs === 'number',
        );

        // 3. Hydrate and capture the adopted frame.
        simctl('spawn', udid, 'notifyutil', '-p', 'com.bakenative.hydrate');
        const after = await waitState(udid, 'adoption', isDone, 20000, 20);
        // Early capture (~EARLY_MS after adoption, by the app's own clock: the simulator shares the
        // host's) catches a transient flash; the settled one catches anything that stays.
        const adoptedAt = typeof after.adoptedAtMs === 'number' ? after.adoptedAtMs : Date.now();
        await pause(Math.max(0, adoptedAt + EARLY_MS - Date.now()));
        const early = join(dir, 'adopted-early.png');
        const earlyStart = Date.now();
        captureScreen(udid, early, DISPLAY, 'early adopted');
        report.earlyCaptureMs = { start: earlyStart - adoptedAt, end: Date.now() - adoptedAt };
        await pause(Math.max(0, adoptedAt + SETTLE_MS - Date.now()));
        const adopted = join(dir, 'adopted.png');
        captureScreen(udid, adopted, DISPLAY, 'adopted');
        const final = readState(udid) ?? after;
        report.adopted = final;
        if (
          cell.example === 'safe-area' &&
          JSON.stringify(final.safeInsets ?? null) !== JSON.stringify(held.safeInsets ?? null)
        )
          failures.push(
            `held snapshot insets ${JSON.stringify(held.safeInsets ?? null)} differ from the adopted view's ${JSON.stringify(final.safeInsets ?? null)}`,
          );
        if (cell.switchTo && final.colorScheme !== cell.switchTo)
          failures.push(`app did not switch to ${cell.switchTo} (${final.colorScheme})`);

        // 4. Verdicts. Native views' boxes are masked (their content is the platform's).
        if (cell.example === 'video') {
          const settled = await waitState(
            udid,
            'the platform view to be attached',
            (s) => (s.nativeAttached ?? 0) >= 1,
            5000,
          );
          report.nativeAttached = settled.nativeAttached;
          report.nativeBoxes = settled.nativeBoxes;
        }
        const masks = [...(held.nativeBoxes ?? []), ...(report.nativeBoxes ?? [])];
        const noise = diffPNG(snapshot, again, { threshold: CHANNEL_THRESHOLD, maskTop: MASK_TOP, masks });
        const diff = diffPNG(snapshot, adopted, {
          threshold: CHANNEL_THRESHOLD,
          maskTop: MASK_TOP,
          masks,
          diffPath: join(dir, 'diff.png'),
        });
        // In-process pair: the held window vs the window 100 ms after adoption (the app's timer).
        const docs = join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Documents');
        await waitState(
          udid,
          'the in-process capture 100 ms after adoption',
          (st) => typeof st.earlyCapturedAtMs === 'number',
        );
        const st = readState(udid) ?? final;
        copyFileSync(join(docs, 'bake-e2e-held.png'), join(dir, 'inapp-held.png'));
        copyFileSync(join(docs, 'bake-e2e-early.png'), join(dir, 'inapp-adopted-100ms.png'));
        const inApp = diffPNG(join(dir, 'inapp-held.png'), join(dir, 'inapp-adopted-100ms.png'), {
          threshold: CHANNEL_THRESHOLD,
          masks,
          diffPath: join(dir, 'diff-inapp-100ms.png'),
        });
        report.inAppCaptureMs = st.earlyCapturedAtMs - st.adoptedAtMs;
        report.inAppDiff = inApp;
        if (inApp.ratio > MAX_DIFF_RATIO) {
          const b = inApp.box;
          failures.push(
            `pixels ${report.inAppCaptureMs} ms after adoption (in-app capture): ${inApp.changed} px changed` +
              (b ? ` in [${b.x0},${b.y0}]-[${b.x1},${b.y1}]` : '') +
              ` → ${join(dir, 'diff-inapp-100ms.png')}`,
          );
        }
        const earlyDiff = diffPNG(snapshot, early, {
          threshold: CHANNEL_THRESHOLD,
          maskTop: MASK_TOP,
          masks,
          diffPath: join(dir, 'diff-early.png'),
        });
        report.noise = noise;
        report.diff = diff;
        report.earlyDiff = earlyDiff;
        if (noise.ratio > MAX_DIFF_RATIO)
          failures.push(
            `the held snapshot itself is not still (${noise.changed} px changed in 400 ms): animation or caret on screen`,
          );
        if (final.phase !== 'adopted')
          failures.push(
            `phase ${final.phase} (mismatch: ${final.mismatch || '-'}): the snapshot was thrown away and the screen rebuilt`,
          );
        if (final.viewsCreatedOnAdopt > 0) failures.push(`${final.viewsCreatedOnAdopt} view(s) created on adoption`);
        if (cell.example === 'tabs' && !cell.heldFold) {
          // The first committed frame was laid out at the viewport JS ends up with (above the bar)
          // (held-fold cells change the screen on purpose: their per-commit log checks each frame).
          const ff = held.firstFrame;
          if (
            !ff?.viewport ||
            !final.viewport ||
            Math.abs(ff.viewport[1] - final.viewport[1]) > 0.5 ||
            Math.abs(ff.viewport[0] - final.viewport[0]) > 0.5
          ) {
            failures.push(
              `first frame viewport ${JSON.stringify(ff?.viewport ?? null)}, adopted ${JSON.stringify(final.viewport ?? null)}`,
            );
          }
        }
        const check = final.adoptionCheck;
        if (final.phase === 'adopted' && !check)
          failures.push('no in-process adoption check reported (not a DEBUG build?)');
        if (check?.count > 0) failures.push(`in-process check: ${check.count} difference(s); first: ${check.first}`);
        if (diff.ratio > MAX_DIFF_RATIO) {
          const b = diff.box;
          failures.push(
            `pixels: ${diff.changed} px changed (${(diff.ratio * 100).toFixed(3)}% > ${(MAX_DIFF_RATIO * 100).toFixed(3)}%)` +
              (b ? ` in [${b.x0},${b.y0}]-[${b.x1},${b.y1}]` : '') +
              ` → ${join(dir, 'diff.png')}`,
          );
        }
        if (earlyDiff.ratio > MAX_DIFF_RATIO) {
          const b = earlyDiff.box;
          failures.push(
            `pixels right after adoption (${report.earlyCaptureMs.start}–${report.earlyCaptureMs.end} ms): ${earlyDiff.changed} px changed` +
              (b ? ` in [${b.x0},${b.y0}]-[${b.x1},${b.y1}]` : '') +
              ` → ${join(dir, 'diff-early.png')}`,
          );
        }
        if (cell.innerScroll) {
          const a = await waitState(udid, 'the inner offsets after adoption', (s) => !!s.innerAdopted, 5000);
          report.innerHeld = held.innerHeld;
          report.innerAdopted = a.innerAdopted;
          for (const [k, p] of Object.entries(held.innerHeld ?? {}) as [string, number[]][]) {
            const q = a.innerAdopted?.[k];
            if (!q || Math.abs(q[0] - p[0]) > 0.5 || Math.abs(q[1] - p[1]) > 0.5)
              failures.push(`inner container ${k}: offset ${p} on the snapshot, ${q} after adoption`);
          }
        }
        if (cell.fold) {
          // Every frame committed from the first screen to the settled adopted one was laid out
          // at the viewport the view had then (the app's per-commit log): none drawn for the
          // other pose's screen, not even for one frame.
          const log = readState(udid) ?? final;
          report.frameLog = log.frameLog;
          if (!Array.isArray(log.frameLog) || log.frameLog.length === 0)
            failures.push('no per-frame log (rebuild the app)');
          if ((log.badFrames ?? []).length)
            failures.push(
              `frames laid out for another viewport ([viewport w, h, page width]): ${JSON.stringify(log.badFrames)}`,
            );
          // Opened in the pose it stays in: the first frame already has the adopted viewport.
          const ff = held.firstFrame?.viewport,
            fv = final.viewport;
          if (!cell.heldFold && (!ff || !fv || Math.abs(ff[0] - fv[0]) > 0.5 || Math.abs(ff[1] - fv[1]) > 0.5)) {
            failures.push(`first frame viewport ${JSON.stringify(ff ?? null)}, adopted ${JSON.stringify(fv ?? null)}`);
          }
        }
        if (final.batchesAfterAdopt > 0)
          report.note = `${final.batchesAfterAdopt} batch(es) applied after adoption (effects/timers) before the capture`;
        // Text bitmaps copy kept glyph pixels where the system is one they were measured on. A
        // sampled line is also drawn by Core Text and compared: no comparison found a difference.
        report.glyphPatches = final.glyphPatches;
        if (final.glyphPatches?.selfCheckDisables > 0) {
          failures.push(
            `a text line copied from kept glyph pixels differed from Core Text's drawing: ${JSON.stringify(final.glyphPatches)}`,
          );
        }
      }, (e) => {
        if (e && !failures.includes(e.message)) failures.push(e.message);
        report.failures = failures;
        writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
      });
      if (failures.length) throw new Error(`${cell.name}:\n  - ${failures.join('\n  - ')}`);
    },
  );
}

// A first launch without any first screen (device cache cleared, no app.baked in the
// bundle: what a device build without BAKE_FRAME ships) mounts JS's first commit. It must be laid
// out at the device's viewport from its first frame, not at the core's default (390 pt), which
// on a wide screen (iPhone Duo open, 669 pt) showed one broken frame until the next update.
// FLICKER_FOLD=1: once per pose (closed 466 pt, open 669 pt); otherwise on the current screen.
const MOUNT_POSES: (Pose | null)[] = process.env.FLICKER_FOLD ? ['closed', 'open'] : [null];
const mountCells = ['app', 'showcase'].flatMap((example) =>
  MOUNT_POSES.flatMap((pose) => {
    const repeat = process.env.FLICKER_FOLD ? Math.max(1, Number(process.env.FLICKER_REPEAT ?? 1)) : 1;
    return Array.from({ length: repeat }, (_, i) => ({
      name: `${example}-mount${pose ? `-${pose}` : ''}${repeat > 1 ? `-${i + 1}` : ''}`,
      example,
      pose,
    }));
  }),
);
for (const cell of mountCells.filter((c) => !only || only.some((o) => c.name.includes(o)))) {
  test(
    `first mount at the device viewport: ${cell.name}`,
    { platforms: ['ios'], timeout: 120000, video: 'off' },
    async ({ device }: any) => {
      const udid: string = device.unstable_raw.deviceId;
      const dir = join(ARTIFACTS, cell.name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const report: Record<string, any> = { cell };
      const failures: string[] = [];
      try {
        if (cell.pose ?? POSE) {
          try {
            simctl('terminate', udid, BUNDLE);
          } catch {
            /* not running */
          }
          await device.fold(cell.pose ?? POSE);
        }
        clearState(udid);
        await device.openApp(BUNDLE, {
          relaunch: true,
          launchArguments: [
            '-BakeE2EOpen',
            cell.example,
            '-BakeE2ESource',
            'cache',
            '-BakeE2EClearFrames',
            '1',
            '-BakeHydration',
            'load',
            ...(EXTRA_ARGS[cell.example] ?? []),
          ],
        });
        const done = await waitState(udid, 'the mount', isDone);
        report.state = done;
        if (done.phase !== 'mounted') failures.push(`phase ${done.phase}, expected a mount without a first screen`);
        const first = done.firstContentWidth,
          vp = done.viewportWidth;
        report.firstContentWidth = first;
        report.viewportWidth = vp;
        if (!(typeof first === 'number' && typeof vp === 'number'))
          failures.push(`no widths reported (${first}, ${vp}): rebuild the app`);
        else if (Math.abs(first - vp) > 0.5)
          failures.push(
            `first commit laid out ${first} pt wide on a ${vp} pt viewport (the core's default environment)`,
          );
      } catch (e: any) {
        if (!failures.includes(e.message)) failures.push(e.message);
      } finally {
        report.failures = failures;
        writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
      }
      if (failures.length) throw new Error(`${cell.name}:\n  - ${failures.join('\n  - ')}`);
    },
  );
}
