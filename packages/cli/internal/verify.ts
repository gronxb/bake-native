import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire, findPackageJSON } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { flag, option } from '@optique/core/primitives';
import { string, type ValueParser } from '@optique/core/valueparser';
import { run as runParser } from '@optique/run';
import { defaultHermesc } from '../src/toolchain.js';
import { ANDROID_MIN_SDK, loadBakeConfig, resolveTargets, targetList } from '../cli/config.js';
import { connect } from '../cli/client.ts';
import { captureVerification } from './verify-capture.ts';

const targets = ['web', 'mac', 'ios'] as const;
type Target = (typeof targets)[number];
const supported = (target: string): target is Target => (targets as readonly string[]).includes(target);
const path = string({ metavar: 'PATH' });
const verifyTargets: ValueParser<'sync', Target[]> = {
  mode: targetList.mode,
  metavar: targetList.metavar,
  placeholder: ['web'],
  format: targetList.format,
  parse(input) {
    const result = targetList.parse(input);
    if (!result.success) return result;
    const allowed = result.value.filter(supported);
    if (!allowed.length || allowed.length !== result.value.length)
      return { success: false, error: message`Choose at least one verify target from web, mac, ios.` };
    return { success: true, value: allowed };
  },
};
const options = object({
  root: withDefault(option('--root', path, { description: message`App directory.` }), '.'),
  targets: optional(
    option('-t', '--target', verifyTargets, {
      description: message`Comma-separated targets: web, mac, ios. Defaults to the app's supported targets, or web without a config.`,
    }),
  ),
  e2eConfig: optional(
    option('--e2e-config', path, {
      description: message`App-local E2E config. Defaults to e2e.config.{ts,mts,js,mjs} at the app root.`,
    }),
  ),
  json: withDefault(flag('--json', { description: message`Print the verification report as JSON.` }), false),
  strict: withDefault(flag('--strict', { description: message`Exit 1 on verification findings.` }), false),
});
export async function runVerify() {
  await verifyCommand(
    runParser(options, {
      programName: 'node tools/verify-app.ts',
      help: { option: { names: ['-h', '--help'] } },
      errorExitCode: 2,
    }),
  );
}

type Finding = { check: string; cell: string; message: string };
type Capture = { cell: string; png: string; evidence: string; width: number; height: number; scale: number };
type Stage = { name: string; status: 'passed' | 'findings' | 'error'; detail: string };
const run = promisify(execFile);
const explain = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function e2eRunner(root: string, explicitConfig?: string) {
  const config = explicitConfig
    ? [resolve(root, explicitConfig)]
    : ['ts', 'mts', 'js', 'mjs'].map((ext) => join(root, `e2e.config.${ext}`));
  let configPath;
  for (const path of config) {
    try {
      await readFile(path);
      configPath = path;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  if (!configPath) throw new Error(`E2E config missing. Expected ${config.join(' or ')}.`);
  let manifest;
  try {
    manifest = findPackageJSON('e2e', pathToFileURL(join(root, 'package.json')));
  } catch (cause) {
    throw new Error(`Install e2e in the app at ${root} to run its E2E suite.`, { cause });
  }
  const bin = manifest && JSON.parse(await readFile(manifest, 'utf8')).bin?.e2e;
  if (typeof bin !== 'string' || !manifest) throw new Error("The app's e2e package has no e2e executable.");
  return { bin: resolve(dirname(manifest), bin), configPath };
}

async function verifyCommand(input: InferValue<typeof options>) {
  const root = resolve(input.root);
  const report = {
    schemaVersion: 1,
    root,
    targets: [] as Target[],
    strict: input.strict,
    status: 'passed',
    artifacts: null as string | null,
    stages: [] as Stage[],
    findings: [] as Finding[],
    captures: [] as Capture[],
  };
  const stage = async (name: string, work: () => Promise<string>) => {
    const before = report.findings.length;
    try {
      const detail = await work();
      report.stages.push({ name, status: report.findings.length > before ? 'findings' : 'passed', detail });
      return true;
    } catch (error) {
      report.stages.push({ name, status: 'error', detail: explain(error) });
      return false;
    }
  };

  // Build tools and the app's capture hook can log. Keep JSON stdout for the report.
  const write = process.stdout.write;
  if (input.json) process.stdout.write = process.stderr.write.bind(process.stderr) as typeof write;
  try {
    let config: Awaited<ReturnType<typeof loadBakeConfig>> = null;
    await stage('setup', async () => {
      config = await loadBakeConfig(root);
      report.targets = resolveTargets<Target>(input.targets, config, ['web'], (declared) => declared.filter(supported));
      if (!report.targets.length) throw new Error('The app declares no supported verify target (web, mac, ios).');
      const out = join(root, '.bake', 'verify');
      await mkdir(out, { recursive: true });
      report.artifacts = await mkdtemp(join(out, 'run-'));
      return report.artifacts;
    });

    if (report.artifacts) {
      const artifacts: string = report.artifacts;
      const bundle = join(artifacts, 'bundles');
      // Chromium is a reference for every native target, including native-only app configs.
      const buildTargets = [...new Set<Target>(['web', ...report.targets])];
      const built = await stage('build', async () => {
        const build = await (
          await import('../src/build.ts')
        ).buildTargets({
          root,
          out: bundle,
          targets: buildTargets,
          aotCheck: true,
          json: true,
          styles: [],
          androidMinSdk: config?.androidMinSdk ?? ANDROID_MIN_SDK,
          compiler: config?.compiler,
          bake: false,
          renderer: config?.config.renderer,
          fontSettings: config?.fontSettings,
          locales: config?.locales ?? [],
          unbaked: config ? !config.bake : false,
          allowEmptyFirstScreen: config?.config.allowEmptyFirstScreen,
          direct: config?.direct ?? { on: true, exclude: [] },
          hermesc: buildTargets.length > 1 ? defaultHermesc() : undefined,
          hermescFlags: '-O',
          viewport: '800x600',
        });
        const { compiled, aotText, ...details } = build as typeof build & {
          aotText?: string;
          aot?: { warnings: number };
          targets: Record<string, { diagnostics?: string[]; warnings?: string[] }>;
        };
        const file = join(artifacts, 'build.json');
        await writeFile(file, JSON.stringify(details, null, 2));
        if (!build.ok) {
          const failures = Object.entries(details.targets).flatMap(([target, result]) =>
            (result.diagnostics ?? []).map((diagnostic: string) => `${target} ${diagnostic}`),
          );
          throw new Error([...failures, ...build.diagnostics, file].join('\n'));
        }
        if (details.aot?.warnings)
          report.findings.push({
            check: 'build.aot',
            cell: buildTargets.join(', '),
            message: `${details.aot.warnings} AOT fast-path warning(s). See ${file}`,
          });
        for (const [cell, result] of Object.entries(details.targets))
          for (const message of result.warnings ?? []) report.findings.push({ check: 'build', cell, message });
        return `${buildTargets.join(', ')}. Report at ${file}`;
      });

      if (built) {
        await stage('e2e', async () => {
          const { bin, configPath } = await e2eRunner(root, input.e2eConfig);
          const e2eOut = join(artifacts, 'e2e');
          const names = report.targets.map((target) => (target === 'mac' ? 'macos' : target));
          const args = [bin, 'run', '--config', configPath, '--target', names.join(','), '--output', e2eOut];
          let status = 0;
          try {
            await run(process.execPath, args, {
              cwd: root,
              env: { ...process.env, BAKE_VERIFY_BUNDLES: bundle },
              maxBuffer: 16 * 1024 * 1024,
            });
          } catch (error) {
            const result = error as { code?: number; stdout?: string; stderr?: string };
            if (result.code !== 1)
              throw new Error((result.stderr?.trim() || result.stdout?.trim() || explain(error)) + `\n${e2eOut}`);
            status = 1;
          }
          const file = join(e2eOut, 'report.json');
          const { run: result } = JSON.parse(await readFile(file, 'utf8'));
          const summary = result?.summary;
          if (!summary?.executed || result.exitCode !== status)
            throw new Error(`E2E did not report an executed suite. See ${file}`);
          const missing = names.filter(
            (target) =>
              !result.results.some(
                (test: { kind: string; targetId: string; status: string }) =>
                  test.kind === 'test' &&
                  test.targetId === target &&
                  ['passed', 'failed', 'flaky'].includes(test.status),
              ),
          );
          if (missing.length) throw new Error(`E2E did not execute app tests on ${missing.join(', ')}. See ${file}`);
          if (status === 1)
            report.findings.push({
              check: 'e2e',
              cell: names.join(', '),
              message: `${summary.failed} test(s) failed. See ${file}`,
            });
          if (summary.flaky)
            report.findings.push({
              check: 'e2e',
              cell: names.join(', '),
              message: `${summary.flaky} test(s) were flaky. See ${file}`,
            });
          return `${summary.passed} passed, ${summary.failed} failed, ${summary.flaky} flaky, ${summary.skipped} skipped. Report at ${file}`;
        });
        await captureVerification({
          root,
          artifacts,
          bundle,
          targets: report.targets,
          stage,
          captures: report.captures,
          findings: report.findings,
          connect,
          require: createRequire(join(root, 'package.json')),
        });
      }
    }
  } finally {
    process.stdout.write = write;
  }

  const error = report.stages.some((entry) => entry.status === 'error');
  report.status = error ? 'error' : report.findings.length ? 'findings' : 'passed';
  if (input.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`app verification  ${report.targets.join(', ')}`);
    for (const { name, status, detail } of report.stages) console.log(`  ${status.padEnd(8)} ${name}  ${detail}`);
    const displayed = report.findings.slice(0, 12);
    for (const { check, cell, message } of displayed) console.log(`  warning  ${check} [${cell}]  ${message}`);
    if (displayed.length < report.findings.length)
      console.log(`  ${report.findings.length - displayed.length} more findings. Pass --json for the full list.`);
    console.log(
      `  ${report.captures.length} captures, ${report.findings.length} findings${report.artifacts ? `. Artifacts at ${report.artifacts}` : ''}`,
    );
  }
  process.exitCode = error ? 2 : input.strict && report.findings.length ? 1 : 0;
}
