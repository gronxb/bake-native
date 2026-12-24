#!/usr/bin/env node
// parity5, Windows GPUI leg: runs every Windows test variant in `bakenative-parity5.exe`
// (bake-host-gpui, DirectX 11, PrintWindow capture) at phone / tablet / desktop sizes, light & dark,
// against Playwright Chromium on the same machine (cell.ts).
// Artifacts: tests/e2e/.e2e/parity5/windows/<cell>/.
//   node tests/e2e/parity5/windows.ts [--only app-starter-light-phone]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, variantOf } from './cell.ts';
import { platformChecks } from './platform.ts';
import { pruneCellArtifacts } from './sweep-artifacts.ts';
import { MUTATIONS, VARIANTS, WINDOWS_VARIANTS, actionCells, out, repo, scrollCells } from './variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };
const argv = process.argv.slice(2);
const prune = argv.includes('--prune') || process.env.PARITY5_PRUNE === '1';
const only = (argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : process.env.PARITY5_ONLY)
  ?.split(',')
  .filter(Boolean);

const cells = [];
for (const variant of [...WINDOWS_VARIANTS, ...Object.keys(MUTATIONS)]) {
  const one = MUTATIONS[variant] || VARIANTS[variant]?.oneCell;
  const sizes = one ? ['phone'] : Object.keys(SIZES);
  const schemes = VARIANTS[variant]?.oneCell ? ['light'] : ['light', 'dark'];
  for (const scheme of schemes)
    for (const size of sizes) cells.push({ name: `${variant}-${scheme}-${size}`, variant, scheme, size });
  for (const { suffix, innerScroll } of scrollCells(variant)) {
    for (const size of sizes)
      cells.push({ name: `${variant}-${suffix}-light-${size}`, variant, scheme: 'light', size, innerScroll });
  }
  for (const { suffix, actions } of actionCells(variant)) {
    cells.push({ name: `${variant}-${suffix}-light-phone`, variant, scheme: 'light', size: 'phone', actions });
  }
}
const selected = only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells;
const host = join(out, 'windows-host', 'bakenative-parity5.exe');
if (!existsSync(host)) throw new Error(`${host} missing: node tests/e2e/parity5/build.ts --targets web,windows`);

const results = [];
for (const c of selected) {
  const dir = join(here, '../.e2e/parity5/windows', c.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const raw = join(dir, 'raw');
  const failures = [];
  let report;
  try {
    const bundle = join(out, 'variants', c.variant, 'dist/windows');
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
      { stdio: ['ignore', 'ignore', 'pipe'], timeout: 90000 },
    );
    const dump = JSON.parse(readFileSync(join(raw, 'hydrated.json'), 'utf8'));
    const dump2 = JSON.parse(readFileSync(join(raw, 'hydrated-again.json'), 'utf8'));
    const snapshot =
      !c.innerScroll && !c.actions && !variantOf(c.variant).hydratedOnly && existsSync(join(raw, 'snapshot.json'))
        ? { dump: JSON.parse(readFileSync(join(raw, 'snapshot.json'), 'utf8')), png: join(raw, 'snapshot.png') }
        : undefined;
    if (dump.errors?.length) failures.push(`host errors: ${dump.errors.slice(0, 2).join(' | ')}`);
    report = await judge({
      dir,
      platform: 'windows',
      variant: c.variant,
      expectViewport: SIZES[c.size],
      hydrated: { dump, png: join(raw, 'hydrated.png'), dump2, png2: join(raw, 'hydrated-again.png') },
      snapshot,
      innerScroll: c.innerScroll,
      actions: c.actions,
      meta: { device: 'Windows', os: dump.os, cell: c.name, size: c.size, launch: dump.launch },
    });
    failures.push(...report.failures);
    if (variantOf(c.variant).platformUI) {
      const platform = platformChecks({
        platform: 'windows',
        device: 'Windows',
        variant: c.variant,
        cell: c.name,
        dir,
        dump: { ...dump, window: SIZES[c.size] },
        screen: join(raw, 'hydrated-screen.png'),
      });
      failures.push(...platform.failures);
      report.platformUI = platform;
    }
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
      JSON.stringify({ platform: 'windows', variant: c.variant, cell: c.name, failures }, null, 2),
    );
  }
  const verdict = MUTATIONS[c.variant]
    ? report?.selftest?.startsWith('all')
      ? '✓ caught'
      : '✗ NOT CAUGHT'
    : failures.length
      ? '✗ differs'
      : '✓ same';
  console.log(`${verdict.padEnd(13)} windows ${c.name.padEnd(36)} ${failures[0]?.slice(0, 150) ?? ''}`);
  results.push({
    cell: c.name,
    ok: MUTATIONS[c.variant] ? !!report?.selftest?.startsWith('all') : !failures.length,
    mutation: !!MUTATIONS[c.variant],
  });
}
const bad = results.filter((r) => !r.ok);
console.log(
  `\nwindows: ${results.length - bad.length}/${results.length} cells same as Chromium (self-test cells: injected differences caught)`,
);
process.exitCode = bad.length ? 1 : 0;
void repo;
