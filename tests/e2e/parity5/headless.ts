#!/usr/bin/env node
// Tier 1 Fast Headless Parity Gate (A2.1 / A2.2):
// Runs `bake_gpui_check --layout --a11y` offscreen (no window, no simulator, no emulator) against
// Playwright Chromium's DOM layout + CDP AXTree in seconds per variant, reporting exact structure
// (`compareTrees`: shape/rects/paint) and a11y (`a11y.ts`: lines/diff) verdicts.
//
// Usage:
//   node tests/e2e/parity5/headless.ts [--only react-shadcn,rn-migration,rn-parity-suite,app-a11y]
//                                      [--size 390x844] [--scheme light|dark] [--check-a11y]
//                                      [--strict]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreTree, diff as a11yDiff, lines as a11yLines, webTree } from './a11y.ts';
import { requireSameSources } from './inputs.ts';
import { cellOutcome } from './measurements.ts';
import { compareTrees, describe } from './compare.ts';
import { VARIANTS, out } from './variants.ts';
import { launchReference, pointerOf } from '../support/reference-browser.ts';
import { chromiumArgs, chromiumSnap } from './web.ts';
import { serve } from '../../parity/lib/serve.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const artifacts = join(here, '../.e2e/parity5/headless');

export const TIER1_VARIANTS = ['app-a11y', 'react-view-defaults', 'rn-migration', 'rn-parity-suite'];

const argv = process.argv.slice(2);
const opt = (n: string, d?: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const only = (opt('--only') ?? process.env.PARITY5_ONLY)?.split(',').filter(Boolean);
const [width, height] = (opt('--size', '390x844') ?? '390x844').split('x').map(Number);
const scheme = (opt('--scheme', 'light') ?? 'light') as 'light' | 'dark';
const checkA11y = !argv.includes('--no-a11y');
const strict = argv.includes('--strict');

const target = process.platform === 'win32' ? 'windows' : 'mac';
const exeName = process.platform === 'win32' ? 'bake_gpui_check.exe' : 'bake_gpui_check';
const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(process.env.CARGO_TARGET_DIR)
  : join(repo, 'native/rust/target');
const checkBinCandidates = [
  join(out, 'windows-host', exeName),
  join(targetDir, 'release', exeName),
  join(targetDir, 'debug', exeName),
];
const checkBin = checkBinCandidates.find((p) => existsSync(p));
if (!checkBin) {
  throw new Error(
    `bake_gpui_check binary missing (checked ${checkBinCandidates.join(', ')}): build with cargo build --release -p bake-host-gpui --bin bake_gpui_check`,
  );
}

const selected = only ?? TIER1_VARIANTS;

async function webA11yLines(browser: any, webDir: string) {
  const server = await serve(webDir);
  try {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    const page = await context.newPage();
    await page.goto(server.url + 'index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => (document.getElementById('root')?.children.length ?? 0) > 0, null, {
      timeout: 15000,
    });
    for (let i = 0; i < 3; i++)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Accessibility.enable');
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    await context.close();
    return a11yLines(webTree(nodes));
  } finally {
    await server.close();
  }
}

async function main() {
  mkdirSync(artifacts, { recursive: true });
  const browser = await launchReference({ args: chromiumArgs(1) }, pointerOf(target));
  const summary: any[] = [];
  let failed = 0,
    passed = 0,
    notCompared = 0;

  try {
    for (const variant of selected) {
      const v = (VARIANTS as any)[variant];
      if (!v) throw new Error(`unknown variant: ${variant}`);
      const webDir = join(out, 'variants', variant, 'dist/web');
      const nativeDir = join(out, 'variants', variant, `dist/${target}`);
      const bundle = join(nativeDir, 'app.hbc');
      if (!existsSync(webDir) || !existsSync(bundle)) {
        console.log(`- skip        headless ${variant.padEnd(24)} (build dist/web and dist/${target} first)`);
        continue;
      }
      requireSameSources(nativeDir, webDir);

      const dir = join(artifacts, variant);
      mkdirSync(dir, { recursive: true });

      const t0 = Date.now();
      const args = [
        '--bundle',
        bundle,
        '--width',
        String(width),
        '--height',
        String(height),
        '--dpr',
        '1',
        '--font',
        'Bake Parity Sans',
        '--layout',
        ...(checkA11y ? ['--a11y'] : []),
        ...(scheme === 'dark' ? ['--dark'] : []),
      ];
      const baked = existsSync(join(nativeDir, 'frame.baked'))
        ? join(nativeDir, 'frame.baked')
        : existsSync(join(nativeDir, 'app.baked'))
          ? join(nativeDir, 'app.baked')
          : null;
      if (baked) args.push('--baked', baked);

      const dllDirs = [join(out, 'windows-host'), join(repo, 'native/hermes/artifacts/windows/x64')].filter((d) =>
        existsSync(d),
      );
      const env = {
        ...process.env,
        PATH: [...dllDirs, process.env.PATH ?? ''].join(process.platform === 'win32' ? ';' : ':'),
      };
      let raw: string;
      try {
        raw = execFileSync(checkBin, args, {
          encoding: 'utf8',
          maxBuffer: 32 << 20,
          timeout: 30000,
          env,
        });
      } catch (err: any) {
        if (err?.stdout && String(err.stdout).trim().startsWith('{')) {
          raw = String(err.stdout);
        } else {
          throw err;
        }
      }
      const nativeOut = JSON.parse(raw);
      // The native side of the comparison, next to chromium.json (structure diffs name paths in it).
      writeFileSync(join(dir, 'native.json'), raw);
      const nativeTree = nativeOut.tree;
      const web = await chromiumSnap({
        webDir,
        width,
        height,
        scale: 1,
        scheme,
        json: join(dir, 'chromium.json'),
        png: join(dir, 'chromium.png'),
        browser,
        target,
      });

      const tr = compareTrees(nativeTree, web, { scale: 1, fonts: v.fonts, platform: target });
      const structureFailures = describe(tr);

      let a11yDiffOps: any[] = [];
      if (checkA11y && nativeOut.a11y) {
        const coreL = a11yLines(coreTree({ root: nativeOut.a11y }));
        const webL = await webA11yLines(browser, webDir);
        a11yDiffOps = a11yDiff(webL, coreL).filter((d) => d.op !== ' ');
        writeFileSync(
          join(dir, 'a11y-diff.txt'),
          a11yDiff(webL, coreL)
            .map((d) => `${d.op} ${d.line}`)
            .join('\n') + '\n',
        );
      }

      const elapsed = Date.now() - t0;
      const outcome = cellOutcome(tr, a11yDiffOps.length > 0);
      const ok = outcome.passed;
      if (outcome.notCompared) notCompared++;
      if (outcome.failed) failed++;
      if (ok) passed++;

      const report = {
        variant,
        elapsedMs: elapsed,
        ok,
        bakedLoaded: nativeOut.bakedLoaded,
        viewsCreatedOnAdopt: nativeOut.viewsCreatedOnAdopt,
        structure: {
          ok: tr.ok,
          different: tr.different,
          notCompared: tr.notCompared,
          compared: tr.compared,
          shape: tr.shape.length,
          rects: tr.rects.length,
          paint: tr.paint.length,
          failures: structureFailures.slice(0, 20),
        },
        a11y: {
          diffCount: a11yDiffOps.length,
          sample: a11yDiffOps.slice(0, 12).map((d) => `${d.op} ${d.line}`),
        },
      };
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
      summary.push(report);

      const badge =
        outcome.failed && outcome.notCompared
          ? 'differs + measure again'
          : tr.notCompared.length
            ? 'not compared, measure again'
            : ok
              ? '✓ same   '
              : '✗ differs';
      console.log(
        `${badge} headless ${variant.padEnd(22)} (${elapsed}ms) shape=${tr.shape.length} rects=${tr.rects.length} paint=${tr.paint.length} a11yDiff=${a11yDiffOps.length}`,
      );
    }
  } finally {
    await browser.close();
  }

  writeFileSync(join(artifacts, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(
    `\nTier 1 headless parity: ${passed}/${summary.length} variants 0-diff, ${failed} failed, ${notCompared} not compared, measure again`,
  );
  if (notCompared || (strict && failed > 0)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
