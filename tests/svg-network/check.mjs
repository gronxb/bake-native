#!/usr/bin/env node
// #695: a network SVG with text is drawn without its text, with exactly one warning. See README.md.
//   node tests/svg-network/check.mjs android --serial apksim:<instance>
//   node tests/svg-network/check.mjs windows --app <bakenative-app.exe> --probe <bakenative-win-probe.exe>
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { assertBuilt, assertInstalled } from './from-checkout.mjs';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const [platform, ...argv] = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => (flag(name) ? argv[argv.indexOf(name) + 1] : undefined);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const out = join(here, 'out');
const releaseChecks = flag('--release-checks'); // a normal bundle: no warning at all
const wanted = releaseChecks ? 0 : 1;
if (platform !== 'android' && platform !== 'windows') throw new Error('first argument: android or windows');

assertInstalled(root, here);
/** The build must be of this checkout, and `folder` (what the app gets) must be that build. */
function checkBuild(target, folder) {
  const used = assertBuilt(root, here, join(here, 'dist/symbols', target));
  const built = join(here, 'dist', target);
  const code = readdirSync(built, { recursive: true }).filter((name) => name.endsWith('.hbc'));
  for (const name of code)
    if (!readFileSync(join(built, name)).equals(readFileSync(join(folder, name))))
      throw new Error(`${name} in the app is another build`);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const dirty = git('status', '--porcelain', '--', 'packages', 'tests/svg-network') ? ', with local changes' : '';
  console.log(
    `==> The page is built from this checkout: ${git('rev-parse', 'HEAD')}${dirty}, ${used} files of packages/`,
  );
}

const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'))
  .map((n) => n.address);
// A home network before a VPN such as Tailscale (100.64.0.0/10).
const lan = addresses.find((at) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(at)) ?? addresses[0];
const host = opt('--host') ?? (platform === 'windows' ? '127.0.0.1' : lan);
if (!host) throw new Error('no address of this machine found: give --host <address>');

const svg = (text) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" width="120" height="60"><path d="M10 40V20h20v20zM50 40V8h20v32zM90 40V28h20v12z" fill="#3b82f6"/><path d="M5 42H115" stroke="#0f172a"/>${text}</svg>`;
const files = {
  '/chart.svg': svg('<text x="60" y="55" font-size="10" text-anchor="middle">Mon Tue Wed</text>'),
  '/plain.svg': svg(''),
};
const requests = {};
const server = createServer((req, res) => {
  const body = files[req.url];
  requests[req.url] = (requests[req.url] ?? 0) + 1;
  console.log(`    server: ${req.method} ${req.url}`);
  res.writeHead(body ? 200 : 404, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
  res.end(body);
});
// Only this machine for the desktop app; every interface for a simulator.
await new Promise((ready, fail) =>
  server
    .once('error', fail)
    .listen(Number(opt('--port') ?? 0), platform === 'windows' ? '127.0.0.1' : '0.0.0.0', ready),
);
const address = `http://${host}:${server.address().port}`;
console.log(`==> SVGs at ${address}`);
mkdirSync(out, { recursive: true });
if (!flag('--skip-build')) rmSync(join(here, 'dist'), { recursive: true, force: true });
writeFileSync(join(here, 'src/address.ts'), `export const ADDRESS = '${address}';\n`);

const env = { ...process.env, ANDROID_CLI_APKSIM: '1' };
if (releaseChecks) delete env.BAKE_DEV_CHECKS;
else env.BAKE_DEV_CHECKS = '1';
// Not spawnSync: the server of this process has to keep answering.
const run = (cmd, args, quiet = false) =>
  new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', quiet ? 'pipe' : 'inherit', 'inherit'] });
    let text = '';
    child.stdout?.on('data', (d) => (text += d));
    child.once('error', fail);
    child.once('close', (code) =>
      code ? fail(new Error(`${cmd} ${args.join(' ')}: exit ${code}\n${text}`)) : done(text),
    );
  });

/** Prints the result; the exit code is 0 only when all of it is as expected. */
function verdict(checks) {
  for (const [name, ok, got] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${got}`);
  console.log(`Requests: ${JSON.stringify(requests)}`);
  console.log('Look at the picture too: three blue bars on a line in every box, and no text in any of them.');
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
}
const counters = (text) => {
  const count = (name) => Number(text.match(new RegExp(`${name}: (\\d+)`))?.[1] ?? NaN);
  const [renders, loaded, failed, warnings] = ['Renders', 'Images loaded', 'failed', 'SVG text warnings'].map(count);
  return [
    ['Renders: 2', renders === 2, renders],
    ['Images loaded: 6', loaded === 6, loaded],
    ['Images failed: 0', failed === 0, failed],
    [`SVG text warnings: ${wanted}`, warnings === wanted, warnings],
  ];
};

if (platform === 'android') {
  const serial = opt('--serial');
  const buildOnly = flag('--build-only');
  if (!serial && !buildOnly) throw new Error('give --serial apksim:<instance>');
  const row = 'svg-network|tests/svg-network|SVG from the network|Text in a network SVG is left out, with one warning';
  if (!flag('--skip-build')) {
    const more = buildOnly ? ['--bundles-only'] : flag('--skip-rust') ? ['--skip-rust'] : [];
    await run(process.execPath, [
      'examples/android-brownfield/make.ts',
      '--no-run',
      '--only',
      'svg-network',
      '--extra',
      row,
      ...more,
    ]);
  } else console.log('    --skip-build: the APK must have been built with this address (--host and --port)');
  checkBuild('android', join(root, 'examples/android-brownfield/build/octane/svg-network'));
  if (buildOnly) process.exit(0);
  const app = 'com.bakenative.examples.brownfield';
  const apk = join(root, 'examples/android-brownfield/app/build/outputs/apk/release/app-release.apk');
  const device = ['--platform', 'android', '--serial', serial];
  const session = ['--session', `svg-network-${process.pid}`];
  await run('agent-device', ['install', app, apk, ...device, ...session]);
  try {
    const extras = ['--es', 'open', 'svg-network'].map((word) => `--launch-args=${word}`);
    await run('agent-device', ['open', app, '--relaunch', '--no-snapshot', ...device, ...session, ...extras]);
    let text = '';
    for (let i = 0; i < 20 && !text.includes('Check finished'); i++) {
      await wait(2000);
      text = await run('agent-device', ['snapshot', '--raw', '--json', ...session], true);
    }
    writeFileSync(join(out, 'android.json'), text);
    await run('agent-device', ['screenshot', join(out, 'android.png'), ...session]);
    // The counters are on the page, so a missing log does not hide a result.
    await run('agent-device', ['logs', 'read', '200', ...session], true).then(
      (log) =>
        log
          .split('\n')
          .filter((line) => line.includes('image-svg-text'))
          .forEach((line) => console.log(line)),
      () => console.log('    no log from this device: the count on the page is the result'),
    );
    console.log(`Picture: ${join(out, 'android.png')}`);
    verdict([
      ['The page finished', text.includes('Check finished'), text.includes('Check finished')],
      ...counters(text),
    ]);
  } finally {
    await run('agent-device', ['close', ...session], true).catch(() => {});
  }
} else {
  const [exe, probeExe] = [opt('--app'), opt('--probe')];
  if (!flag('--build-only') && !(exe && probeExe)) throw new Error('give --app and --probe');
  await run(process.execPath, ['packages/cli/dist/bake.js', 'build', '--root', here, '-t', 'windows']);
  checkBuild('windows', join(here, 'dist/windows'));
  if (!flag('--build-only')) {
    const bundle = join(here, 'dist/windows');
    const app = spawn(exe, ['--bundle', bundle, '--width', '390', '--height', '720', '--fresh-state'], { env });
    const probe = spawn(probeExe, { stdio: ['pipe', 'pipe', 'inherit'] });
    let log = '';
    for (const stream of [app.stdout, app.stderr]) stream.on('data', (d) => (log += d));
    const answers = new Map();
    createInterface({ input: probe.stdout }).on('line', (line) => {
      const answer = JSON.parse(line);
      answers.get(answer.id)?.(answer);
    });
    let id = 0;
    const ask = (command) =>
      new Promise((done) => {
        answers.set(++id, done);
        probe.stdin.write(JSON.stringify({ id, ...command }) + '\n');
      });
    try {
      let window;
      for (let i = 0; i < 60 && !window?.ok; i++) {
        await wait(250);
        window = await ask({ cmd: 'window', pid: app.pid });
      }
      if (!window?.ok) throw new Error(`the app shows no window (exit code ${app.exitCode})\n${log}`);
      await wait(10_000);
      await ask({ cmd: 'capture', hwnd: window.hwnd, out: join(out, 'windows.png'), method: 'window' });
      const lines = log.split('\n').filter((line) => line.includes('image-svg-text'));
      writeFileSync(join(out, 'windows.log'), log);
      lines.forEach((line) => console.log(line));
      console.log(`Picture: ${join(out, 'windows.png')} (it must show the counters of the README)`);
      const tree = JSON.stringify(await ask({ cmd: 'uia-tree', hwnd: window.hwnd }));
      verdict([[`Warnings in the log: ${wanted}`, lines.length === wanted, lines.length], ...counters(tree)]);
    } finally {
      app.kill();
      probe.stdin.end();
    }
  }
}
server.closeAllConnections();
server.close();
