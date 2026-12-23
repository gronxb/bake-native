import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'e2e';
import { PNG } from 'pngjs';
import { ParityError, expectParity } from '@bake-native/testing/parity';
import { variantOf } from './cell.ts';
import { captureFailures } from './inputs.ts';
import { platformChecks } from './platform.ts';
import {
  MUTATIONS,
  VARIANTS,
  WINDOWS_NOT_APPLICABLE,
  WINDOWS_VARIANTS,
  actionCells,
  out,
  scrollCells,
} from './variants.ts';

// parity5, Windows leg (pipeline.windows.config.ts, target `windows-parity5`, run on the PC with
// `pnpm --filter @bake-native/e2e-tests parity5:windows`): every test variant in the parity5
// test host (bake-host-gpui's `bakenative-parity5`, staged by parity5/build.ts --targets
// web,windows) at the phone / tablet / desktop client sizes, light and dark, against Playwright
// Chromium on the same machine at the same viewport and device scale.
//
// Per cell:
//   1. `app.open(link)`: the engine server launches the host with the cell's arguments (the
//      link's query) and `--external-capture`;
//   2. the host stops at each capture (the held snapshot frame, the hydrated screen twice,
//      400 ms apart) and this test takes it with `app.screenshot` (the engine's probe:
//      PrintWindow of the window's client area, which is the page: the host draws no title bar);
//   3. the host writes its dumps (the core's laid-out tree, the adoption check, its errors);
//   4. `expectParity` judges the cell against Chromium (parity5's comparator, unchanged), with
//      the host's failures and the platform UI checks counted in.
// Artifacts: .e2e/parity5/windows/<cell>/ (report.json, *.png, diff-*.png), as before.
// Self-test cells (mutated variants) pass when every injected difference was caught.
//   PARITY5_ONLY=app-starter   only the cells whose name contains one of these (comma separated)
// swift-ui and tabs are not Windows variants (WINDOWS_NOT_APPLICABLE); Windows has no Dynamic Type.

const here = dirname(fileURLToPath(import.meta.url));
/** Same client sizes as the macOS cells. */
const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] } as const;
type Size = keyof typeof SIZES;
interface Cell {
  name: string;
  variant: string;
  scheme: 'light' | 'dark';
  size: Size;
  innerScroll?: Record<string, [number, number]>;
  actions?: Array<{ tap?: string; focus?: string; fill?: string; value?: string; key?: string }>;
}

const cells: Cell[] = [];
for (const variant of [...WINDOWS_VARIANTS, ...Object.keys(MUTATIONS)]) {
  const one = MUTATIONS[variant] || (VARIANTS as any)[variant]?.oneCell;
  const sizes: Size[] = one ? ['phone'] : (Object.keys(SIZES) as Size[]);
  const schemes = (VARIANTS as any)[variant]?.oneCell ? (['light'] as const) : (['light', 'dark'] as const);
  for (const scheme of schemes)
    for (const size of sizes) cells.push({ name: `${variant}-${scheme}-${size}`, variant, scheme, size });
  // The same screen again after the page (`root`) and its inner scroll containers were scrolled
  // (sticky / fixed views must have moved as in Chromium), once per scroll state.
  for (const { suffix, innerScroll } of scrollCells(variant)) {
    for (const size of sizes)
      cells.push({ name: `${variant}-${suffix}-light-${size}`, variant, scheme: 'light', size, innerScroll });
  }
  for (const { suffix, actions } of actionCells(variant)) {
    cells.push({ name: `${variant}-${suffix}-light-phone`, variant, scheme: 'light', size: 'phone', actions });
  }
}
const only = process.env.PARITY5_ONLY?.split(',').filter(Boolean);
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

/**
 * Takes every capture the host asks for (`<name>.wait` in `raw`) with the engine's screenshot,
 * until `done` exists. Returns the names captured, in order.
 */
async function serveCaptures(app: any, raw: string, done: string, timeoutMs = 90000): Promise<string[]> {
  const taken: string[] = [];
  const end = Date.now() + timeoutMs;
  while (!existsSync(join(raw, done))) {
    if (Date.now() > end)
      throw new Error(
        `the parity5 host did not write ${done} within ${timeoutMs / 1000} s (captured: ${taken.join(', ') || 'nothing'})`,
      );
    const waiting = existsSync(raw) ? readdirSync(raw).filter((f) => f.endsWith('.wait')) : [];
    for (const w of waiting) {
      const name = w.slice(0, -'.wait'.length);
      const shot: string = await app.screenshot(name);
      copyFileSync(shot, join(raw, `${name}.png`));
      rmSync(join(raw, w), { force: true });
      taken.push(name);
    }
    await pause(waiting.length ? 0 : 50);
  }
  return taken;
}

for (const c of selected) {
  test(
    `parity5 windows: ${c.name}`,
    { platforms: ['windows-parity5'], timeout: 240000, video: 'off' },
    async ({ app }: any) => {
      const dir = join(here, '../.e2e/parity5/windows', c.name);
      rmSync(dir, { recursive: true, force: true });
      const raw = join(dir, 'raw');
      mkdirSync(raw, { recursive: true });
      const failures: string[] = [];
      const pngSize = (name: string) => {
        const { width, height } = PNG.sync.read(readFileSync(join(raw, `${name}.png`)));
        return [width, height];
      };
      const bundle = join(out, 'variants', c.variant, 'dist/windows');
      const query = new URLSearchParams({ bundle, size: SIZES[c.size].join('x'), scheme: c.scheme, out: raw });
      if (c.innerScroll)
        query.set(
          'inner-scroll',
          Object.entries(c.innerScroll)
            .map(([id, [x, y]]) => `${id}=${x},${y}`)
            .join(';'),
        );
      const { readyText } = variantOf(c.variant);
      if (readyText) query.set('ready-text', readyText);
      if (c.actions) query.set('actions', JSON.stringify(c.actions));
      query.set('external-capture', '');
      let report: any;
      try {
        await app.open(`cell?${query}`);
        const taken = await serveCaptures(app, raw, 'hydrated-again.json');
        const dump = read(join(raw, 'hydrated.json'));
        const dump2 = read(join(raw, 'hydrated-again.json'));
        // A scrolled cell's hydrated screen is not the snapshot's (the user scrolled after adoption),
        // nor is a `hydratedOnly` variant's (JS opens popovers after the first commit).
        const hydratedOnly = !!variantOf(c.variant).hydratedOnly;
        const snapshot =
          !c.innerScroll && !c.actions && !hydratedOnly && existsSync(join(raw, 'snapshot.json'))
            ? { dump: read(join(raw, 'snapshot.json')), png: join(raw, 'snapshot.png') }
            : undefined;
        if (!snapshot && !c.innerScroll && !c.actions && !hydratedOnly)
          failures.push('no snapshot frame (the bundle has no app.baked)');
        if (snapshot && !taken.includes('snapshot')) failures.push('the snapshot frame was not captured by the engine');
        if (snapshot && dump.phase !== 'adopted')
          failures.push(`phase ${dump.phase} after hydration (mismatch: ${dump.launch?.detail || '-'})`);
        const check =
          dump.adoption?.visible_differences > 0
            ? { count: dump.adoption.visible_differences, first: String(dump.adoption.check).split('\n')[0] }
            : null;
        if (check) failures.push(`adoption check: ${check.count} difference(s); first: ${check.first}`);
        if (dump.errors?.length) failures.push(`host errors: ${dump.errors.slice(0, 2).join(' | ')}`);
        // The host draws the navigation bar inside the page, so the page is the whole client area. The
        // dump repeats the size it was asked for; only the captures show the window's real size.
        const expectViewport: [number, number] = [...SIZES[c.size]];
        failures.push(
          ...captureFailures(
            expectViewport,
            dump.scale,
            taken.map((name) => ({ name, size: pngSize(name) })),
          ),
        );
        try {
          report = await expectParity({
            dir,
            platform: 'windows',
            variant: c.variant,
            expectViewport,
            innerScroll: c.innerScroll,
            actions: c.actions,
            hydrated: { dump, png: join(raw, 'hydrated.png'), dump2, png2: join(raw, 'hydrated-again.png') },
            snapshot,
            meta: {
              device: 'Windows',
              os: dump.os,
              cell: c.name,
              size: c.size,
              adoptionCheck: check,
              launch: dump.launch,
              capture: 'engine',
            },
            failures,
            // Platform UI: the native navigation bar above the page (masked from the comparison: it
            // is outside the view), against the per-device baseline image plus structure.
            after: (r: any) => {
              if (!variantOf(c.variant).platformUI) return [];
              r.platformUI = platformChecks({
                platform: 'windows',
                device: 'Windows',
                variant: c.variant,
                cell: c.name,
                dir,
                dump: { ...dump, window: SIZES[c.size] },
                screen: join(raw, 'hydrated-screen.png'),
              });
              return r.platformUI.failures;
            },
          });
        } catch (e) {
          if (e instanceof ParityError) report = e.report;
          throw e;
        }
      } catch (e: any) {
        if (!report) {
          failures.push(String(e.message).trim());
          writeFileSync(
            join(dir, 'report.json'),
            JSON.stringify({ platform: 'windows', variant: c.variant, cell: c.name, failures }, null, 2),
          );
        }
        throw e;
      }
    },
  );
}

test(
  'parity5 windows: SwiftUI and the native tab bar are not Windows variants',
  { platforms: ['windows-parity5'] },
  async () => {
    // Kept as one visible line in the run, as the old harness printed `n/a` per variant.
    if (WINDOWS_NOT_APPLICABLE.some((v) => WINDOWS_VARIANTS.includes(v)))
      throw new Error('a not-applicable variant is in the Windows matrix');
  },
);
