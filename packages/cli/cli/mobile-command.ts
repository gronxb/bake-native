import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BuildOptions } from './main.ts';
import { selectSigningTeam } from '../src/mobile-signing.ts';
import { sessionLauncher } from '../src/mobile-session.ts';
import type { runMobileDev } from './dev.ts';
import { runDevtools } from './run-command.ts';
import { Worker } from 'node:worker_threads';
import { reporter } from '../src/terminal.ts';
import { buildMobileApp, type MobileBuildOptions } from '../src/mobile-app.ts';
import { installMobileApp, launchMobileApp, selectMobileDevice, type MobileTarget } from '../src/mobile-devices.ts';
import { buildCommand } from '../src/build.ts';
import type { IntlUse } from '../src/build-checks.ts';

type Input = Extract<BuildOptions, { command: 'run' | 'package ios' | 'package android' }>;

function buildWithWorker(options: MobileBuildOptions) {
  return new Promise<ReturnType<typeof buildMobileApp>>((resolve, reject) => {
    const worker = new Worker(new URL('./mobile-worker.js', import.meta.url), { workerData: options });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Mobile build exited without a result (code ${code}).`)));
  });
}

export async function mobileCommand(opts: Input, target: MobileTarget, startDev: typeof runMobileDev) {
  const ios = opts.command === 'package ios' ? opts : undefined;
  const android = opts.command === 'package android' ? opts : undefined;
  const run = opts.command === 'run' ? opts : undefined;
  if (!opts.defaultAppId)
    throw new Error(`Set app.appId or app.${target}.appId in bake.config.ts before building a standalone app.`);
  const host = join(opts.root, target, target === 'ios' ? 'project.yml' : 'settings.gradle.kts');
  if (!existsSync(host))
    throw new Error(`Missing ${host}. Generate a host with pnpm create bake-app --targets ${target}.`);
  const remote = run?.session !== undefined ? sessionLauncher(target, run.session, run) : undefined;
  const device = run && !remote ? await selectMobileDevice(target, run) : undefined;
  const { root, defaultAppId: appId, json, release } = opts;
  const ui = reporter(json);
  const build = ui.prompt ? buildWithWorker : buildMobileApp;
  const physical = device ? device.kind === 'device' : ios?.device || ios?.ipa;
  const team = target === 'ios' && physical ? await selectSigningTeam(root, run?.team ?? ios?.team, json) : undefined;
  const report = await buildCommand({
    ...opts,
    // The checked-in XcodeGen and Gradle hosts reference dist/<platform>. --out selects the final product.
    out: join(root, 'dist'),
    packageStandalone: (artifacts?: Record<string, string>, intlUses?: IntlUse[]) =>
      build({
        root,
        target,
        artifacts,
        intlUses,
        hermesc: opts.hermesc ?? undefined,
        out: opts.out,
        release: release || ios?.ipa || android?.aab,
        bakenative: opts.bakenative && resolve(opts.bakenative),
        permissions: opts.permissions,
        iosMinimumOSVersion: opts.iosMinimumOSVersion,
        run: !!run,
        device: physical,
        deviceId: device?.id,
        abi: device?.abi,
        team,
        ipa: ios?.ipa,
        exportOptions: ios?.exportOptions,
        authKeyPath: ios?.authKeyPath,
        authKeyId: ios?.authKeyId,
        authKeyIssuerId: ios?.authKeyIssuerId,
        aab: android?.aab,
      }),
  });
  if (!run || !report.ok || !report.standalone) return;
  if (remote) {
    const status = `Launched ${appId} in ${run.session}`;
    if (ui.rich) ui.line('step', `Installing and opening ${appId} in ${run.session}`);
    remote(report.standalone, appId);
    if (json) console.log(JSON.stringify({ event: 'launched', target, session: run.session, appId }));
    else ui.line('success', status, '✓ ' + status);
    return;
  }
  if (!device) throw new Error('No device selected.');
  if (ui.rich) ui.line('step', `Installing on ${device.name}`);
  await installMobileApp(device, report.standalone);
  if (run.noDev || release) {
    await launchMobileApp(device, appId);
    const status = `Launched ${appId} on ${device.name}`;
    if (json) console.log(JSON.stringify({ event: 'launched', device, appId }));
    else ui.line('success', status, '✓ ' + status);
    return;
  }
  return startDev({
    root,
    target,
    id: device.id,
    appId,
    physical: device.kind === 'device',
    json,
    hermesc: opts.hermesc ?? undefined,
    strictAot: opts.strictAot,
    styles: opts.styles,
    hermescFlags: run.hermescFlags,
    viewport: opts.viewport,
    ...runDevtools(run),
  });
}
