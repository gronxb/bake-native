import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '../android/fixtures.ts';
import { diffPNG } from './pixels.ts';

// Android: a first screen nobody can see change, on large and resized screens
// (pipeline.android-legs.config.ts on this machine's emulator, pipeline.android-legs-pc.config.ts for the PC's).
// Uses the parity5 Android test host (Parity5Activity, debug APK) and the parity5 variants
// (frozen clock, no animations: the screen does not change by itself), built by
// `node tests/e2e/parity5/build.ts --targets web,android`. The device is driven through the
// `adb` fixture (display and font scale overrides, bundle pushes, the activity's intents and
// broadcasts); the frames are the in-app PixelCopy dumps and `screencap`, at device pixels.
//
// mount   the bundle without app.baked (a first launch with no snapshot): JS's first commit mounts.
//         It must be laid out at the view's viewport from its first buffer (the first `Root` op's
//         page width = the view's width; the core's default is 390), and the first frame drawn
//         with the page must equal the settled screen (in-app PixelCopy of both, exact: 2/255).
// baked   navigation with its baked snapshot, hydrated at idle as in an app: the first frame (the
//         header bar from the snapshot's Header op, the page under it) must equal the settled one.
// held    the baked snapshot on screen, hydration held, the view resized (a fold / unfold before
//         JS ran), then hydrated: the held frame at the new size must equal the hydrated screen
//         (screencap of both, exact) and adoption must create no views.
// cache   the on-device frame cache: a bundle without app.baked mounts once with the
//         cache on (JS's first commit written as a v4 snapshot of that size slot), then launches
//         again: the cached first screen must be drawn before JS, equal the settled screen and be
//         adopted with no views created. With `display2` the second launch is another size: a
//         miss (mounted, never the other size's frame).
// prewarm the bundle prewarmed (BakeNative.prewarm) for a W×H dp view and ready before the
//         view opens: the outcome must be `hit` at the same size and `relayout` at another one,
//         no Hermes runtime may exist while prewarmed (bake_vm_count), and the
//         first frame must equal the settled screen with no views created at adoption.
// Every kind runs in the light scheme; the cells ending in -dark repeat some in the dark one.
// The cells ending in -font<N> run at system font size N (`settings put system font_scale`, the
// host's FontScale): the snapshot is baked at 1, so the core cascades the hosts that depend on the
// text size there, and the first frame must still equal the settled screen with no views created.
// Displays: phone (the AVD's own 1080×2400 @420), unfolded (2208×1840 @420, a foldable's inner
// screen), tablet (1640×2560 @320). The display and the font scale are restored when the worker
// ends. Artifacts: .e2e/flicker/android/<cell>/ (report.json, the frames, diff.png).
//   FLICKER_ONLY=mount,held     only the cells whose name contains one of these (comma separated)
//   FLICKER_REPEAT=3            how many times each mount cell runs (default 3)

const here = dirname(fileURLToPath(import.meta.url));
/** Same thresholds as the iOS flicker test: 2/255 per channel, at most 0.01% of the pixels. */
const CHANNEL_THRESHOLD = 2;
const MAX_DIFF_RATIO = 0.0001;
const DISPLAYS: Record<string, { display: [number, number] | null; density: number | null }> = {
  phone: { display: null, density: null },
  unfolded: { display: [2208, 1840], density: 420 },
  tablet: { display: [1640, 2560], density: 320 },
};
type Dp = [number, number];
interface Cell {
  name: string;
  kind: 'mount' | 'held' | 'cache' | 'prewarm';
  variant: string;
  display: string;
  display2?: string;
  baked?: boolean;
  badFrame?: boolean;
  scheme?: 'light' | 'dark';
  fontScale?: number;
  size?: Dp;
  resize?: Dp;
  prewarm?: Dp;
  outcome?: string;
  after?: string;
  stageAfter?: string;
  noWait?: boolean;
}

const repeat = Number(process.env.FLICKER_REPEAT ?? 3);
const cells: Cell[] = [];
for (const display of Object.keys(DISPLAYS)) {
  for (const variant of ['app-starter', 'showcase', 'navigation']) {
    for (let i = 1; i <= repeat; i++)
      cells.push({ name: `mount-${variant}-${display}-${i}`, kind: 'mount', variant, display });
  }
  // The baked snapshot, hydration at idle as in an app: its first frame (the header bar from the
  // snapshot's Header op, the page under it) must equal the hydrated screen.
  cells.push({ name: `baked-navigation-${display}`, kind: 'mount', variant: 'navigation', display, baked: true });
}
// A snapshot the core cannot show (a damaged app.baked): the host mounts from JS instead.
cells.push({
  name: 'mount-bad-frame-app-starter-unfolded',
  kind: 'mount',
  variant: 'app-starter',
  display: 'unfolded',
  badFrame: true,
});
// Held snapshot resized: phone → its half height and back to a wide box (fold / unfold).
// (dp sizes whose pixels are whole at 2.625x: multiples of 8 dp)
cells.push({
  name: 'held-resize-app-starter-unfolded',
  kind: 'held',
  variant: 'app-starter',
  display: 'unfolded',
  size: [376, 600],
  resize: [816, 640],
});
cells.push({
  name: 'held-resize-showcase-unfolded',
  kind: 'held',
  variant: 'showcase',
  display: 'unfolded',
  size: [816, 600],
  resize: [376, 600],
});
cells.push({
  name: 'held-resize-app-starter-tablet',
  kind: 'held',
  variant: 'app-starter',
  display: 'tablet',
  size: [600, 900],
  resize: [800, 1100],
});
// Dark: the snapshot carries both schemes; the first frame in dark must equal the hydrated one.
cells.push({
  name: 'baked-navigation-phone-dark',
  kind: 'mount',
  variant: 'navigation',
  display: 'phone',
  baked: true,
  scheme: 'dark',
});
// TabBar: the snapshot's TabBar op shows the bar in the first frame and the page
// is laid out above it in the same pass.
cells.push({ name: 'baked-tabs-phone', kind: 'mount', variant: 'tabs', display: 'phone', baked: true });
cells.push({
  name: 'baked-tabs-phone-dark',
  kind: 'mount',
  variant: 'tabs',
  display: 'phone',
  baked: true,
  scheme: 'dark',
});
cells.push({
  name: 'baked-app-starter-phone-dark',
  kind: 'mount',
  variant: 'app-starter',
  display: 'phone',
  baked: true,
  scheme: 'dark',
});
cells.push({ name: 'baked-app-starter-phone', kind: 'mount', variant: 'app-starter', display: 'phone', baked: true });
// Parity5 images variant: the held snapshot draws the bundle images (decoded off the UI thread)
// and hydration changes no pixel of them. Not `mount` / `baked` cells: an image decodes after the
// first frame that shows its box (as in Chrome), so first frame ≠ settled by design.
cells.push({
  name: 'held-images-phone',
  kind: 'held',
  variant: 'images',
  display: 'phone',
  size: [384, 744],
  resize: [384, 744],
});
cells.push({
  name: 'held-images-phone-dark',
  kind: 'held',
  variant: 'images',
  display: 'phone',
  size: [384, 744],
  resize: [384, 744],
  scheme: 'dark',
});
cells.push({
  name: 'held-resize-images-unfolded',
  kind: 'held',
  variant: 'images',
  display: 'unfolded',
  size: [376, 600],
  resize: [816, 640],
});
// Sticky / fixed views at their scroll-0 positions in the snapshot, adopted unmoved.
cells.push({ name: 'baked-sticky-phone', kind: 'mount', variant: 'sticky', display: 'phone', baked: true });
cells.push({ name: 'mount-sticky-phone', kind: 'mount', variant: 'sticky', display: 'phone' });
cells.push({ name: 'mount-showcase-phone-dark', kind: 'mount', variant: 'showcase', display: 'phone', scheme: 'dark' });
cells.push({
  name: 'held-resize-showcase-unfolded-dark',
  kind: 'held',
  variant: 'showcase',
  display: 'unfolded',
  size: [816, 600],
  resize: [376, 600],
  scheme: 'dark',
});
// On-device frame cache.
for (const scheme of ['light', 'dark'] as const) {
  const sfx = scheme === 'dark' ? '-dark' : '';
  cells.push({
    name: `cache-app-starter-phone${sfx}`,
    kind: 'cache',
    variant: 'app-starter',
    display: 'phone',
    scheme,
  });
  cells.push({
    name: `cache-showcase-unfolded${sfx}`,
    kind: 'cache',
    variant: 'showcase',
    display: 'unfolded',
    scheme,
  });
}
cells.push({ name: 'cache-navigation-phone', kind: 'cache', variant: 'navigation', display: 'phone' });
// A prewarm of a bundle with a cached frame (the default path: both on) must prepare that frame.
cells.push({
  name: 'cache-prewarm-hit-app-starter',
  kind: 'cache',
  variant: 'app-starter',
  display: 'phone',
  size: [384, 744],
  prewarm: [384, 744],
  outcome: 'hit',
});
cells.push({
  name: 'cache-other-size-app-starter',
  kind: 'cache',
  variant: 'app-starter',
  display: 'unfolded',
  display2: 'tablet',
});
// Prewarm: same size (hit), another size (relayout), and a resize while held (scenario d).
for (const scheme of ['light', 'dark'] as const) {
  const sfx = scheme === 'dark' ? '-dark' : '';
  cells.push({
    name: `prewarm-hit-app-starter${sfx}`,
    kind: 'prewarm',
    variant: 'app-starter',
    display: 'phone',
    prewarm: [384, 744],
    size: [384, 744],
    outcome: 'hit',
    scheme,
  });
  cells.push({
    name: `prewarm-relayout-navigation${sfx}`,
    kind: 'prewarm',
    variant: 'navigation',
    display: 'phone',
    prewarm: [384, 600],
    size: [384, 744],
    outcome: 'relayout',
    scheme,
  });
}
cells.push({
  name: 'prewarm-hit-showcase-unfolded',
  kind: 'prewarm',
  variant: 'showcase',
  display: 'unfolded',
  prewarm: [816, 600],
  size: [816, 600],
  outcome: 'hit',
});
cells.push({
  name: 'prewarm-folded-to-unfolded-showcase',
  kind: 'prewarm',
  variant: 'showcase',
  display: 'unfolded',
  prewarm: [376, 600],
  size: [816, 600],
  outcome: 'relayout',
});
// Release triggers: the bundle replaced on disk (dropped, cold open), memory pressure (file level kept).
cells.push({
  name: 'prewarm-bundle-replaced-app-starter',
  kind: 'prewarm',
  variant: 'app-starter',
  display: 'phone',
  prewarm: [384, 744],
  size: [384, 744],
  outcome: undefined,
  after: 'replace',
  stageAfter: 'dropped',
});
cells.push({
  name: 'prewarm-trim-memory-app-starter',
  kind: 'prewarm',
  variant: 'app-starter',
  display: 'phone',
  prewarm: [384, 744],
  size: [384, 744],
  outcome: 'file',
  after: 'trim',
});
// The view opens while the prewarm is still in flight: whatever it finished is taken, any outcome.
cells.push({
  name: 'prewarm-inflight-showcase',
  kind: 'prewarm',
  variant: 'showcase',
  display: 'phone',
  prewarm: [384, 744],
  size: [384, 744],
  outcome: '*',
  noWait: true,
});
cells.push({
  name: 'prewarm-held-resize-app-starter',
  kind: 'held',
  variant: 'app-starter',
  display: 'unfolded',
  size: [376, 600],
  resize: [816, 640],
  prewarm: [376, 600],
  outcome: 'hit',
});
// System text size (FontScale): the baked snapshot, the frame cache, a prewarm and a held resize at
// font sizes other than 1 (Android 14's largest is 2).
for (const fontScale of [1.3, 2]) {
  const sfx = `-font${fontScale}`;
  cells.push({
    name: `baked-app-starter-phone${sfx}`,
    kind: 'mount',
    variant: 'app-starter',
    display: 'phone',
    baked: true,
    fontScale,
  });
  cells.push({
    name: `baked-navigation-phone${sfx}`,
    kind: 'mount',
    variant: 'navigation',
    display: 'phone',
    baked: true,
    fontScale,
  });
}
cells.push({
  name: 'baked-app-starter-phone-dark-font2',
  kind: 'mount',
  variant: 'app-starter',
  display: 'phone',
  baked: true,
  scheme: 'dark',
  fontScale: 2,
});
cells.push({
  name: 'held-resize-app-starter-unfolded-font2',
  kind: 'held',
  variant: 'app-starter',
  display: 'unfolded',
  size: [376, 600],
  resize: [816, 640],
  fontScale: 2,
});
cells.push({
  name: 'cache-app-starter-phone-font2',
  kind: 'cache',
  variant: 'app-starter',
  display: 'phone',
  fontScale: 2,
});
cells.push({
  name: 'prewarm-hit-app-starter-font2',
  kind: 'prewarm',
  variant: 'app-starter',
  display: 'phone',
  prewarm: [384, 744],
  size: [384, 744],
  outcome: 'hit',
  fontScale: 2,
});
const only = process.env.FLICKER_ONLY?.split(',').filter(Boolean);
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const exact = (a: string, b: string, diffPath: string) => {
  const d = diffPNG(a, b, { threshold: CHANNEL_THRESHOLD, diffPath });
  return { ...d, ok: !d.sizeMismatch && d.ratio <= MAX_DIFF_RATIO };
};
const dimensions = (d: any) => d.sizeMismatch ?? `${d.changed} px (${(d.ratio * 100).toFixed(3)}%)`;

/** The cell's system font size, 1 unless it is a -font<N> cell (adb.fontScale reads the device's
 *  value, so one another test file left behind is set back too). */
const setFontScale = (adb: any, f = 1) => adb.fontScale(f);

for (const c of selected) {
  test(
    `flicker android: ${c.name}`,
    { platforms: ['android'], timeout: 240000, video: 'off' },
    async ({ adb, p5 }: any) => {
      const dir = join(here, '../.e2e/flicker/android', c.name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const failures: string[] = [];
      const report: any = { cell: c };
      try {
        await p5.setDisplay(DISPLAYS[c.display]);
        await setFontScale(adb, c.fontScale);
        const o = `flicker/out/${c.name}`;
        const scheme = c.scheme ?? 'light';
        await p5.stop();
        if (c.kind === 'mount' || c.kind === 'cache' || c.kind === 'prewarm') {
          const baked = c.baked || c.kind === 'prewarm';
          const name = `${c.variant}${c.badFrame ? '-badframe' : baked ? '' : '-noframe'}`;
          const bundle = await p5.pushBundle(c.variant, {
            area: 'flicker',
            name,
            frame: !!baked,
            badFrame: !!c.badFrame,
          });
          let extra: Record<string, string | boolean | undefined> = {};
          if (c.kind === 'cache') {
            // First launch: mounts from JS and writes the cache for this slot.
            const o1 = `${o}-first`;
            await p5.start({
              bundle,
              out: o1,
              scheme,
              hold: false,
              cache: true,
              clearCache: true,
              size: c.size?.join('x'),
            });
            const h1 = await p5.waitFile(o1, 'hydrated.json');
            await p5.next();
            await p5.waitFile(o1, 'hydrated-again.json');
            report.first = { phase: h1.phase, frameCache: h1.frameCache };
            if (h1.phase !== 'mounted') failures.push(`first launch: phase ${h1.phase}, expected mounted`);
            if (!h1.frameCache?.some((e: string) => e.startsWith('stored')))
              failures.push(`first launch: frame not cached (${h1.frameCache?.join('; ')})`);
            await p5.stop();
            if (c.display2) await p5.setDisplay(DISPLAYS[c.display2]);
            extra = { cache: true, size: c.size?.join('x'), prewarm: c.prewarm?.join('x') };
          }
          if (c.kind === 'prewarm') {
            extra = {
              prewarm: c.prewarm!.join('x'),
              size: c.size!.join('x'),
              afterPrewarm: c.after,
              ...(c.noWait ? { prewarmWait: false } : {}),
            };
          }
          await p5.start({ bundle, out: o, scheme, hold: false, frames: true, ...extra });
          const h = await p5.waitFile(o, 'hydrated.json');
          await p5.next();
          report.dump = {
            phase: h.phase,
            viewport: h.viewport,
            firstRoot: h.firstRoot,
            document: h.tree.document,
            launch: h.launch,
            frameCache: h.frameCache,
            prewarm: h.prewarm,
          };
          const fromCache = c.kind === 'cache' && !c.display2;
          const want = baked || fromCache ? 'adopted' : 'mounted';
          if (h.phase !== want) failures.push(`phase ${h.phase}, expected ${want} (${h.launch?.detail || '-'})`);
          if (want === 'adopted' && h.launch?.viewsCreated > 0)
            failures.push(`adoption created ${h.launch.viewsCreated} views`);
          if (c.kind === 'cache') {
            const ev: string[] = h.frameCache ?? [];
            if (fromCache && !ev.some((e) => e.startsWith('hit')))
              failures.push(`second launch: no cache hit (${ev.join('; ')})`);
            if (!fromCache && ev.some((e) => e.startsWith('hit')))
              failures.push(`another size hit the cache (${ev.join('; ')})`);
          }
          if (c.prewarm && c.kind === 'cache' && h.prewarm?.outcome !== c.outcome)
            failures.push(`prewarm outcome ${h.prewarm?.outcome}, expected ${c.outcome}`);
          if (c.kind === 'prewarm') {
            const p = h.prewarm ?? {};
            if (c.outcome !== '*' && p.outcome !== c.outcome)
              failures.push(
                `prewarm outcome ${p.outcome}, expected ${c.outcome ?? 'none (no prewarm taken)'} (ready: ${p.stageAtOpen})`,
              );
            if (c.stageAfter && p.stageAfter !== c.stageAfter)
              failures.push(`prewarm ${p.stageAfter} after ${c.after}, expected ${c.stageAfter}`);
            if (!c.noWait && p.vmsAtReady !== 0) failures.push(`${p.vmsAtReady} Hermes runtime(s) while prewarmed`);
          }
          const [first, vpThen] = h.firstRoot ?? [];
          if (typeof first !== 'number') failures.push('no Root op recorded');
          else if (Math.abs(first - h.viewport[0]) > 0.5)
            failures.push(
              `first commit laid out ${first} px wide on a ${h.viewport[0]} px viewport (viewport then: ${vpThen})`,
            );
          if (Math.abs(h.tree.document[0] - h.viewport[0]) > 0.5)
            failures.push(`settled page ${h.tree.document[0]} px wide on a ${h.viewport[0]} px viewport`);
          await p5.pull(o, 'first-frame.png', join(dir, 'first-frame.png'));
          await p5.pull(o, 'settled.png', join(dir, 'settled.png'));
          const d = exact(join(dir, 'first-frame.png'), join(dir, 'settled.png'), join(dir, 'diff.png'));
          report.firstFrameVsSettled = { changed: d.changed, ratio: d.ratio, box: d.box, sizeMismatch: d.sizeMismatch };
          if (!d.ok) failures.push(`first frame ≠ settled screen: ${dimensions(d)}`);
        } else {
          const bundle = await p5.pushBundle(c.variant, { area: 'flicker' });
          await p5.start({
            bundle,
            out: o,
            scheme,
            hold: true,
            size: c.size!.join('x'),
            resize: c.resize!.join('x'),
            prewarm: c.prewarm?.join('x'),
          });
          const snap = await p5.waitFile(o, 'snapshot.json');
          await pause(200);
          await p5.capture(join(dir, 'snapshot.png'), snap.screen);
          await p5.next();
          const h = await p5.waitFile(o, 'hydrated.json');
          await p5.capture(join(dir, 'hydrated.png'), h.screen);
          await p5.next();
          report.dump = {
            phase: h.phase,
            viewport: h.viewport,
            snapshotViewport: snap.viewport,
            launch: h.launch,
            adoption: h.adoption,
            prewarm: h.prewarm,
          };
          if (c.prewarm && h.prewarm?.outcome !== c.outcome)
            failures.push(`prewarm outcome ${h.prewarm?.outcome}, expected ${c.outcome}`);
          if (c.prewarm && h.prewarm?.vmsAtReady !== 0)
            failures.push(`${h.prewarm?.vmsAtReady} Hermes runtime(s) while prewarmed`);
          if (h.phase !== 'adopted') failures.push(`phase ${h.phase} (${h.launch?.detail || '-'})`);
          if (snap.viewport.join() !== c.resize!.join())
            failures.push(`held snapshot viewport ${snap.viewport.join('×')}, resized to ${c.resize!.join('×')}`);
          if (h.launch?.viewsCreated > 0) failures.push(`adoption created ${h.launch.viewsCreated} views`);
          if (h.adoption?.visible_differences > 0)
            failures.push(`adoption check: ${h.adoption.visible_differences} difference(s)`);
          const d = exact(join(dir, 'snapshot.png'), join(dir, 'hydrated.png'), join(dir, 'diff.png'));
          report.snapshotVsHydrated = { changed: d.changed, ratio: d.ratio, box: d.box, sizeMismatch: d.sizeMismatch };
          if (!d.ok) failures.push(`held snapshot ≠ hydrated screen: ${dimensions(d)}`);
        }
      } catch (e: any) {
        failures.push(String(e.stderr || e.message).trim());
      }
      report.failures = failures;
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
      if (failures.length)
        throw new Error(
          `flicker android ${c.name}:\n${failures.map((f) => `  - ${f}`).join('\n')}\n  artifacts: ${dir}`,
        );
    },
  );
}
