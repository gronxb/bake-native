import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allCssDiffCases } from './cases.ts';
import { auditChromiumDiff, compareCase, parseChromiumXfailManifest, renderDomTreeToHtml } from './compare.ts';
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

async function runChromiumCases(cases: readonly CssDiffCase[]): Promise<Map<string, Record<string, string>>> {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const results = new Map<string, Record<string, string>>();
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    for (const c of cases) {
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
      results.set(c.id, computed);
    }
    await context.close();
  } finally {
    await browser.close();
  }
  return results;
}

async function main(): Promise<void> {
  const fuzzArg = process.argv.find((a) => a.startsWith('--fuzz='));
  const seedArg = process.argv.find((a) => a.startsWith('--seed='));
  const fuzzCount = fuzzArg ? Number(fuzzArg.slice('--fuzz='.length)) : 30;
  const seed = seedArg ? Number(seedArg.slice('--seed='.length)) : 20261219;

  const cases = allCssDiffCases(fuzzCount, seed);
  const xfailPath = resolve(repoRoot, 'tests/conformance/css/chromium-xfail.json');
  const xfails = parseChromiumXfailManifest(JSON.parse(readFileSync(xfailPath, 'utf8')));

  const bakeMap = runBakeCssProbe(cases);
  const chromiumMap = await runChromiumCases(cases);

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

  if (!audit.ok) {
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
    process.exitCode = 1;
  }
}

await main();
