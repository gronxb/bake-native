import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'e2e';
import { simctlArgs, simctlScreenshot } from '@bake-native/testing/simctl';
import { ParityError, expectParity } from '@bake-native/testing/parity';
import { variantOf } from './cell.ts';
import { isFullWindow, windowFault } from './full-window.ts';
import { platformChecks } from './platform.ts';
import { IOS_APP_STAMP, checkInstalled, stampedConfiguration } from './app-stamp.ts';
import { ALL, MUTATIONS, VARIANTS, actionCells, onTarget, scrollCells } from './variants.ts';

// parity5, iOS half: every test variant on the booted simulator against Chromium.
//
// Per cell (variant × light/dark × default/large Dynamic Type):
//   1. warm launch from scratch (the on-device frame cache stores this screen's snapshot)
//   2. relaunch with hydration held (test hook): dump the snapshot frame (viewport PNG)
//   3. `notifyutil -p com.bakenative.hydrate`, wait for adoption, dump the live tree + PNG twice
//      (400 ms apart: must be identical), plus a simctl screenshot for the platform baselines
//   4. Chromium at the reported viewport / scale / scheme; structure, paint, pixels (cell.ts);
//      platform UI (navigation bar, SwiftUI) against per-device baselines (platform.ts)
// Artifacts: .e2e/parity5/ios-<device>/<cell>/ (report.json, *.png, diff-*.png).
// Mutated variants (the self-test) must be caught at the injected nodes; they are expected red.
//   PARITY5_ONLY=app-starter-light  (substring match on the cell name)

const BUNDLE = 'com.bakenative.examples.brownfield';
const here = dirname(fileURLToPath(import.meta.url));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const simctl = (...args: string[]) =>
  execFileSync('xcrun', simctlArgs(...args), {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30000,
  }).trim();
// FLICKER_DISPLAY=<n> names the display; without it, a simulator with several (iPhone Duo) gets the
// one of the app window's size (simctlScreenshot `pixelSize`).
const DISPLAY = process.env.FLICKER_DISPLAY ? [`--display=${process.env.FLICKER_DISPLAY}`] : [];
const SETTLE_MS = 1200;
// PARITY5_IOS_ARGS: extra launch arguments for every launch (UserDefaults switches), e.g.
// '-BakeAppleSharedBoxes 1 -BakeAppleSharedSVG 1' for the shared rasterizer's boxes and SVG.
const EXTRA_ARGS = (process.env.PARITY5_IOS_ARGS ?? '').split(/\s+/).filter(Boolean);

type Size = 'large' | 'accessibility-large';
interface Cell {
  name: string;
  variant: string;
  scheme: 'light' | 'dark';
  size: Size;
  actions?: Array<{ tap?: string; focus?: string; fill?: string; value?: string; key?: string }>;
}
const cells: Cell[] = [];
for (const variant of [...ALL.filter((v) => onTarget(v, 'ios')), ...Object.keys(MUTATIONS)]) {
  const one = (VARIANTS as any)[variant]?.oneCell;
  const sizes: Size[] = MUTATIONS[variant] || one ? ['large'] : ['large', 'accessibility-large'];
  for (const scheme of one ? ['light' as const] : (['light', 'dark'] as const)) {
    for (const size of sizes)
      cells.push({ name: `${variant}-${scheme}-${size === 'large' ? 'text' : 'bigtext'}`, variant, scheme, size });
  }
  for (const { suffix, actions } of actionCells(variant)) {
    cells.push({ name: `${variant}-${suffix}-light-text`, variant, scheme: 'light', size: 'large', actions });
  }
}
const only = process.env.PARITY5_ONLY?.split(',').filter(Boolean);
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;

const docs = (udid: string) => join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Documents');
const readJSON = (f: string) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

async function waitFor<T>(what: string, get: () => T | null | undefined, ms = 30000, poll = 150): Promise<T> {
  const end = Date.now() + ms;
  let last: T | null | undefined = null;
  while (Date.now() < end) {
    last = get();
    if (last) return last;
    await pause(poll);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The report of an expectParity call, passed or not: this test keeps going (the scrolled states of
 *  the cell) and decides at the end, counting every state's failures. */
async function settle(verdict: Promise<any>): Promise<any> {
  try {
    return await verdict;
  } catch (e) {
    if (e instanceof ParityError) return e.report;
    throw e;
  }
}

/** Asks the app for a dump (viewport PNG + tree) and copies both into `dir` as <name>.json/png. */
async function dump(udid: string, dir: string, name: string) {
  const d = docs(udid);
  rmSync(join(d, 'bake-e2e-dump.json'), { force: true });
  simctl('spawn', udid, 'notifyutil', '-p', 'com.bakenative.e2e.dump');
  const j = await waitFor('the in-app dump', () => readJSON(join(d, 'bake-e2e-dump.json')), 15000, 100);
  if (j.dump !== 1) throw new Error('the app has no parity5 dump hook: rebuild (parity5/build.ts --targets ios)');
  const png = join(dir, `${name}.png`);
  writeFileSync(png, readFileSync(join(d, 'bake-e2e-view.png')));
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(j, null, 2));
  return { dump: j, png };
}

// The installed app must be this run's build (app-stamp.ts): checked before every launch. Once
// another install replaced it, every remaining cell stops at once with the same message.
let replaced: string | null = null;
/** Says how that build was made. */
function guardApp(udid: string) {
  if (replaced) throw new Error(replaced);
  try {
    return stampedConfiguration(checkInstalled(udid, BUNDLE, IOS_APP_STAMP));
  } catch (e) {
    replaced = (e as Error).message;
    throw e;
  }
}

const DONE = ['adopted', 'remounted', 'mounted'];
const isDone = (s: any) => s && (DONE.includes(s.phase) || String(s.phase).startsWith('failed'));

for (const cell of selected) {
  test(
    `parity5 ios: ${cell.name}`,
    { platforms: ['ios'], timeout: 240000, video: 'off' },
    async ({ device, screen }: any) => {
      // The proxy exposes a slot id and Simlock assigns a random name. Baselines belong to the model.
      const udid: string = process.env.E2E_IOS_CLOUD_SESSIONS?.trim()
        ? process.env.E2E_IOS_DEVICE!
        : device.unstable_raw.deviceId;
      const {
        devices,
        devicetypes,
      }: {
        devices: Record<string, { udid: string; deviceTypeIdentifier: string; name: string }[]>;
        devicetypes: { identifier: string; name: string }[];
      } = JSON.parse(simctl('list', '--json'));
      const sim = Object.values(devices)
        .flat()
        .find((d) => d.udid === udid);
      const model = devicetypes.find((t) => t.identifier === sim?.deviceTypeIdentifier)?.name ?? sim?.name ?? udid;
      const deviceDir = `ios-${model.replace(/\s+/g, '-')}`;
      const dir = join(here, '../.e2e/parity5', deviceDir, cell.name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const original = { appearance: simctl('ui', udid, 'appearance'), size: simctl('ui', udid, 'content_size') };
      const configuration = guardApp(udid);
      const fullWindow = isFullWindow(cell.name);
      const launch = (args: string[]) => {
        guardApp(udid);
        return device.openApp(BUNDLE, {
          relaunch: true,
          launchArguments: [
            '-BakeE2EOpen',
            cell.variant,
            '-BakeE2ESource',
            'cache',
            '-BakeE2EZeroSafeArea',
            '1',
            ...(fullWindow ? ['-BakeE2EFullWindow', '1'] : []),
            ...EXTRA_ARGS,
            ...args,
          ],
        });
      };
      const failures: string[] = [];
      try {
        simctl(
          'status_bar',
          udid,
          'override',
          '--time',
          '9:41',
          '--batteryState',
          'charged',
          '--batteryLevel',
          '100',
          '--cellularBars',
          '4',
          '--wifiBars',
          '3',
        );
        simctl('ui', udid, 'appearance', cell.scheme);
        simctl('ui', udid, 'content_size', cell.size);
        const state = () => readJSON(join(docs(udid), 'bake-e2e.json'));
        const scroll = async (inner: Record<string, number[]>) => {
          const seq = state()?.innerScrollSeq ?? 0;
          writeFileSync(join(docs(udid), 'bake-e2e-inner-scroll.json'), JSON.stringify(inner));
          simctl('spawn', udid, 'notifyutil', '-p', 'com.bakenative.e2e.innerscroll');
          const sc = await waitFor(
            'the inner scroll',
            () => ((state()?.innerScrollSeq ?? 0) > seq ? state() : null),
            10000,
          );
          if (sc.innerScrollMissing?.length)
            failures.push(`scrolled: no inner scroll container ${sc.innerScrollMissing.join(', ')}`);
          return sc.innerScrolled;
        };
        const clear = () => {
          try {
            rmSync(join(docs(udid), 'bake-e2e.json'), { force: true });
          } catch {
            /* not installed */
          }
        };

        // 1. Warm launch: mounts from scratch, stores the snapshot frame for this scheme / size.
        clear();
        await launch(['-BakeE2EClearFrames', '1', '-BakeHydration', 'load']);
        await waitFor('the frame to be cached', () => (state()?.cache === 'stored' ? state() : null), 60000);

        // 2. Held launch: the snapshot frame alone.
        clear();
        await launch(['-BakeHydration', 'manual']);
        const held = await waitFor('the held snapshot', () => {
          const s = state();
          return s && (s.phase === 'frame' || isDone(s)) ? s : null;
        });
        if (held.hook !== 1) throw new Error(`app has e2e hook ${held.hook}: rebuild (parity5/build.ts --targets ios)`);
        if (held.phase !== 'frame') failures.push(`no held snapshot (phase ${held.phase}, cache ${held.cache})`);
        await pause(SETTLE_MS);
        const snapshot = held.phase === 'frame' ? await dump(udid, dir, 'snapshot') : undefined;
        const fault = fullWindow && snapshot && windowFault(snapshot.dump);
        if (fault) throw new Error(fault);

        // 3. Hydrate; the live tree twice.
        simctl('spawn', udid, 'notifyutil', '-p', 'com.bakenative.hydrate');
        const after = await waitFor('adoption', () => (isDone(state()) ? state() : null), 30000, 50);
        if (after.phase !== 'adopted' && held.phase === 'frame')
          failures.push(`phase ${after.phase} after hydration (mismatch: ${after.mismatch || '-'})`);
        const check = after.adoptionCheck;
        if (check?.count > 0) failures.push(`adoption check: ${check.count} difference(s); first: ${check.first}`);
        // Adoption reuses every first-screen view (BakeView content included); only open
        // <dialog> content may be created then.
        if (after.phase === 'adopted' && after.viewsCreatedOnAdopt > 0)
          failures.push(`${after.viewsCreatedOnAdopt} view(s) created on adoption`);
        const { readyText } = variantOf(cell.variant);
        if (readyText) await expect(screen.getByText(readyText, { exact: true })).toBeVisible({ timeout: 30000 });
        if (cell.actions?.length) {
          const unsupported = cell.actions.filter((a) => !a.tap);
          if (unsupported.length) throw new Error(`parity5 ios: no driver for actions ${JSON.stringify(unsupported)}`);
          await pause(400);
          for (const a of cell.actions) {
            const target = a.tap!;
            const label = target.startsWith('text:') ? target.slice(5) : null;
            const locator = label ? screen.getByText(label, { exact: true }) : screen.getByTestId(target);
            // UIKit omits clipped rows. Reveal the row before tapping it, then restore the
            // index behind the fixed demo, as the Chromium and Android drivers do.
            let restore = false;
            if (label && !(await locator.isVisible())) {
              const { dump: page } = await dump(udid, dir, 'before-tap');
              const row = page.tree.nodes.find((node: { text: string }) => node.text === label);
              if (!row) throw new Error(`No row with text ${label}`);
              const [, y, , height] = row.rect;
              await scroll({ root: [0, Math.max(0, y + (height - page.viewport[1]) / 2)] });
              restore = true;
            }
            // A tap on a disabled target does nothing: the picture would show the state before it.
            await expect(locator).toBeEnabled();
            await locator.tap();
            await pause(600);
            if (restore) await scroll({ root: [0, 0] });
          }
        }
        await pause(SETTLE_MS);
        const hydrated = await dump(udid, dir, 'hydrated');
        const hydratedFault = fullWindow && windowFault(hydrated.dump);
        if (hydratedFault) throw new Error(hydratedFault);
        await pause(400);
        const again = await dump(udid, dir, 'hydrated-again');
        const screenShot = join(dir, 'screen.png');
        const [ww, wh] = hydrated.dump.window ?? [0, 0];
        simctlScreenshot(udid, screenShot, {
          args: DISPLAY,
          pixelSize: [ww * hydrated.dump.scale, wh * hydrated.dump.scale],
        });

        // 4. Verdicts: parity5's comparator against Chromium (expectParity), with the failures found
        // above and the platform UI checks (per-device baselines) counted in; it writes report.json.
        // A `hydratedOnly` variant's or stateful action cell's snapshot frame is not compared: JS
        // opens its overlays after the first commit / user action (as on macOS, Windows and Android).
        const hydratedOnly = !!variantOf(cell.variant).hydratedOnly || !!cell.actions?.length;
        const report = await settle(
          expectParity({
            dir,
            platform: 'ios',
            variant: cell.variant,
            actions: cell.actions,
            hydrated: { ...hydrated, dump2: again.dump, png2: again.png },
            snapshot: hydratedOnly ? undefined : snapshot,
            meta: {
              device: model,
              udid,
              os: hydrated.dump.os,
              configuration,
              cell: cell.name,
              contentSize: hydrated.dump.contentSize,
              ...(fullWindow ? { systemBars: 'hidden', window: hydrated.dump.window } : {}),
              adoptionCheck: check ?? null,
            },
            failures: [...failures],
            after: (r: any) => {
              const platform = platformChecks({
                platform: 'ios',
                device: model,
                variant: cell.variant,
                cell: cell.name,
                dump: hydrated.dump,
                screen: screenShot,
                dir,
              });
              r.platformUI = platform;
              return platform.failures;
            },
          }),
        );
        failures.splice(0, failures.length, ...report.failures);

        // The same screen after its inner scroll containers were scrolled as the user would
        // (their scroll events reach JS), against Chromium with the same scrollLeft / scrollTop.
        // Every scroll state (`scrollCells`: the sticky cases have several), on the light cells.
        for (const { suffix, innerScroll: inner } of cell.scheme === 'light' ? scrollCells(cell.variant) : []) {
          const sdir = join(here, '../.e2e/parity5', deviceDir, `${cell.name}-${suffix}`);
          rmSync(sdir, { recursive: true, force: true });
          mkdirSync(sdir, { recursive: true });
          const innerScrolled = await scroll(inner);
          await pause(SETTLE_MS);
          const scrolled = await dump(udid, sdir, 'hydrated');
          await pause(400);
          const scrolledAgain = await dump(udid, sdir, 'hydrated-again');
          const sr = await settle(
            expectParity({
              dir: sdir,
              platform: 'ios',
              variant: cell.variant,
              innerScroll: inner,
              hydrated: { ...scrolled, dump2: scrolledAgain.dump, png2: scrolledAgain.png },
              meta: {
                device: model,
                udid,
                os: scrolled.dump.os,
                configuration,
                cell: `${cell.name}-${suffix}`,
                innerScrolled,
              },
            }),
          );
          failures.push(...sr.failures.map((f: string) => `${suffix}: ${f}`));
        }
      } catch (e: any) {
        failures.push(e.message);
        if (!existsSync(join(dir, 'report.json')))
          writeFileSync(
            join(dir, 'report.json'),
            JSON.stringify({ platform: 'ios', variant: cell.variant, cell: cell.name, failures }, null, 2),
          );
      } finally {
        simctl('ui', udid, 'appearance', original.appearance);
        simctl('ui', udid, 'content_size', original.size);
        simctl('status_bar', udid, 'clear');
      }
      // Self-test cells are red by construction: they pass when every injected difference was
      // reported at its node.
      if (MUTATIONS[cell.variant]) {
        const r = readJSON(join(dir, 'report.json'));
        if (!r?.selftest?.startsWith('all'))
          throw new Error(
            `${cell.name}: self-test ${r?.selftest ?? 'did not run'}\n  - ${failures.slice(0, 6).join('\n  - ')}`,
          );
        return;
      }
      if (failures.length)
        throw new Error(
          `${cell.name}:\n  - ${failures.slice(0, 12).join('\n  - ')}${failures.length > 12 ? `\n  … ${failures.length - 12} more in report.json` : ''}`,
        );
    },
  );
}
