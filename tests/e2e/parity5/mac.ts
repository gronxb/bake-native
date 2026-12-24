#!/usr/bin/env node
// parity5, macOS half: every test variant in the parity5 macOS host (mac/, Debug) at the
// phone / tablet / desktop window sizes, light and dark, against Chromium at the same viewport and
// device scale (cell.ts). Artifacts: tests/e2e/.e2e/parity5/mac/<cell>/.
//   node tests/e2e/parity5/mac.ts [--only app-starter-dark]
// macOS has no Dynamic Type (the large-text axis is iOS only) and no on-device frame cache. The
// bundles are baked (--bake): the host holds hydration, captures the snapshot frame, then hydrates,
// so both the snapshot frame and the hydrated screen are compared (and with each other: flicker).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, variantOf } from './cell.ts';
import { platformChecks } from './platform.ts';
import { pruneCellArtifacts } from './sweep-artifacts.ts';
import {
  ALL,
  MAC_NOT_APPLICABLE,
  MUTATIONS,
  VARIANTS,
  actionCells,
  onTarget,
  out,
  repo,
  scrollCells,
} from './variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };
const argv = process.argv.slice(2);
const prune = argv.includes('--prune') || process.env.PARITY5_PRUNE === '1';
const only = (argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : process.env.PARITY5_ONLY)
  ?.split(',')
  .filter(Boolean);

const cells = [];
const compared = ALL.filter((v) => !MAC_NOT_APPLICABLE.includes(v) && onTarget(v, 'mac'));
for (const variant of [...compared, ...Object.keys(MUTATIONS)]) {
  const one = MUTATIONS[variant] || VARIANTS[variant]?.oneCell;
  const sizes = one ? ['phone'] : Object.keys(SIZES);
  for (const scheme of VARIANTS[variant]?.oneCell ? ['light'] : ['light', 'dark'])
    for (const size of sizes) cells.push({ name: `${variant}-${scheme}-${size}`, variant, scheme, size });
  // The same screen again after the page (`root`) and its inner scroll containers were
  // scrolled (sticky / fixed views must have moved as in Chromium), once per scroll state.
  for (const { suffix, innerScroll } of scrollCells(variant)) {
    for (const size of sizes)
      cells.push({ name: `${variant}-${suffix}-light-${size}`, variant, scheme: 'light', size, innerScroll });
  }
  for (const { suffix, actions } of actionCells(variant)) {
    cells.push({ name: `${variant}-${suffix}-light-phone`, variant, scheme: 'light', size: 'phone', actions });
  }
}
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;
const targetDir = process.env.CARGO_TARGET_DIR ? process.env.CARGO_TARGET_DIR : join(repo, 'native/rust/target');
const host = join(targetDir, 'release', 'bakenative-parity5');
if (!existsSync(host)) throw new Error(`${host} missing: node tests/e2e/parity5/build.ts --targets web,mac`);

const results = [];
for (const c of selected) {
  const dir = join(here, '../.e2e/parity5/mac', c.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const raw = join(dir, 'raw');
  const failures = [];
  let report;
  try {
    const bundle = join(out, 'variants', c.variant, 'dist/mac');
    const scrollArgs = c.innerScroll
      ? [
          '--inner-scroll',
          Object.entries(c.innerScroll)
            .map(([id, [x, y]]) => `${id}=${x},${y}`)
            .join(';'),
        ]
      : [];
    const actionArgs = c.actions ? ['--actions', JSON.stringify(c.actions)] : [];
    const { readyText } = variantOf(c.variant);
    const readyArgs = readyText ? ['--ready-text', readyText] : [];
    execFileSync(
      host,
      [
        '--bundle',
        bundle,
        '--size',
        SIZES[c.size].join('x'),
        '--scheme',
        c.scheme,
        '--out',
        raw,
        ...scrollArgs,
        ...readyArgs,
        ...actionArgs,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000 },
    );
    const dump = JSON.parse(readFileSync(join(raw, 'hydrated.json'), 'utf8'));
    const dump2 = JSON.parse(readFileSync(join(raw, 'hydrated-again.json'), 'utf8'));
    // The baked snapshot frame, held before hydration (absent when the bundle has none).
    // A scrolled or stateful-action cell's hydrated screen is not the snapshot's (the user
    // scrolled or interacted after adoption), nor is a `hydratedOnly` variant's.
    const snapshot =
      !c.innerScroll && !c.actions && !variantOf(c.variant).hydratedOnly && existsSync(join(raw, 'snapshot.json'))
        ? { dump: JSON.parse(readFileSync(join(raw, 'snapshot.json'), 'utf8')), png: join(raw, 'snapshot.png') }
        : undefined;
    report = await judge({
      dir,
      platform: 'mac',
      variant: c.variant,
      expectViewport: SIZES[c.size],
      hydrated: { dump, png: join(raw, 'hydrated.png'), dump2, png2: join(raw, 'hydrated-again.png') },
      snapshot,
      innerScroll: c.innerScroll,
      actions: c.actions,
      meta: { device: 'macOS', os: dump.os, cell: c.name, size: c.size, systemScrollerStyle: dump.systemScrollerStyle },
    });
    failures.push(...report.failures);
    // Baselines per display scale: the 1x ones (baselines/mac-macOS) are a 2x display's half size.
    const device = dump.scale > 1 ? `macOS-${dump.scale}x` : 'macOS';
    const platform = platformChecks({
      platform: 'mac',
      device,
      variant: c.variant,
      cell: c.name,
      dir,
      dump: { ...dump, window: dump.viewport },
      screen: join(raw, 'hydrated.png'),
    });
    failures.push(...platform.failures);
    report.platformUI = platform;
    if (report.caught) {
      const missed = report.caught.filter((x) => !x.caught);
      report.selftest = missed.length
        ? 'NOT CAUGHT: ' + missed.map((m) => m.what).join(', ')
        : 'all injected differences caught';
    }
    report.failures = failures;
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
    if (prune) pruneCellArtifacts(dir, report);
  } catch (e) {
    failures.push(String(e.stderr || e.message).trim());
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify({ platform: 'mac', variant: c.variant, cell: c.name, failures }, null, 2),
    );
  }
  const verdict = MUTATIONS[c.variant]
    ? report?.selftest?.startsWith('all')
      ? '✓ caught'
      : '✗ NOT CAUGHT'
    : failures.length
      ? '✗ differs'
      : '✓ same';
  console.log(`${verdict.padEnd(13)} mac ${c.name.padEnd(36)} ${failures[0]?.slice(0, 150) ?? ''}`);
  results.push({
    cell: c.name,
    ok: MUTATIONS[c.variant] ? !!report?.selftest?.startsWith('all') : !failures.length,
    mutation: !!MUTATIONS[c.variant],
  });
}
const bad = results.filter((r) => !r.ok);
console.log(
  `\nmac: ${results.length - bad.length}/${results.length} cells same as Chromium (self-test cells: injected differences caught)`,
);
process.exitCode = bad.length ? 1 : 0;
void repo;
