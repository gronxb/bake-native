import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build as viteBuild } from 'vite';
import { buildBakeBareProbeScript, buildBakeEntryScript, extractDumpFromLog } from './probe-script.ts';
import type { BakeLatestDump, RuntimeSnapshot } from './types.ts';

export interface ProbeBakeOptions {
  repoRoot: string;
  bakeBin?: string;
}

export function resolveBakeCheckBinary(repoRoot: string, explicit?: string): string {
  if (explicit) {
    const p = resolve(explicit);
    if (!existsSync(p)) throw new Error(`bake_gpui_check binary not found at ${p}`);
    return p;
  }
  const ext = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    ...(process.env.CARGO_TARGET_DIR
      ? [
          join(process.env.CARGO_TARGET_DIR, `release/bake_gpui_check${ext}`),
          join(process.env.CARGO_TARGET_DIR, `debug/bake_gpui_check${ext}`),
        ]
      : []),
    join(repoRoot, `native/rust/target/release/bake_gpui_check${ext}`),
    join(repoRoot, `native/rust/target/debug/bake_gpui_check${ext}`),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(
    `bake_gpui_check binary not found. Build it first with:\n` +
      `  cargo build --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --bin bake_gpui_check\n` +
      `or pass --bake-bin <path>.`,
  );
}

function makeBakeDefines(enabled: boolean, label: string): Record<string, string> {
  return {
    __PROBE_LABEL__: JSON.stringify(label),
    __BAKE_TARGET__: JSON.stringify(process.platform === 'darwin' ? 'macos' : process.platform),
    __BAKE_DEV__: 'false',
    __BAKE_CANVAS__: String(enabled),
    __BAKE_DIALOGS__: String(enabled),
    __BAKE_ELEMENT_API__: String(enabled),
    __BAKE_FRAME_EXCLUDED__: 'false',
    __BAKE_HMR_RELOAD__: 'false',
    __BAKE_LOCALES__: JSON.stringify(['en']),
    __BAKE_MEDIA__: String(enabled),
    __BAKE_PAGE_ELEMENTS__: String(enabled),
    __BAKE_PHASE_TIMINGS__: 'false',
    __BAKE_POPOVER__: String(enabled),
    __BAKE_SCREENS__: '[]',
    __BAKE_DEFAULT_SCREEN__: 'null',
    __BAKE_VIEW_REF__: String(enabled),
    __BAKE_VISIBILITY__: String(enabled),
    __BAKE_VISUAL_VIEWPORT__: String(enabled),
    __BAKE_WEB_CRYPTO__: String(enabled),
    __BAKE_WEB_FETCH__: String(enabled),
    __BAKE_WEB_SOCKET__: String(enabled),
  };
}

function runBakeBundle(bin: string, bundlePath: string): RuntimeSnapshot {
  const res = spawnSync(bin, ['--bundle', bundlePath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  if (!output.includes('GLOBAL_DUMP_BEGIN:')) {
    throw new Error(`bake_gpui_check failed (status=${res.status}) for ${bundlePath}:\n${output.slice(0, 1500)}`);
  }
  return extractDumpFromLog<RuntimeSnapshot>(output);
}

/**
 * Probes BakeNative live across all three layers:
 * - `bare`: raw Hermes + `bake_jsi.cpp` before `host-runtime.js`
 * - `minimal`: `@bake-native/core/host-runtime` with optional `__BAKE_*__` flags off
 * - `full`: `@bake-native/core/host-runtime` with all `__BAKE_*__` flags on
 */
export async function probeBakeRuntime(opts: ProbeBakeOptions): Promise<BakeLatestDump> {
  const bin = resolveBakeCheckBinary(opts.repoRoot, opts.bakeBin);
  const hostRuntimePath = join(opts.repoRoot, 'packages/core/src/host-runtime.js');
  const workDir = mkdtempSync(join(tmpdir(), 'bake-globals-audit-'));

  try {
    const bareFile = join(workDir, 'bare.js');
    writeFileSync(bareFile, buildBakeBareProbeScript('bake-bare'), 'utf8');
    const bare = runBakeBundle(bin, bareFile);

    const entryFile = join(workDir, 'entry.js');
    writeFileSync(entryFile, buildBakeEntryScript(hostRuntimePath), 'utf8');

    const snapshots: Partial<Record<'minimal' | 'full', RuntimeSnapshot>> = {};
    for (const [mode, enabled] of [
      ['minimal', false],
      ['full', true],
    ] as const) {
      const outDir = join(workDir, `dist-${mode}`);
      await viteBuild({
        configFile: false,
        logLevel: 'silent',
        define: makeBakeDefines(enabled, `bake-${mode}`),
        build: {
          outDir,
          emptyOutDir: true,
          minify: false,
          lib: {
            entry: entryFile,
            formats: ['iife'],
            name: 'BakeGlobalsProbe',
            fileName: () => 'bundle.js',
          },
        },
      });
      snapshots[mode] = runBakeBundle(bin, join(outDir, 'bundle.js'));
    }

    return {
      format: 1,
      runtime: 'bakenative',
      platform: process.platform === 'darwin' ? 'macos' : process.platform,
      capturedAt: new Date().toISOString(),
      bare,
      minimal: snapshots.minimal!,
      full: snapshots.full!,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
