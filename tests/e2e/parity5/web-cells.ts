#!/usr/bin/env node
// parity5, web leg: the reference itself. Every other leg compares a native host with Playwright
// Chromium, so a reference that differs from run to run, falls back to another face or throws
// makes every native verdict meaningless. Each web cell loads a variant's dist/web in two
// separate Chromium launches at one cell's viewport / device scale / scheme (the cells of the
// native legs: phone / tablet / desktop, light / dark, the scroll states) and requires:
//   deterministic  the element dump (rects, paint, line counts) and the viewport PNG of the two
//                  launches are identical (0 px, any channel)
//   font           every text element uses the test face (CDP platform fonts)
//   errors         no page error, the layout settles
// Artifacts: tests/e2e/.e2e/parity5-web/<cell>/ (chromium-a.png, chromium-b.png, report.json).
//   node tests/e2e/parity5/web-cells.ts [--only app-starter] [--scales 1,2,3] [--shard 1/4] [--out <dir>] [--prune]
// --shard k/n runs every n-th cell from the k-th (several processes at once); --out writes the
// cells and summary.json elsewhere (default tests/e2e/.e2e/parity5-web); --prune keeps only
// report.json for a cell that passed (the captures of a full run take about 1 GB).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { WEB_PLATFORM_CSS, variantOf } from './cell.ts';
import { checkReferenceCoverage, hasVisibleText } from './coverage.ts';
import { FONT_FAMILY } from './compare.ts';
import { ALL, actionCells, out, scrollCells } from './variants.ts';
import { launchReference } from '../support/reference-browser.ts';
import { chromiumArgs, chromiumSnap } from './web.ts';
/** The native legs' client sizes (windows.ts, mac.ts). */
const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const only = (arg('--only') ?? process.env.PARITY5_ONLY)?.split(',').filter(Boolean);
const scales = (arg('--scales') ?? '1').split(',').map(Number);
const [shardK, shardN] = (arg('--shard') ?? '1/1').split('/').map(Number);
const outRoot = arg('--out') ?? join(here, '../.e2e/parity5-web');
const prune = argv.includes('--prune');

const cells = [];
for (const variant of ALL) {
  const one = variantOf(variant).oneCell;
  const sizes = one ? ['phone'] : Object.keys(SIZES);
  for (const scale of scales) {
    for (const scheme of one ? ['light'] : ['light', 'dark'])
      for (const size of sizes)
        cells.push({
          name: `${variant}-${scheme}-${size}${scale === 1 ? '' : `@${scale}x`}`,
          variant,
          scheme,
          size,
          scale,
        });
    for (const { suffix, innerScroll } of scrollCells(variant))
      for (const size of sizes)
        cells.push({
          name: `${variant}-${suffix}-light-${size}${scale === 1 ? '' : `@${scale}x`}`,
          variant,
          scheme: 'light',
          size,
          scale,
          innerScroll,
        });
    for (const { suffix, actions } of actionCells(variant))
      cells.push({
        name: `${variant}-${suffix}-light-phone${scale === 1 ? '' : `@${scale}x`}`,
        variant,
        scheme: 'light',
        size: 'phone',
        scale,
        actions,
      });
  }
}
if (!only)
  checkReferenceCoverage(
    ALL,
    cells.map((cell) => cell.variant),
  );
const selected = (only ? cells.filter((c) => only.some((o) => c.name.includes(o))) : cells).filter(
  (_, i) => i % shardN === shardK - 1,
);

if (!selected.length) throw new Error('parity5 web selection matched no cells');

const pngEqual = (a, b) => {
  const x = PNG.sync.read(readFileSync(a)),
    y = PNG.sync.read(readFileSync(b));
  if (x.width !== y.width || x.height !== y.height) return { equal: false, diffPixels: Infinity };
  let n = 0;
  for (let i = 0; i < x.data.length; i += 4)
    if (
      x.data[i] !== y.data[i] ||
      x.data[i + 1] !== y.data[i + 1] ||
      x.data[i + 2] !== y.data[i + 2] ||
      x.data[i + 3] !== y.data[i + 3]
    )
      n++;
  return { equal: n === 0, diffPixels: n };
};

const results = [];
for (const c of selected) {
  const dir = join(outRoot, c.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const v = variantOf(c.variant);
  const webDir = join(out, 'variants', v.base, 'dist/web');
  const [width, height] = SIZES[c.size];
  const failures = [];
  const snaps = [];
  try {
    for (const k of ['a', 'b']) {
      const browser = await launchReference({ args: chromiumArgs(c.scale) }, 'mouse');
      try {
        snaps.push(
          await chromiumSnap({
            webDir,
            width,
            height,
            scale: c.scale,
            scheme: c.scheme,
            json: join(dir, `chromium-${k}.json`),
            png: join(dir, `chromium-${k}.png`),
            injectCSS: WEB_PLATFORM_CSS[v.platformUI],
            readyText: v.readyText,
            browser,
            innerScroll: c.innerScroll,
            actions: c.actions,
          }),
        );
      } finally {
        await browser.close();
      }
    }
    const [a, b] = snaps;
    if (v.webVisibleText && !hasVisibleText(a, v.webVisibleText))
      failures.push(`expected visible text in the viewport: ${v.webVisibleText}`);
    const nodesA = JSON.stringify(a.nodes),
      nodesB = JSON.stringify(b.nodes);
    if (nodesA !== nodesB || JSON.stringify(a.document) !== JSON.stringify(b.document)) {
      const diff = a.nodes.find((n, i) => JSON.stringify(n) !== JSON.stringify(b.nodes[i]));
      failures.push(`dump differs between two launches (first: ${diff?.sel ?? diff?.path ?? 'node count'})`);
    }
    const px = pngEqual(join(dir, 'chromium-a.png'), join(dir, 'chromium-b.png'));
    if (!px.equal) failures.push(`pixels differ between two launches: ${px.diffPixels} px`);
    const fallback = a.nodes.filter((n) => n.fonts?.some((f) => f !== FONT_FAMILY && !(v.fonts ?? []).includes(f)));
    // SwiftUI stand-ins are platform UI (masked in every native leg, checked per device): their
    // symbols may come from another face.
    if (fallback.length && v.platformUI !== 'swiftUI')
      failures.push(
        `font fallback: ${fallback
          .slice(0, 3)
          .map((n) => `${n.sel ?? n.path} ${n.fonts.join(', ')}`)
          .join('; ')}`,
      );
    const texts = a.nodes.filter((n) => n.fonts).length;
    results.push({ cell: c.name, ok: !failures.length, failures, nodes: a.nodes.length, texts, engine: a.engine });
  } catch (e) {
    failures.push(
      String(e.message ?? e)
        .split('\n')
        .slice(0, 3)
        .join(' | '),
    );
    results.push({ cell: c.name, ok: false, failures });
  }
  writeFileSync(join(dir, 'report.json'), JSON.stringify(results.at(-1), null, 2));
  const r = results.at(-1);
  if (prune && r.ok) {
    // Keep chromium-a.json (the layout dump) for every passing cell so future checks can inspect
    // it without re-capturing; prune only duplicate dump b and PNGs.
    rmSync(join(dir, 'chromium-b.json'), { force: true });
    for (const k of ['a', 'b']) rmSync(join(dir, `chromium-${k}.png`), { force: true });
  }
  console.log(
    `${r.ok ? '✓ same       ' : '✗ differs    '} web ${c.name.padEnd(44)} ${r.ok ? `${r.nodes} nodes, ${r.texts} text` : r.failures.join('; ').slice(0, 160)}`,
  );
}
const okN = results.filter((r) => r.ok).length;
writeFileSync(join(outRoot, 'summary.json'), JSON.stringify({ ok: okN, total: results.length, results }, null, 2));
console.log(`\nweb leg: ${okN}/${results.length} cells deterministic, test face only, no page errors`);
process.exit(okN === results.length ? 0 : 1);
