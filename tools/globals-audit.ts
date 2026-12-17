#!/usr/bin/env node
// Mechanical globalThis audit & living support list generator for React Native vs BakeNative.
//
// Usage:
//   node tools/globals-audit.ts                       # probe live BakeNative + compare against saved RN baseline, write JSON + MD
//   node tools/globals-audit.ts --stdout              # print support-list JSON to stdout (no writes)
//   node tools/globals-audit.ts --format md --stdout  # print Markdown report to stdout
//   node tools/globals-audit.ts --no-probe            # re-generate from existing snapshots + decisions.json (fast, offline)
//   node tools/globals-audit.ts --refresh-rn --rn-root <dir> --rn-app <bundle-id-or-.app> [--sim-udid <udid>]
//   node tools/globals-audit.ts --check               # exit 1 if support-list.json / SUPPORT-LIST.md are stale
//   node tools/globals-audit.ts --strict-drift        # exit 1 if any runtime ↔ native-support.json drift exists
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAuditReport } from './globals-audit/classify.ts';
import {
  buildSupportListJsonObject,
  formatDesignDocMarkdown,
  formatSupportListJson,
  formatSupportListMarkdown,
  normalizeDesignDocForCheck,
  type DesignDocSeenMap,
} from './globals-audit/format.ts';
import { probeBakeRuntime } from './globals-audit/probe-bake.ts';
import { probeRnRuntime } from './globals-audit/probe-rn.ts';
import type { BakeLatestDump, DecisionsFile, NativeSupportGlobalsSpec, RnBaselineDump } from './globals-audit/types.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIT_DIR = join(repo, 'tools/globals-audit');
const SNAPSHOTS_DIR = join(AUDIT_DIR, 'snapshots');
const RN_SNAPSHOT_PATH = join(SNAPSHOTS_DIR, 'rn-baseline.json');
const BAKE_SNAPSHOT_PATH = join(SNAPSHOTS_DIR, 'bake-latest.json');
const DECISIONS_PATH = join(AUDIT_DIR, 'decisions.json');
const SUPPORT_JSON_PATH = join(AUDIT_DIR, 'support-list.json');
const SUPPORT_MD_PATH = join(AUDIT_DIR, 'SUPPORT-LIST.md');
const DESIGN_DOC_PATH = join(repo, 'docs/design/globals-support.md');
const NATIVE_SUPPORT_PATH = join(repo, 'packages/core/src/native-support.json');

interface CliOptions {
  refreshRn: boolean;
  noProbe: boolean;
  bakeOnly: boolean;
  stdout: boolean;
  check: boolean;
  verify: boolean;
  strictDrift: boolean;
  format: 'json' | 'md';
  out?: string;
  rnRoot?: string;
  rnApp?: string;
  simUdid?: string;
  appName?: string;
  bakeBin?: string;
  rnDumpPath?: string;
  bakeDumpPath?: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    refreshRn: false,
    noProbe: false,
    bakeOnly: false,
    stdout: false,
    check: false,
    verify: false,
    strictDrift: false,
    format: 'json',
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') continue;
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--refresh-rn') opts.refreshRn = true;
    else if (a === '--no-probe') opts.noProbe = true;
    else if (a === '--bake-only') opts.bakeOnly = true;
    else if (a === '--stdout') opts.stdout = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--verify') opts.verify = true;
    else if (a === '--strict-drift') opts.strictDrift = true;
    else if (a === '--format') {
      const v = argv[++i];
      if (v !== 'json' && v !== 'md') throw new Error(`Unsupported --format "${v}" (expected json or md)`);
      opts.format = v;
    } else if (a === '--out') opts.out = argv[++i];
    else if (a === '--rn-root') opts.rnRoot = argv[++i];
    else if (a === '--rn-app') opts.rnApp = argv[++i];
    else if (a === '--sim-udid') opts.simUdid = argv[++i];
    else if (a === '--app-name') opts.appName = argv[++i];
    else if (a === '--bake-bin') opts.bakeBin = argv[++i];
    else if (a === '--rn-dump') opts.rnDumpPath = argv[++i];
    else if (a === '--bake-dump') opts.bakeDumpPath = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function stripTimestampForCheck(jsonText: string): string {
  const obj = JSON.parse(jsonText) as Record<string, unknown>;
  delete obj.generatedAt;
  return JSON.stringify(obj, null, 2);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Usage: node tools/globals-audit.ts [options]

Options:
  --stdout                Print output to stdout instead of writing files
  --format json|md        Format for --stdout or --out (default: json)
  --out <path>            Write output to a custom file path
  --no-probe              Reuse saved snapshots without running Hermes/Simulator
  --bake-only             Omit React Native baseline from comparison
  --refresh-rn            Re-capture React Native live on iOS Simulator
  --rn-root <dir>         RN project path (required with --refresh-rn)
  --rn-app <id-or-.app>   RN simulator bundle ID or .app path (required with --refresh-rn)
  --sim-udid <udid>       Target booted iOS Simulator UDID
  --app-name <name>       AppRegistry root component name (defaults to CFBundleName)
  --bake-bin <path>       Path to bake_gpui_check binary
  --rn-dump <file>        Load RN snapshot from a specific JSON file
  --bake-dump <file>      Load BakeNative snapshot from a specific JSON file
  --check                 Verify generated support-list.json, SUPPORT-LIST.md and docs/design/globals-support.md are up to date
  --verify                Run all Expected result proof commands and stamp Seen dates only for checks that pass
  --strict-drift          Exit 1 if any runtime ↔ native-support.json drift is detected
`);
    return;
  }

  const nativeSupportRaw = readJson<{ globals: NativeSupportGlobalsSpec }>(NATIVE_SUPPORT_PATH);
  const decisions: DecisionsFile = existsSync(DECISIONS_PATH)
    ? readJson<DecisionsFile>(DECISIONS_PATH)
    : { format: 1, globals: {}, members: {} };

  // 1. Acquire React Native snapshot
  let rnDump: RnBaselineDump | null = null;
  if (!opts.bakeOnly) {
    if (opts.refreshRn) {
      if (!opts.rnRoot || !opts.rnApp) {
        throw new Error('--refresh-rn requires both --rn-root <dir> and --rn-app <bundle-id-or-.app>');
      }
      rnDump = await probeRnRuntime({
        rnRoot: opts.rnRoot,
        rnApp: opts.rnApp,
        simUdid: opts.simUdid,
        appName: opts.appName,
      });
      if (!opts.stdout && !opts.check) {
        writeJson(RN_SNAPSHOT_PATH, rnDump);
      }
    } else {
      const rnPath = opts.rnDumpPath ? resolve(opts.rnDumpPath) : RN_SNAPSHOT_PATH;
      if (existsSync(rnPath)) rnDump = readJson<RnBaselineDump>(rnPath);
    }
  }

  // 2. Acquire BakeNative snapshot
  let bakeDump: BakeLatestDump;
  let ranLiveBakeProbe = false;
  if (opts.bakeDumpPath) {
    bakeDump = readJson<BakeLatestDump>(resolve(opts.bakeDumpPath));
  } else if (opts.noProbe || opts.check) {
    if (!existsSync(BAKE_SNAPSHOT_PATH)) {
      throw new Error(`No saved BakeNative snapshot at ${BAKE_SNAPSHOT_PATH}. Run without --no-probe first.`);
    }
    bakeDump = readJson<BakeLatestDump>(BAKE_SNAPSHOT_PATH);
  } else {
    bakeDump = await probeBakeRuntime({ repoRoot: repo, bakeBin: opts.bakeBin });
    ranLiveBakeProbe = true;
    if (!opts.stdout && !opts.out) {
      writeJson(BAKE_SNAPSHOT_PATH, bakeDump);
    }
  }

  const report = buildAuditReport({
    rn: rnDump,
    bake: bakeDump,
    nativeSupport: nativeSupportRaw.globals,
    decisions,
  });

  const jsonText = formatSupportListJson(report);
  const mdText = formatSupportListMarkdown(report);
  const today = bakeDump.capturedAt.slice(0, 10);
  const initialSeen: DesignDocSeenMap = ranLiveBakeProbe ? { E5: `✅ ${today}` } : {};
  let designDocText = formatDesignDocMarkdown(report, { seen: initialSeen });

  if (opts.stdout) {
    process.stdout.write(opts.format === 'md' ? mdText : jsonText);
  } else if (opts.out) {
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, opts.format === 'md' ? mdText : jsonText, 'utf8');
    console.log(`globals-audit: wrote ${outPath}`);
  } else if (opts.check) {
    const stale: string[] = [];
    if (
      !existsSync(SUPPORT_JSON_PATH) ||
      stripTimestampForCheck(readFileSync(SUPPORT_JSON_PATH, 'utf8')) !== stripTimestampForCheck(jsonText)
    ) {
      stale.push('tools/globals-audit/support-list.json');
    }
    if (!existsSync(SUPPORT_MD_PATH) || readFileSync(SUPPORT_MD_PATH, 'utf8') !== mdText) {
      stale.push('tools/globals-audit/SUPPORT-LIST.md');
    }
    if (
      !existsSync(DESIGN_DOC_PATH) ||
      normalizeDesignDocForCheck(readFileSync(DESIGN_DOC_PATH, 'utf8')) !== normalizeDesignDocForCheck(designDocText)
    ) {
      stale.push('docs/design/globals-support.md');
    }
    if (stale.length > 0) {
      console.error(`globals-audit: out of date (${stale.join(', ')}). Run \`pnpm globals:audit\`.`);
      process.exit(1);
    }
    console.log('globals-audit: support-list.json, SUPPORT-LIST.md and docs/design/globals-support.md are up to date.');
  } else {
    writeFileSync(SUPPORT_JSON_PATH, jsonText, 'utf8');
    writeFileSync(SUPPORT_MD_PATH, mdText, 'utf8');
    writeFileSync(DESIGN_DOC_PATH, designDocText, 'utf8');

    if (opts.verify) {
      const verifiedSeen: DesignDocSeenMap = { ...initialSeen };
      const runCmd = (cmd: string, args: string[]) =>
        spawnSync(cmd, args, {
          cwd: repo,
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
          shell: process.platform === 'win32' && cmd === 'pnpm',
        });

      const e2 = runCmd('pnpm', ['exec', 'vitest', 'run', 'tools/globals-audit.test.ts']);
      verifiedSeen.E2 = e2.status === 0 ? `✅ ${today}` : `❌ exit ${e2.status}`;

      const e3 = runCmd(process.execPath, ['tools/globals-audit.ts', '--no-probe', '--stdout']);
      let e3Ok = e3.status === 0;
      if (e3Ok) {
        try {
          const parsed = JSON.parse(e3.stdout);
          e3Ok =
            Array.isArray(parsed?.rn?.webStandard) &&
            Array.isArray(parsed?.bakeNative?.webStandard) &&
            Boolean(parsed?.comparison) &&
            Boolean(parsed?.checklist);
        } catch {
          e3Ok = false;
        }
      }
      verifiedSeen.E3 = e3Ok ? `✅ ${today}` : `❌ exit ${e3.status}`;

      if (!ranLiveBakeProbe) {
        const e5 = runCmd(process.execPath, ['tools/globals-audit.ts', '--stdout']);
        let e5Ok = e5.status === 0;
        if (e5Ok) {
          try {
            const parsed = JSON.parse(e5.stdout);
            e5Ok = Array.isArray(parsed?.bakeNative?.webStandard) && Boolean(parsed?.bakeNative?.hermesVersion);
          } catch {
            e5Ok = false;
          }
        }
        verifiedSeen.E5 = e5Ok ? `✅ ${today}` : `❌ exit ${e5.status}`;
      }

      const e6 = runCmd(process.execPath, ['tools/globals-audit.ts', '--no-probe', '--stdout', '--strict-drift']);
      const e6ExpectedExit = report.drifts.length > 0 ? 1 : 0;
      verifiedSeen.E6 = e6.status === e6ExpectedExit ? `✅ ${today}` : `❌ exit ${e6.status}`;

      // Stamp E2/E3/E5/E6 first, then run E4 (doc-page) and E1 (--check) against the updated doc.
      verifiedSeen.E4 = '⏳';
      verifiedSeen.E1 = '⏳';
      designDocText = formatDesignDocMarkdown(report, { seen: verifiedSeen });
      writeFileSync(DESIGN_DOC_PATH, designDocText, 'utf8');

      const e4 = runCmd(process.execPath, ['tools/doc-page.ts', 'docs/design/globals-support.md']);
      verifiedSeen.E4 = e4.status === 0 ? `✅ ${today}` : `❌ exit ${e4.status}`;

      const e1 = runCmd(process.execPath, ['tools/globals-audit.ts', '--check']);
      verifiedSeen.E1 = e1.status === 0 ? `✅ ${today}` : `❌ exit ${e1.status}`;

      designDocText = formatDesignDocMarkdown(report, { seen: verifiedSeen });
      writeFileSync(DESIGN_DOC_PATH, designDocText, 'utf8');
    }

    const s = report.summary;
    const jsonSummary = buildSupportListJsonObject(report);
    const bakeStdOfficial = s.bakeEcmascript + jsonSummary.bakeNative.webStandard.length;
    console.log(
      `globals-audit: wrote support-list.json, SUPPORT-LIST.md & docs/design/globals-support.md ` +
        `(RN std=${s.rnEcmascript + s.rnWebStandard}, Bake std=${bakeStdOfficial}, ` +
        `planned=${jsonSummary.checklist.plannedGlobals.length} globals + ${jsonSummary.checklist.plannedMembers.length} members, drifts=${s.driftCount})`,
    );
  }

  if (opts.strictDrift && report.drifts.length > 0) {
    console.error(`globals-audit: ${report.drifts.length} drift(s) found:`);
    for (const d of report.drifts) console.error(`  - [${d.id}] ${d.target}: ${d.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
