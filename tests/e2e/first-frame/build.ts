#!/usr/bin/env node
// Builds what pipeline.first-frame.config.ts runs on iOS: the brownfield app (Debug) with every
// catalog example baked (each has its frame.baked) plus a showcase copy whose bytecode is padded to
// about 10 MB (tools/perf/hbc-pad.ts, code that never runs), installed on E2E_IOS_DEVICE.
//   E2E_IOS_DEVICE=<udid> node tests/e2e/first-frame/build.ts [--pad-statements N]
//   node tests/e2e/first-frame/build.ts --target mac   (macOS: the bundles and FirstFrameMac, no device)
// Plus `stale`: an update that replaced app.hbc and not frame.baked. Its app.hbc is examples/app opening
// on another screen (Stats instead of Starter: build B), its frame.baked the one baked from
// examples/app itself (build A); first-frame/stale-snapshot.e2e.ts checks A's screen never shows.
// And `stale-hbc`: build A's bundle (manifest.json, app.css, frame.baked) with only its code
// (app.hbc and chunks/) replaced by build B's: its frame cache key (manifest.json's app.hbc sha) is
// build A's, so it shares `app`'s cached frames; none of A's may show.
// Build output: tests/e2e/.out/first-frame (git-ignored).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { paddedApp } from '../../../tools/perf/hbc-pad.ts';
import { checkFreeSimulator } from '../agent-device-runner.ts';
import { STALE_ROWS, assembleStale, staleSource } from './stale-fixture.ts';

const here = dirname(fileURLToPath(import.meta.url));
const e2e = join(here, '..');
const repo = join(e2e, '../..');
const { values: o } = parseArgs({
  options: {
    'pad-statements': { type: 'string', default: '132000' },
    'no-install': { type: 'boolean', default: false },
    target: { type: 'string', default: 'ios' },
  },
});
const mac = o.target === 'mac';
const udid = process.env.E2E_IOS_DEVICE;
if (!mac && !udid)
  throw new Error('set E2E_IOS_DEVICE to a booted simulator you hold (nothing here picks or creates one)');
if (!mac && !o['no-install']) checkFreeSimulator(udid);
const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { stdio: 'inherit', env });

/** The bytecode of a bundle: app.hbc starts it, the app's own code is in chunks/. */
const bytecodeMB = (bundle: string) =>
  readdirSync(bundle, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.hbc'))
    .reduce((sum, file) => sum + statSync(join(bundle, file)).size / 1e6, 0)
    .toFixed(1);

const padded = join(e2e, '.out/first-frame/padded-showcase');
paddedApp({ from: join(repo, 'examples/showcase'), to: padded, statements: Number(o['pad-statements']) });
// The example resolves its packages from the workspace: no link to a node_modules it lacks.
if (!existsSync(join(repo, 'examples/showcase/node_modules'))) rmSync(join(padded, 'node_modules'), { force: true });
// Build B of examples/app: the same app opening on Stats.
const stale = staleSource(join(e2e, '.out/first-frame/stale-app'));
if (mac) {
  // macOS (--target mac): every example baked for the host's window (FirstFrameMac, 900x700)
  // into .out/first-frame/mac/examples/<name>, the stale pairs (stale-fixture.ts), and the host.
  const out = join(e2e, '.out/first-frame/mac/examples');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const apps = {
    showcase: 'examples/showcase',
    norrow: 'examples/norrow',
    shadcn: 'examples/shadcn',
    pretext: 'examples/pretext',
    app: 'examples/app',
    padded,
    stale,
  };
  for (const [name, dir] of Object.entries(apps)) {
    const root = resolve(repo, dir);
    run('node', [
      join(repo, 'packages/cli/dist/bake.js'),
      'build',
      '--root',
      root,
      '--target',
      'mac',
      '--viewport',
      '900x700',
    ]);
    cpSync(join(root, 'dist/mac'), join(out, name), { recursive: true });
  }
  // `stale-hbc` starts as build A (examples/app); assembleStale gives it B's code.
  cpSync(join(out, 'app'), join(out, 'stale-hbc'), { recursive: true });
  assembleStale(out);
  console.log(`padded bytecode: ${bytecodeMB(join(out, 'padded'))} MB`);
  run('swift', ['build', '--package-path', join(here, 'mac'), '--product', 'FirstFrameMac']);
  console.log(
    `host: ${execFileSync('swift', ['build', '--package-path', join(here, 'mac'), '--show-bin-path'], { encoding: 'utf8' }).trim()}/FirstFrameMac`,
  );
  process.exit(0);
}
const extra = [
  `padded|${padded.slice(repo.length + 1)}|Padded showcase (10 MB app.hbc)|The showcase with app.hbc padded by code that never runs`,
  `stale|${stale.slice(repo.length + 1)}|${STALE_ROWS.stale.title}|${STALE_ROWS.stale.subtitle}`,
  // A build of examples/app; its code is replaced below (assembleStale).
  `stale-hbc|examples/app|${STALE_ROWS['stale-hbc'].title}|${STALE_ROWS['stale-hbc'].subtitle}`,
].join('\n');
run(join(repo, 'examples/ios-brownfield/build-octane.sh'), [], {
  ...process.env,
  BAKE_EXTRA_EXAMPLES: extra,
});
// The updates that replaced one part only (stale-fixture.ts).
assembleStale(join(repo, 'examples/ios-brownfield/App/OctaneBundle'));
console.log(`padded bytecode: ${bytecodeMB(join(repo, 'examples/ios-brownfield/App/OctaneBundle/padded'))} MB`);
run('xcodebuild', [
  '-quiet',
  '-project',
  join(repo, 'examples/ios-brownfield/iOSBrownfield.xcodeproj'),
  '-scheme',
  'iOSBrownfield',
  '-configuration',
  'Debug',
  '-destination',
  `platform=iOS Simulator,id=${udid}`,
  '-jobs',
  '4',
  '-derivedDataPath',
  join(e2e, '.out/first-frame/ios-build'),
  'build',
]);
if (!o['no-install'])
  run('xcrun', [
    'simctl',
    'install',
    udid,
    join(e2e, '.out/first-frame/ios-build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app'),
  ]);
