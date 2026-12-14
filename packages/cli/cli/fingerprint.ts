// bake release fingerprint: the OTA compatibility fingerprint of each native target
// (src/fingerprint.ts), computed from the app's sources alone. An OTA update server that matches
// bundles to native binaries by hash records it when building a binary and compares it before
// deploying a bundle: equal hashes mean the bundle runs against that binary's shell interface.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { command, constant, flag, option } from '@optique/core/primitives';
import { string, type ValueParser } from '@optique/core/valueparser';
import { appModuleSpecs, appModules, moduleStatus, readLock } from '@bake-native/codegen';
import {
  fingerprintDiff,
  interfaceFingerprint,
  type FingerprintOptions,
  type NativeSurface,
  type NativeTarget,
  type OtaFingerprint,
} from '../src/fingerprint.ts';
import { configBuildFields, loadBakeConfig, resolveTargets, type LoadedConfig } from './config.js';

const path = string({ metavar: 'PATH' });
const glob = string({ metavar: 'GLOB' });
const NATIVE_TARGETS: readonly NativeTarget[] = ['ios', 'android', 'mac', 'windows'];

const nativeTargetList: ValueParser<'sync', NativeTarget[]> = {
  mode: 'sync',
  metavar: 'TARGETS',
  placeholder: ['ios'],
  parse(input) {
    const targets: NativeTarget[] = [];
    for (const token of input.split(/[\s,]+/).filter(Boolean)) {
      const trimmed = token.trim();
      if (trimmed === 'web') {
        return {
          success: false,
          error: message`web has no native shell; choose from ${NATIVE_TARGETS.join(', ')}.`,
        };
      }
      const target = NATIVE_TARGETS.find((t) => t === trimmed);
      if (!target) {
        return {
          success: false,
          error: message`Unknown native target ${token}. Choose from ${NATIVE_TARGETS.join(', ')}.`,
        };
      }
      if (!targets.includes(target)) targets.push(target);
    }
    if (!targets.length) {
      return {
        success: false,
        error: message`Specify at least one target from ${NATIVE_TARGETS.join(', ')}.`,
      };
    }
    return { success: true, value: targets };
  },
  format: (targets) => targets.join(','),
};

export const releaseFingerprint = command(
  'fingerprint',
  object({
    command: constant('release fingerprint'),
    targets: optional(
      option('-t', '--target', nativeTargetList, {
        description: message`Comma-separated native targets: ios, android, mac, windows. Default: the native targets in bake.config.ts, else ios, android, mac, windows.`,
      }),
    ),
    root: withDefault(option('--root', path, { description: message`The app's directory (its bake.config.ts).` }), '.'),
    extraSources: multiple(
      option('--extra-source', glob, {
        description: message`Also hash these files (a glob relative to the app; repeatable).`,
      }),
    ),
    ignorePaths: multiple(
      option('--ignore-path', glob, { description: message`Leave these files out of --extra-source (repeatable).` }),
    ),
    nativeVersion: optional(
      option('--native-version', string({ metavar: 'VERSION' }), {
        description: message`A value you bump to force a new OTA fingerprint.`,
      }),
    ),
    write: optional(
      option('--write', path, {
        description: message`Write the OTA fingerprints to this JSON file ({ "<target>": { engine, hash, sources } }), keeping other entries in it.`,
      }),
    ),
    compare: optional(
      option('--compare', path, {
        description: message`Compare with the OTA fingerprints in this JSON file and exit 1, naming what changed, when one differs.`,
      }),
    ),
    json: withDefault(
      flag('--json', {
        description: message`Print { "<target>": { engine, hash, sources } } (with --compare: { ok, targets, compare }).`,
      }),
      false,
    ),
  }),
  {
    brief: message`Print the OTA compatibility fingerprint of each native target.`,
    description: message`Hashes the native shell interface a bundle runs against for OTA updates, per target: the runtime contract, the first-party runtime modules and app/registry modules it calls (each by its spec interface), permissions, and the native views it renders. Implementation files, native dependencies and docs are left out: an OTA bundle runs in every binary with its fingerprint, so implementation-only edits keep OTA compatibility while spec or runtime contract changes produce a new hash. Reads the sources like bake check; writes no bundle.`,
  },
);

export type ReleaseFingerprintInput = InferValue<typeof releaseFingerprint>;

function readJsonObject(file: string, label: string): Record<string, any> {
  if (!existsSync(file)) throw new Error(`${label}: file not found: ${file}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e: any) {
    throw new Error(`${label}: invalid JSON in ${file}: ${e.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}: expected a JSON object in ${file}`);
  }
  return parsed as Record<string, any>;
}

/**
 * The OTA fingerprint of each of `targets`, from the app's sources: runs the build's checks
 * (as `bake check`, without the AOT report) to find what the bundle would require, then hashes it.
 */
export async function computeOtaFingerprints(
  root: string,
  targets: string[],
  options: FingerprintOptions = {},
  loadedConfig?: LoadedConfig | null,
): Promise<Record<string, OtaFingerprint>> {
  const config = loadedConfig === undefined ? await loadBakeConfig(root) : loadedConfig;
  const out = mkdtempSync(join(tmpdir(), 'bake-fingerprint-'));
  let report: any;
  try {
    report = await (
      await import('../src/build.ts')
    ).buildTargets({
      root,
      out,
      targets,
      json: true,
      strictAot: false,
      aotCheck: false,
      ...configBuildFields(config),
      checkOnly: true,
      hermesc: null,
      hermescFlags: '',
      bake: false,
      viewport: '800x600',
    });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const failed = targets.filter((t) => !report.targets[t]?.ok);
  if (failed.length)
    throw new Error(
      `bake release fingerprint: the app does not build for ${failed.join(', ')} (bake check shows why):\n` +
        failed.flatMap((t) => (report.targets[t]?.diagnostics ?? []).map((d: string) => `  ${t}: ${d}`)).join('\n'),
    );
  const specs = appModuleSpecs(root);
  // Where each registry module came from: clipboard@2.0.0, or clipboard@2.0.0+dirty.<hash>.
  const labels = new Map<string, string>();
  if (Object.keys(readLock(root).modules).length) {
    const folders = new Map(appModules(root).map((m) => [m.name, m.module]));
    for (const s of moduleStatus(root)) {
      const module = folders.get(s.name) ?? s.module;
      if (module) labels.set(module, `${s.name}@${s.label}`);
    }
  }
  return Object.fromEntries(
    targets.map((target) => [
      target,
      interfaceFingerprint({
        root,
        target,
        surface: report.targets[target].surface as NativeSurface,
        specs,
        labels,
        options,
      }),
    ]),
  );
}

export async function releaseFingerprintCommand(o: ReleaseFingerprintInput): Promise<void> {
  const root = resolve(o.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`bake release fingerprint: project directory not found: ${o.root}`);
  }
  const writePath = o.write ? resolve(o.write) : null;
  const comparePath = o.compare ? resolve(o.compare) : null;
  if (writePath && comparePath && writePath === comparePath) {
    throw new Error('--write and --compare cannot point to the same file.');
  }
  // Read and validate baseline / existing output files before running the build.
  const recorded = comparePath ? readJsonObject(comparePath, '--compare') : null;
  const existingWrite = writePath && existsSync(writePath) ? readJsonObject(writePath, '--write') : {};

  const config = await loadBakeConfig(root);
  const targets = resolveTargets<NativeTarget>(o.targets, config, [...NATIVE_TARGETS], (declared) =>
    declared.filter((t): t is NativeTarget => t !== 'web'),
  );
  if (!targets.length) {
    throw new Error(`bake release fingerprint: ${config?.name ?? 'bake.config.ts'} declares no native target`);
  }
  const options: FingerprintOptions = {
    ...(o.extraSources.length ? { extraSources: [...o.extraSources] } : {}),
    ...(o.ignorePaths.length ? { ignorePaths: [...o.ignorePaths] } : {}),
    ...(o.nativeVersion !== undefined ? { nativeVersion: o.nativeVersion } : {}),
  };
  const prints = await computeOtaFingerprints(root, targets, options, config);

  let changed = false;
  const compareResults: Record<
    string,
    {
      status: 'same' | 'changed' | 'missing';
      before: string | null;
      after: string;
      engineChanged: boolean;
      diff: { id: string; change: 'added' | 'removed' | 'changed' }[];
    }
  > = {};

  if (recorded) {
    for (const [target, fp] of Object.entries(prints)) {
      const before = recorded[target] as OtaFingerprint | undefined;
      if (!before) {
        changed = true;
        compareResults[target] = {
          status: 'missing',
          before: null,
          after: fp.hash,
          engineChanged: false,
          diff: [],
        };
        continue;
      }
      if (typeof before !== 'object' || typeof before.hash !== 'string' || !Array.isArray(before.sources)) {
        throw new Error(`--compare: invalid fingerprint entry for "${target}" in ${comparePath}`);
      }
      const engineChanged = before.engine !== fp.engine;
      const diff = fingerprintDiff(before, fp);
      const targetChanged = before.hash !== fp.hash;
      if (targetChanged) changed = true;
      compareResults[target] = {
        status: targetChanged ? 'changed' : 'same',
        before: before.hash,
        after: fp.hash,
        engineChanged,
        diff,
      };
    }
  }

  if (writePath) {
    mkdirSync(dirname(writePath), { recursive: true });
    writeFileSync(writePath, JSON.stringify({ ...existingWrite, ...prints }, null, 2) + '\n');
  }

  if (o.json) {
    const payload = recorded
      ? { ok: !changed, targets: prints, compare: { file: o.compare, changed, targets: compareResults } }
      : prints;
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  } else {
    for (const [target, fp] of Object.entries(prints)) {
      console.log(`${target.padEnd(8)} ${fp.hash}`);
      for (const s of fp.sources) {
        const id = s.type === 'contents' ? s.id : s.filePath;
        console.log(`    ${id.padEnd(28)} ${s.hash.slice(0, 12)}  ${s.reasons.join(', ')}`);
      }
      if (!recorded) continue;
      const cmp = compareResults[target]!;
      if (cmp.status === 'missing') {
        console.log(`    ${o.compare} has no ${target} OTA fingerprint`);
      } else if (cmp.status === 'changed') {
        console.log(
          `    changed since ${o.compare} (${cmp.before!.slice(0, 12)}…): rebuild the native app; an OTA bundle cannot reach the old binaries`,
        );
        if (cmp.engineChanged) {
          console.log(`      engine   ${recorded[target].engine} → ${fp.engine}`);
        }
        for (const d of cmp.diff) console.log(`      ${d.change.padEnd(8)} ${d.id}`);
        if (!cmp.engineChanged && !cmp.diff.length) {
          console.log(`      hash     recorded hash does not match computed sources`);
        }
      } else {
        console.log(`    same as ${o.compare}: OTA updates reach the binaries built with it`);
      }
    }
    if (writePath) console.log(`wrote ${relative(process.cwd(), writePath) || writePath}`);
  }
  if (changed) process.exitCode = 1;
}
