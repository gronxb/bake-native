import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allCssDiffCases } from './cases.ts';
import { auditChromiumDiff, compareCase, parseChromiumXfailManifest, renderDomTreeToHtml } from './compare.ts';
import {
  auditLayoutDiff,
  compareLayoutCase,
  layoutStylesheet,
  type LayoutDiffCase,
  type LayoutDiffOutcome,
  type LayoutRect,
} from './layout.ts';
import { textInputCases } from './text-input.ts';
import type { BakeCssProbeResult, CssDiffCase, CssDiffOutcome } from './types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

function resolveCargo(): string {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
  const candidate = resolve(home, '.cargo/bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
  return existsSync(candidate) ? candidate : 'cargo';
}

function runBakeCssProbe(cases: readonly CssDiffCase[]): Map<string, BakeCssProbeResult> {
  const cargo = resolveCargo();
  const payload = JSON.stringify(
    cases.map((c) => ({
      id: c.id,
      css: c.css,
      tree: c.tree,
      targetKey: c.targetKey ?? 'target',
      properties: c.properties,
      viewport: c.viewport ?? [800, 600],
      colorScheme: c.colorScheme ?? 'light',
    })),
  );

  const stdout = execFileSync(
    cargo,
    ['run', '--quiet', '--manifest-path', resolve(repoRoot, 'native/rust/Cargo.toml'), '-p', 'bake-css', '--example', 'css_probe'],
    { input: payload, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout) as BakeCssProbeResult[];
  return new Map(parsed.map((r) => [r.id, r]));
}

async function loadPlaywright(): Promise<any> {
  const candidates = [
    resolve(repoRoot, 'tests/e2e/node_modules/playwright/index.mjs'),
    resolve(repoRoot, 'tests/parity/node_modules/playwright/index.mjs'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return import(pathToFileURL(p).href);
    }
  }
  const fallback = 'playwright';
  return import(fallback);
}

function runBakeLayoutProbe(cases: readonly LayoutDiffCase[]): Map<string, Record<string, LayoutRect | null>> {
  const cargo = resolveCargo();
  const payload = JSON.stringify(
    cases.map((c) => ({
      id: c.id,
      css: layoutStylesheet('bake-core', c.css),
      viewport: c.viewport,
      tree: c.tree,
    })),
  );
  const stdout = execFileSync(
    cargo,
    ['run', '--quiet', '--manifest-path', resolve(repoRoot, 'native/rust/Cargo.toml'), '-p', 'bake-core', '--example', 'layout_probe'],
    { input: payload, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout) as Array<{ id: string; rects: Record<string, LayoutRect | null> }>;
  return new Map(parsed.map((r) => [r.id, r.rects]));
}

function loadLayoutCases(): LayoutDiffCase[] {
  const path = resolve(repoRoot, 'tests/conformance/wpt/css/css-layout.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as {
    viewport?: [number, number];
    cases: Array<Omit<LayoutDiffCase, 'viewport'> & { viewport?: [number, number] }>;
  };
  const defaultVp: [number, number] = raw.viewport ?? [400, 300];
  return raw.cases.map((c) => ({ ...c, viewport: c.viewport ?? defaultVp }));
}

async function runChromiumCases(
  styleCases: readonly CssDiffCase[],
  layoutCases: readonly LayoutDiffCase[],
): Promise<{
  styleResults: Map<string, Record<string, string>>;
  layoutResults: Map<string, Record<string, LayoutRect | null>>;
}> {
  const { chromium } = await loadPlaywright();
  // Chromium on Linux rounds the advance of each letter to whole pixels, unless it draws without font hinting.
  const browser = await chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
  const styleResults = new Map<string, Record<string, string>>();
  const layoutResults = new Map<string, Record<string, LayoutRect | null>>();
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    for (const c of styleCases) {
      const [vw, vh] = c.viewport ?? [800, 600];
      await page.setViewportSize({ width: vw, height: vh });
      await page.emulateMedia({ colorScheme: c.colorScheme ?? 'light' });
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${c.css}</style></head><body><div id="root">${renderDomTreeToHtml(c.tree)}</div></body></html>`;
      await page.setContent(html, { waitUntil: 'domcontentloaded' });

      const targetKey = c.targetKey ?? 'target';
      const computed = await page.evaluate(
        ({ key, props }: { key: string; props: string[] }) => {
          const el = document.querySelector(`[data-bake-key="${key}"]`);
          if (!el) throw new Error(`missing target element for key=${key}`);
          const cs = window.getComputedStyle(el);
          const out: Record<string, string> = {};
          for (const p of props) {
            out[p] = cs.getPropertyValue(p).trim();
          }
          return out;
        },
        { key: targetKey, props: c.properties },
      );
      styleResults.set(c.id, computed);
    }

    await page.emulateMedia({ colorScheme: 'light' });
    const mono = readFileSync(resolve(repoRoot, 'packages/core/fonts/GeistMono-Variable.ttf')).toString('base64');
    for (const c of layoutCases) {
      const [vw, vh] = c.viewport;
      await page.setViewportSize({ width: vw, height: vh });
      const font = c.css.includes('FixtureMono')
        ? `@font-face { font-family: FixtureMono; src: url(data:font/ttf;base64,${mono}); font-weight: 100 900; }`
        : '';
      const css = font + layoutStylesheet('chromium', c.css);
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${renderDomTreeToHtml(c.tree)}</body></html>`;
      await page.setContent(html, { waitUntil: 'domcontentloaded' });

      if (font) await page.evaluate(() => document.fonts.ready);
      const keys = Object.keys(c.expect);
      const rects = await page.evaluate(
        ({ nodeKeys }: { nodeKeys: string[] }) => {
          const out: Record<string, [number, number, number, number] | null> = {};
          for (const key of nodeKeys) {
            const el = document.querySelector(`[data-bake-key="${key}"]`);
            if (!el) {
              out[key] = null;
              continue;
            }
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none') {
              out[key] = null;
              continue;
            }
            const r = el.getBoundingClientRect();
            out[key] = [r.left, r.top, r.width, r.height];
          }
          return out;
        },
        { nodeKeys: keys },
      );
      layoutResults.set(c.id, rects);
    }
    await context.close();
  } finally {
    await browser.close();
  }
  return { styleResults, layoutResults };
}

async function main(): Promise<void> {
  const fuzzArg = process.argv.find((a) => a.startsWith('--fuzz='));
  const seedArg = process.argv.find((a) => a.startsWith('--seed='));
  const fuzzCount = fuzzArg ? Number(fuzzArg.slice('--fuzz='.length)) : 30;
  const seed = seedArg ? Number(seedArg.slice('--seed='.length)) : 20261219;

  const cases = allCssDiffCases(fuzzCount, seed);
  const inputs = textInputCases();
  const layoutCases = [...loadLayoutCases(), ...inputs];
  const xfailPath = resolve(repoRoot, 'tests/conformance/css/chromium-xfail.json');
  const xfails = parseChromiumXfailManifest(JSON.parse(readFileSync(xfailPath, 'utf8')));
  const layoutXfailPath = resolve(repoRoot, 'tests/conformance/css/layout-xfail.json');
  const layoutXfails = parseChromiumXfailManifest(JSON.parse(readFileSync(layoutXfailPath, 'utf8')));

  const bakeMap = runBakeCssProbe(cases);
  const bakeLayoutMap = runBakeLayoutProbe(layoutCases);
  const { styleResults: chromiumMap, layoutResults: chromiumLayoutMap } = await runChromiumCases(cases, layoutCases);
  for (const { id, expect } of inputs) {
    assert.deepEqual(chromiumLayoutMap.get(id), expect, `${id} Chromium boxes`);
    assert.deepEqual(bakeLayoutMap.get(id), expect, `${id} native boxes`);
  }

  const outcomes: CssDiffOutcome[] = cases.map((c) => {
    const bake = bakeMap.get(c.id);
    const chrom = chromiumMap.get(c.id);
    if (!bake || !chrom) throw new Error(`missing result for case ${c.id}`);
    return compareCase(c, chrom, bake);
  });

  const audit = auditChromiumDiff(outcomes, xfails);
  console.log(
    `CSS Chromium Differential Oracle: total=${audit.total}, passed=${audit.passed}, xfail=${audit.expectedFailures}, unexpected=${audit.unexpectedFailures.length}, stale=${audit.staleXfails.length}, missing=${audit.missingXfails.length}`,
  );

  const layoutOutcomes: LayoutDiffOutcome[] = layoutCases.map((c) => {
    const bake = bakeLayoutMap.get(c.id);
    const chrom = chromiumLayoutMap.get(c.id);
    if (!bake || !chrom) throw new Error(`missing layout result for case ${c.id}`);
    return compareLayoutCase(c, chrom, bake, c.tree.tag === 'span' ? 0.5 : undefined);
  });

  const layoutAudit = auditLayoutDiff(layoutOutcomes, layoutXfails);
  console.log(
    `Layout Chromium Differential Oracle: total=${layoutAudit.total}, passed=${layoutAudit.passed}, xfail=${layoutAudit.expectedFailures}, unexpected=${layoutAudit.unexpectedFailures.length}, stale=${layoutAudit.staleXfails.length}, missing=${layoutAudit.missingXfails.length}`,
  );

  if (!audit.ok || !layoutAudit.ok) {
    if (audit.unexpectedFailures.length > 0) {
      console.error('\nUnexpected Chromium vs bake-css mismatches:');
      for (const f of audit.unexpectedFailures) {
        const diffStr = f.diffs.map((d) => `${d.property} (chromium=${JSON.stringify(d.chromium)} vs bake=${JSON.stringify(d.bakeCss)})`).join('; ');
        const extra = f.profileError ? ` [${f.profileError}]` : '';
        console.error(`  - ${f.id}: ${diffStr}${extra}`);
      }
    }
    if (audit.staleXfails.length > 0) {
      console.error('\nStale xfails (now PASSING — remove from tests/conformance/css/chromium-xfail.json):');
      for (const x of audit.staleXfails) console.error(`  - ${x.id} (${x.phase})`);
    }
    if (audit.missingXfails.length > 0) {
      console.error('\nMissing xfails (never executed):');
      for (const x of audit.missingXfails) console.error(`  - ${x.id} (${x.phase})`);
    }
    if (layoutAudit.unexpectedFailures.length > 0) {
      console.error('\nUnexpected Chromium vs bake-core layout mismatches:');
      for (const f of layoutAudit.unexpectedFailures) {
        const diffStr = f.diffs
          .map((d) => `${d.key} (chromium=${JSON.stringify(d.chromium)} vs bake=${JSON.stringify(d.bakeCore)})`)
          .join('; ');
        console.error(`  - ${f.id}: ${diffStr}`);
      }
    }
    if (layoutAudit.staleXfails.length > 0) {
      console.error('\nStale layout xfails (remove from tests/conformance/css/layout-xfail.json):');
      for (const x of layoutAudit.staleXfails) console.error(`  - ${x.id}`);
    }
    if (layoutAudit.missingXfails.length > 0) {
      console.error('\nMissing layout xfails (never executed):');
      for (const x of layoutAudit.missingXfails) console.error(`  - ${x.id}`);
    }
    process.exitCode = 1;
  }
}

await main();
