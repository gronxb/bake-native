#!/usr/bin/env node
// Every app builds for the targets the macOS gate does not run: `bake build --target windows,android`
// (JS bundle, CSS / markup / globals fail-closed lint, hermesc and required first frames) for each
// examples/* app and each parity5 variant app. Runs on macOS and Windows (pnpm check:targets;
// also a step of tools/check.ts).
//   node tools/check-targets.ts [--jobs N] [--bake]
// --bake also bakes each examples/* bundle: every target gets its own app.baked, paired
// with its app.hbc, and manifest.frame.target names it (needs bake-frame with Hermes).
// A Windows-only bundle break (e.g. the platform tab bar's <bake-tabbar> left in every Windows
// bundle that imports the adapter's ./ui entry) fails here, not first in a parity5 / snapshot run on a Windows PC.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as bakeModule from '../packages/cli/dist/internal.js';
const { defaultHermesc, loadBakeConfig, nativeTool } = bakeModule as Record<string, any>;
import { ALL, WINDOWS_NOT_APPLICABLE, makeVariant, onTarget } from '../tests/e2e/parity5/variants.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bake = join(repo, 'packages/cli/dist/bake.js');
const TARGETS = ['windows', 'android'];
const argv = process.argv.slice(2);
const jobsArg = argv.indexOf('--jobs');
const bakeExamples = argv.includes('--bake');
const jobs =
  jobsArg >= 0 ? Number(argv[jobsArg + 1]) : Math.max(2, Math.min(8, Math.floor(availableParallelism() / 2)));

/** Example apps that are, by design, not built for a target (each with the reason). Everything
 *  else under examples/ with a React or Octane entry must build for every target in TARGETS. */
const NOT_ON = {
  'examples/swift-ui': {
    windows: 'SwiftUI is iOS / macOS only (ui-swift-ui-target)',
    android: 'SwiftUI is iOS / macOS only (ui-swift-ui-target)',
  },
  'examples/native-view': {
    windows: 'app-declared native view (Swatch): the example implements it for iOS, macOS and the web only',
    android: 'app-declared native view (Swatch): the example implements it for iOS, macOS and the web only',
  },
};

/** Example apps whose build must fail on a target with exactly that rule, until a host implements
 *  what they use (the build is the check: a native view without an implementation is an error). */
const FAILS_ON = {
  // examples/video: none. Windows, Android, iOS and macOS have the player behind <video>.
};

// hermesc: the same lookup as bake build (it needs one for app.hbc on every native target).
const hermesc = defaultHermesc();
if (!hermesc || !existsSync(hermesc)) {
  console.log('▸ windows / android app builds skipped (hermesc is not built: pnpm hermes)');
  process.exit(0);
}

const apps = [];
for (const name of readdirSync(join(repo, 'examples')).sort()) {
  const dir = `examples/${name}`;
  const octane = existsSync(join(repo, dir, 'src/App.tsrx'));
  const react = existsSync(join(repo, dir, 'src/App.tsx'));
  if (!octane && !react) continue;
  const root = join(repo, dir);
  const config = await loadBakeConfig(root);
  const declared = config?.targets ?? TARGETS;
  const targets = TARGETS.filter((t) => declared.includes(t) && !NOT_ON[dir]?.[t]);
  for (const t of TARGETS)
    if (!declared.includes(t)) console.log(`  n/a ${dir} on ${t}: target not declared in ${config.name}`);
  for (const t of TARGETS) if (NOT_ON[dir]?.[t]) console.log(`  n/a ${dir} on ${t}: ${NOT_ON[dir][t]}`);
  for (const t of TARGETS)
    if (FAILS_ON[dir]?.[t]) console.log(`  must fail ${dir} on ${t} with ${FAILS_ON[dir][t]}: ${FAILS_ON[dir].why}`);
  if (targets.length)
    apps.push({
      label: dir,
      root,
      targets,
      bake: bakeExamples,
      requireFrame: bakeExamples || config?.renderer === 'react' || !octane,
    });
}
// parity5 variants: the examples with the test patches (other screens first, sticky cases, ...).
for (const v of ALL) {
  const targets = TARGETS.filter((t) => !WINDOWS_NOT_APPLICABLE.includes(v) && onTarget(v, t));
  if (targets.length) apps.push({ label: `parity5 ${v}`, root: makeVariant(v), targets });
}

// The Rust tool the builds share, once, before the parallel builds (parallel cargo runs relink it).
nativeTool('bake-css-lint');
if (apps.some((app) => app.requireFrame)) nativeTool('bake-frame');

const out = mkdtempSync(join(tmpdir(), 'bake-check-targets-'));
const build = (app, i) =>
  new Promise((done) => {
    const args = [
      bake,
      'build',
      '--root',
      app.root,
      '--out',
      join(out, String(i)),
      '--target',
      app.targets.join(','),
      '--hermesc',
      hermesc,
      '--json',
    ];
    const child = spawn(process.execPath, args, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => {
      let report = null;
      try {
        report = JSON.parse(stdout);
      } catch {}
      // React-only entries bake by default. Explicit --bake checks the same contract for Octane.
      const unbaked = (t) => {
        const r = report?.targets?.[t];
        if (!app.requireFrame || !r?.ok) return null;
        if (!r.artifacts?.['app.baked']) return 'no app.baked';
        const frame = JSON.parse(readFileSync(r.artifacts['manifest.json'], 'utf8')).frame;
        return frame?.target === t ? null : `manifest.frame.target is ${frame?.target}`;
      };
      // A target the app must fail on (FAILS_ON): only with that rule.
      const expect = (t) => FAILS_ON[relative(repo, app.root).replaceAll('\\', '/')]?.[t];
      const wrong = (t) => {
        const r = report?.targets?.[t];
        const want = expect(t);
        if (!want) return !r?.ok || unbaked(t);
        const ids = (r?.errors ?? []).map((e) => e.id);
        return r?.ok || ids.length !== ids.filter((id) => id === want).length || !ids.length;
      };
      const failed = app.targets.filter(wrong);
      const lines = failed.flatMap((t) =>
        (expect(t) && report?.targets?.[t]?.ok
          ? [`built, but must fail with ${expect(t)}`]
          : report?.targets?.[t]?.ok
            ? [unbaked(t)]
            : (report?.targets?.[t]?.diagnostics ?? [report?.targets?.[t]?.error ?? ''])
        ).map((d) => `    ${t}: ${d}`),
      );
      if (!report) lines.push(`    exit ${code}, no JSON report:\n${stdout.slice(-2000)}\n${stderr.slice(-2000)}`);
      done({ app, failed: report ? failed : app.targets, lines });
    });
  });

const t0 = Date.now();
const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(jobs, apps.length) }, async () => {
    while (next < apps.length) {
      const i = next++;
      results[i] = await build(apps[i], i);
    }
  }),
);
rmSync(out, { recursive: true, force: true });

const bad = results.filter((r) => r.failed.length);
const builds = apps.reduce((n, a) => n + a.targets.length, 0);
for (const r of bad)
  console.log(`✗ ${r.app.label} (${relative(repo, r.app.root)}): ${r.failed.join(', ')}\n${r.lines.join('\n')}`);
console.log(
  `${bad.length ? '✗' : '✓'} ${builds - bad.reduce((n, r) => n + r.failed.length, 0)} / ${builds} builds ok (${apps.length} apps × ${TARGETS.join(' / ')}, ${jobs} jobs${bakeExamples ? ', examples baked' : ''}, ${((Date.now() - t0) / 1000).toFixed(1)} s)`,
);
process.exit(bad.length ? 1 : 0);
