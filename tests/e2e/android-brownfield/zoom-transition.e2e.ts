import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'e2e';
import { PNG } from 'pngjs';
import { test } from '../android/fixtures.ts';
import { withAnimationScales } from '../support/animation-scale.ts';
import { adbShell } from '../support/device-motion.ts';
import { settled } from '../support/settled.ts';
import { CATALOG, OCTANE_TAB, PKG, apk } from './host.ts';
import { blank, record } from './screen-frames.ts';
import { drawnTile, shiftInFrame } from './tile-place.ts';
import { thumbnail, zoomCycle, zoomFrames } from './zoom-frames.ts';

// BakeNative Navigation's zoom (examples/brownfield-embed's Gallery, a shared element between two
// ExampleActivity windows): a real tap on a grid photo, then back, recorded by the OS
// (screenrecord frames: what SurfaceFlinger composited). In every frame of the open and of the
// return, the photo is the photo, cover-fitted at one rect between the cell and the screen
// (zoom-frames.ts): it grows from the cell's bounds to the screen and shrinks back into the cell,
// moving one way, with in-between sizes, and with no blank, flash, clipped or stretched frame.
//   BROWNFIELD_ZOOM_PHOTO="Across the Water"   the grid photo (its title: the tile's label)
//   BROWNFIELD_ZOOM_RUNS=2                     open / back cycles
//   BROWNFIELD_ZOOM_SLOWDOWN=4                 the animator and transition scales while recording
//                                              (restored after): screenrecord's frames come
//                                              100-300 ms apart on an emulator, the zoom is 300 ms
//   BROWNFIELD_ZOOM_MAX_ERROR=22               the worst mean RGB error of a frame against the
//                                              cover-fitted photo: the zoom's frames measure 2-18 on
//                                              the emulator (the screen-sized photo against the
//                                              cell's detail), a clipped, shifted or missing image 27+
// Artifacts: .e2e/android-brownfield/zoom-transition.json and the raw frames of each run.

const here = dirname(fileURLToPath(import.meta.url));
const artifacts = join(here, '../.e2e/android-brownfield');
const PHOTO = process.env.BROWNFIELD_ZOOM_PHOTO ?? 'Across the Water';
const RUNS = Number(process.env.BROWNFIELD_ZOOM_RUNS ?? 2);
const MAX_ERROR = Number(process.env.BROWNFIELD_ZOOM_MAX_ERROR ?? 22);
const SLOWDOWN = Number(process.env.BROWNFIELD_ZOOM_SLOWDOWN ?? 4);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const opts = { platforms: ['android'], timeout: 900000, video: 'off' } as const;

type Rect = [number, number, number, number];

/** Device-pixel bounds from the E2E session, without registering a second UiAutomation client. */
async function bounds(locator: any): Promise<Rect> {
  await expect(locator).toBeVisible();
  const { x, y, width, height } = (await locator.boundingBox())!;
  return [Math.round(x), Math.round(y), Math.round(width), Math.round(height)];
}

test(
  'android brownfield: the gallery photo zooms from its cell to the screen and back, every frame the photo',
  opts,
  async ({ adb, screen }: any) => {
    mkdirSync(artifacts, { recursive: true });
    const evidenceDir = mkdtempSync(join(artifacts, 'zoom-'));
    await adb.install(apk());
    const serial = process.env.E2E_ANDROID_SERIAL!;
    const sh = (cmd: string) => adb.shell(cmd);
    const [screenW, screenH] = (await sh('wm size'))
      .match(/(\d+)x(\d+)\s*$/m)!
      .slice(1)
      .map(Number);
    // A third of the display: enough pixels for the photo, small enough for every frame.
    const scale = 1 / 3;
    const size = `${Math.round(screenW * scale)}x${Math.round(screenH * scale)}`;
    const toFrame = (r: Rect): Rect => r.map((v) => v * scale) as Rect;
    const results: any[] = [];
    const slow = { animator: SLOWDOWN, transition: SLOWDOWN };
    const settings = adbShell(serial, process.env.E2E_ADB_SERVER_SOCKET || undefined);
    try {
      await sh('input keyevent KEYCODE_WAKEUP');
      for (let run = 0; run < RUNS; run++) {
        await sh(`am force-stop ${PKG}`);
        // Only a renderer's tab lists the gallery, below its catalog rows. The home without one shows categories.
        await sh(`am start -W -n ${CATALOG} ${OCTANE_TAB}`);
        const entry = screen.getByText('BakeNative Navigation', { exact: true });
        await screen.scrollUntilVisible(entry, { direction: 'down', timeout: 90000 });
        const row = await bounds(entry);
        await sh(`input tap ${row[0] + (row[2] >> 1)} ${row[1] + (row[3] >> 1)}`);
        const tile = screen.getByLabel(PHOTO, { exact: true });
        const early = await bounds(tile);
        // The gallery opens with a motion. It rests when two readings agree on the cell and on the whole screen.
        const { cell, png } = await settled(
          async () => ({ cell: await bounds(tile), png: Buffer.from(await adb.screencap()).toString('base64') }),
          () => pause(200),
        );
        // The cell at the display's full resolution: the reference the frames are compared with.
        const shot = PNG.sync.read(Buffer.from(png, 'base64'));
        const rgb = Buffer.alloc(shot.width * shot.height * 3);
        for (let i = 0, j = 0; i < shot.data.length; i += 4, j += 3) shot.data.copy(rgb, j, i, i + 3);
        const still = { width: shot.width, height: shot.height, stride: shot.width * 3, data: rgb };
        const drawn = drawnTile(still, cell);
        const thumb = thumbnail(still, cell, 128);
        const evidence = join(evidenceDir, `run-${run + 1}`);
        const { tapMs, frames } = await withAnimationScales(settings, slow, async () => {
          const rec = record(serial, { size, evidence });
          let tapMs = 0;
          let frames: any[];
          try {
            await rec.started;
            await pause(400);
            tapMs = performance.now();
            await sh(`input tap ${cell[0] + (cell[2] >> 1)} ${cell[1] + (cell[3] >> 1)}`);
            await pause(3000);
            await sh('input keyevent KEYCODE_BACK');
            await pause(3000);
          } finally {
            frames = await rec.stop();
          }
          return { tapMs, frames };
        });
        // The reported cell must be where the tile is drawn, or every comparison below starts at a wrong place.
        const late = await bounds(tile);
        const shift = shiftInFrame(frames[0], still, drawn);
        const place = { cell, drawn, shift, early, late };
        console.log(`  run ${run + 1}: ${JSON.stringify(place)}`);
        // The photo screen is edge to edge: the photo fills the display (100vh, object-fit: cover).
        const full: Rect = [0, 0, screenW, screenH];
        const from = toFrame(cell);
        const to = toFrame(full);
        // Split by what the frames show: screenrecord delivers them late and unevenly.
        const { open, back } = zoomCycle(
          zoomFrames(
            frames.filter((f) => f.at > tapMs),
            { from, to, thumb },
          ),
        );
        const blankFrames = frames.filter((f) => f.at > tapMs && blank(f)).length;
        const result = { run, ...place, screen: full, frames: frames.length, blankFrames, open, back, evidence };
        results.push(result);
        const fmt = (t: any) =>
          `${t.between} in-between, max error ${t.maxError}, backwards ${t.backwards}, end ${t.reachedEnd}: ` +
          t.frames.map((s: any) => `${s.p}/${s.error}`).join(' ');
        console.log(`  run ${run + 1}: open ${fmt(open)}`);
        console.log(`  run ${run + 1}: back ${fmt(back)}`);
      }
    } finally {
      const report = JSON.stringify(results, null, 2);
      writeFileSync(join(evidenceDir, 'report.json'), report);
      writeFileSync(join(artifacts, 'zoom-transition.json'), report);
      await sh(`am force-stop ${PKG}`);
      await sh('am start -a android.intent.action.MAIN -c android.intent.category.HOME');
    }
    for (const r of results) {
      const where =
        `run ${r.run + 1}: the product reports the cell at ${r.cell}, the screen shows it at ${r.drawn}, the first recorded ` +
        `frame ${r.shift} px beside that; reported right after the tap: ${r.early}, after the return: ${r.late}`;
      for (const [i, v] of r.cell.entries()) expect(Math.abs(v - r.drawn[i]), where).toBeLessThanOrEqual(1);
      for (const v of r.shift) expect(Math.abs(v), where).toBeLessThanOrEqual(1);
      for (const [name, t] of [
        ['open', r.open],
        ['back', r.back],
      ] as const) {
        const what = `run ${r.run + 1} ${name}`;
        expect(t.reachedEnd, `${what}: the photo reached the ${name === 'open' ? 'screen' : 'cell'}`).toBe(true);
        expect(t.between, `${what}: frames between the cell and the screen`).toBeGreaterThanOrEqual(2);
        expect(
          t.maxError,
          `${what}: every frame shows the photo cover-fitted at one rect (worst mean RGB error)`,
        ).toBeLessThanOrEqual(MAX_ERROR);
        expect(t.backwards, `${what}: the photo moved one way (largest step back)`).toBeLessThanOrEqual(0.08);
      }
      expect(r.blankFrames, `run ${r.run + 1}: blank frames`).toBe(0);
    }
  },
);
