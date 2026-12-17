#!/usr/bin/env node
// Live Hermes WPT / Web-Standard Conformance Runner + Mechanical `specCoverage: 'full'` Gate.
//
// Bundles `packages/core/src/host-runtime.js` + `tools/conformance/hermes-suites.js` +
// the 3 WPT URL JSON datasets into a single IIFE with all `__BAKE_*__` feature flags enabled,
// executes it inside live Hermes via `bake_gpui_check`, and evaluates the results against
// `tests/conformance/xfail.json` and `BAKE_IMPLEMENTATIONS`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { BAKE_IMPLEMENTATIONS } from '../globals-audit/implementations.ts';
import { resolveBakeCheckBinary } from '../globals-audit/probe-bake.ts';
import {
  type ConformanceTestResult,
  evaluateConformance,
  formatConformanceReport,
  parseXfailManifest,
} from './manifest.ts';

const CONFORMANCE_RESULT_BEGIN = 'CONFORMANCE_RESULT_BEGIN:';
const CONFORMANCE_RESULT_END = ':CONFORMANCE_RESULT_END';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

interface WptSuiteCounts {
  total: number;
  passed: number;
  failed: number;
}

interface HermesSuitePayload {
  format: 1;
  hermesVersion: Record<string, unknown> | null;
  wptSummary: {
    urltestdata: WptSuiteCounts;
    setters: WptSuiteCounts;
    toascii: WptSuiteCounts;
  };
  results: ConformanceTestResult[];
}

function makeFullBakeDefines(): Record<string, string> {
  return {
    __BAKE_TARGET__: JSON.stringify(process.platform === 'darwin' ? 'macos' : process.platform),
    __BAKE_DEV__: 'false',
    __BAKE_CANVAS__: 'true',
    __BAKE_DIALOGS__: 'true',
    __BAKE_ELEMENT_API__: 'true',
    __BAKE_FRAME_EXCLUDED__: 'false',
    __BAKE_HMR_RELOAD__: 'false',
    __BAKE_LOCALES__: JSON.stringify(['en']),
    __BAKE_MEDIA__: 'true',
    __BAKE_PAGE_ELEMENTS__: 'true',
    __BAKE_PHASE_TIMINGS__: 'false',
    __BAKE_POPOVER__: 'true',
    __BAKE_SCREENS__: '[]',
    __BAKE_DEFAULT_SCREEN__: 'null',
    __BAKE_VIEW_REF__: 'true',
    __BAKE_VISIBILITY__: 'true',
    __BAKE_VISUAL_VIEWPORT__: 'true',
    __BAKE_WEB_CRYPTO__: 'true',
    __BAKE_WEB_FETCH__: 'true',
    __BAKE_WEB_SOCKET__: 'true',
  };
}

function extractConformancePayload(logText: string): HermesSuitePayload {
  const start = logText.indexOf(CONFORMANCE_RESULT_BEGIN);
  if (start === -1) {
    throw new Error(`Hermes conformance output missing ${CONFORMANCE_RESULT_BEGIN}:\n${logText.slice(0, 2000)}`);
  }
  const jsonStart = start + CONFORMANCE_RESULT_BEGIN.length;
  const end = logText.indexOf(CONFORMANCE_RESULT_END, jsonStart);
  if (end === -1) {
    throw new Error(
      `Hermes conformance output missing ${CONFORMANCE_RESULT_END}:\n${logText.slice(jsonStart, jsonStart + 2000)}`,
    );
  }
  return JSON.parse(logText.slice(jsonStart, end)) as HermesSuitePayload;
}

function parseArgs(argv: string[]): { json: boolean; bakeBin?: string; waitMs: number } {
  let json = false;
  let bakeBin: string | undefined;
  let waitMs = 300;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--bake-bin') {
      bakeBin = argv[++i];
    } else if (arg === '--wait-ms') {
      waitMs = Number(argv[++i]) || 300;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { json, bakeBin, waitMs };
}

function bakeCheckEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (process.platform === 'win32') {
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const artifacts = env.BAKE_HERMES_ARTIFACTS ?? join(repoRoot, 'native/hermes/artifacts');
    env[pathKey] = `${join(artifacts, 'windows/x64')};${env[pathKey] ?? ''}`;
  }
  return env;
}

async function buildAndRunSuite(opts: {
  bin: string;
  workDir: string;
  name: string;
  entrySource: string;
  scriptFile: string;
}): Promise<HermesSuitePayload> {
  const entryFile = join(opts.workDir, `${opts.name}-entry.js`);
  const outDir = join(opts.workDir, `dist-${opts.name}`);
  writeFileSync(entryFile, opts.entrySource, 'utf8');

  await viteBuild({
    configFile: false,
    logLevel: 'silent',
    define: makeFullBakeDefines(),
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: entryFile,
        formats: ['iife'],
        name: `BakeConformanceSuite_${opts.name}`,
        fileName: () => 'bundle.js',
      },
    },
  });

  const bundlePath = join(outDir, 'bundle.js');
  const res = spawnSync(opts.bin, ['--bundle', bundlePath, '--script', opts.scriptFile], {
    encoding: 'utf8',
    env: bakeCheckEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  if (res.status !== 0 && !output.includes(CONFORMANCE_RESULT_BEGIN)) {
    throw new Error(
      `bake_gpui_check (${opts.name}) exited with status ${String(res.status)}:\n${output.slice(0, 2000)}`,
    );
  }

  return extractConformancePayload(output);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const bin = resolveBakeCheckBinary(repoRoot, args.bakeBin);

  const hostRuntimePath = resolve(repoRoot, 'packages/core/src/host-runtime.js');
  const suitesPath = resolve(repoRoot, 'tools/conformance/hermes-suites.js');
  const urltestdataPath = resolve(repoRoot, 'tests/conformance/wpt/urltestdata.json');
  const settersPath = resolve(repoRoot, 'tests/conformance/wpt/setters_tests.json');
  const toasciiPath = resolve(repoRoot, 'tests/conformance/wpt/toascii.json');
  const xfailPath = resolve(repoRoot, 'tests/conformance/xfail.json');

  const xfailManifest = parseXfailManifest(JSON.parse(readFileSync(xfailPath, 'utf8')));

  const workDir = mkdtempSync(join(tmpdir(), 'bake-conformance-hermes-'));
  try {
    const scriptFile = join(workDir, 'pump.json');
    // Pump Hermes timers and microtasks so async conformance tests settle and flush their report.
    writeFileSync(scriptFile, JSON.stringify([{ op: 'wait', ms: args.waitMs }]), 'utf8');

    const payload = await buildAndRunSuite({
      bin,
      workDir,
      name: 'main',
      scriptFile,
      entrySource: [
        `import ${JSON.stringify(hostRuntimePath)};`,
        `import urltestdata from ${JSON.stringify(urltestdataPath)};`,
        `import settersTests from ${JSON.stringify(settersPath)};`,
        `import toascii from ${JSON.stringify(toasciiPath)};`,
        `import { runConformanceSuites } from ${JSON.stringify(suitesPath)};`,
        `runConformanceSuites({ urltestdata, settersTests, toascii });`,
        '',
      ].join('\n'),
    });

    const barePayload = await buildAndRunSuite({
      bin,
      workDir,
      name: 'bare',
      scriptFile,
      entrySource: [
        `import urltestdata from ${JSON.stringify(urltestdataPath)};`,
        `import settersTests from ${JSON.stringify(settersPath)};`,
        `import toascii from ${JSON.stringify(toasciiPath)};`,
        `import { runBareJsiParitySuites } from ${JSON.stringify(suitesPath)};`,
        `runBareJsiParitySuites({ urltestdata, settersTests, toascii });`,
        '',
      ].join('\n'),
    });

    const audit = evaluateConformance(payload.results, xfailManifest.entries, BAKE_IMPLEMENTATIONS);
    const bareFailures = barePayload.results.filter((r) => !r.passed);
    const barePassed = barePayload.results.length - bareFailures.length;
    const bareOk = bareFailures.length === 0;
    const allOk = audit.ok && bareOk;

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            ok: allOk,
            hermesVersion: payload.hermesVersion,
            wptSummary: payload.wptSummary,
            audit,
            results: payload.results,
            bareParity: {
              ok: bareOk,
              total: barePayload.results.length,
              passed: barePassed,
              failed: bareFailures.length,
              wptSummary: barePayload.wptSummary,
              failures: bareFailures,
              results: barePayload.results,
            },
          },
          null,
          2,
        ),
      );
    } else {
      const { urltestdata: u, setters: s, toascii: a } = payload.wptSummary;
      const wptTotal = u.total + s.total + a.total;
      const wptPassed = u.passed + s.passed + a.passed;
      console.log(
        `Live Hermes WPT URL: ${wptPassed}/${wptTotal} passed ` +
          `(urltestdata ${u.passed}/${u.total}, setters ${s.passed}/${s.total}, toascii ${a.passed}/${a.total})`,
      );
      console.log('');
      console.log(formatConformanceReport(audit, payload.results, xfailManifest.entries, BAKE_IMPLEMENTATIONS));

      const { urltestdata: bu, setters: bs, toascii: ba } = barePayload.wptSummary;
      const bareWptTotal = bu.total + bs.total + ba.total;
      const bareWptPassed = bu.passed + bs.passed + ba.passed;
      console.log('');
      console.log(
        `Live Hermes Bare JSI Parity (url_ffi + bake_clone): ${bareWptPassed}/${bareWptTotal} WPT URL ` +
          `(urltestdata ${bu.passed}/${bu.total}, setters ${bs.passed}/${bs.total}, toascii ${ba.passed}/${ba.total}) | ` +
          `${barePassed}/${barePayload.results.length} checks passed`,
      );
      if (bareFailures.length > 0) {
        console.log('Bare JSI parity failures:');
        for (const f of bareFailures) {
          console.log(`  - [${f.api} / ${f.suite}] ${f.test}: ${f.error ?? 'failed'}`);
        }
      }
    }

    process.exit(allOk ? 0 : 1);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
