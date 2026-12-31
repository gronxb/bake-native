// Unit tests of the shared e2e pieces: targets, the PC Android provider, the adb fixture and
// expectParity's verdict. No device, no network, no Chromium (fakes only).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { cloudCommand } from './cloud-command.ts';
import { adbFixture, checkAndroidSerial, createAdb } from './adb.ts';
import { ParityError, expectParity, verdictOf } from './parity.ts';
import {
  AGENT_DEVICE_RPC_PROTOCOL,
  agentDeviceCloud,
  localCaptureDevice,
  bridgeCliArgs,
  buildCliArgs,
  sessionSetupCommands,
  checkDaemonUrl,
  findAgentDeviceCloudSession,
  isTailnetHost,
  pcAndroid,
} from './providers.ts';
import { BUNDLES, SERVE, androidTarget, cloudMobileTarget, iosTarget, pcAndroidTarget, webTarget } from './targets.ts';

const fakeEngine = (options) => ({ options });

test('targets: iOS takes the run device and one session per simulator', () => {
  const t = iosTarget(fakeEngine, { env: { E2E_IOS_DEVICE: 'AAAA' } });
  assert.equal(t.name, 'ios');
  assert.deepEqual(t.engine.options, { platform: 'ios', device: 'AAAA', session: 'e2e-ios-AAAA' });
  assert.deepEqual(t.app, { bundleId: BUNDLES.iosBrownfield });
  // No device: the target still builds (the config loads), with a device name agent-device rejects.
  assert.equal(iosTarget(fakeEngine, { env: {} }).engine.options.device, 'E2E_IOS_DEVICE-is-not-set');
  assert.equal(
    iosTarget(fakeEngine, { name: 'ios-duo', env: { E2E_IOS_DEVICE: 'B', E2E_IOS_SESSION: 's' } }).engine.options
      .session,
    's',
  );
});

test('targets: Android refuses reserved emulators', () => {
  assert.throws(() => androidTarget(fakeEngine, { env: { E2E_ANDROID_SERIAL: 'emulator-5554' } }), /reserved/);
  assert.equal(
    androidTarget(fakeEngine, { env: { E2E_ANDROID_SERIAL: 'emulator-5580' } }).engine.options.device,
    'emulator-5580',
  );
  const pc = pcAndroidTarget(fakeEngine);
  assert.equal(pc.name, 'android-pc');
  assert.equal(pc.engine.options.device.name, 'pc-android');
});

test('targets: web serves a dist with the shared server', () => {
  const t = webTarget(fakeEngine, { root: '.out/web' });
  assert.equal(t.app.url, 'http://127.0.0.1:0');
  assert.deepEqual(t.app.command.args, [SERVE, '.out/web', '{port}']);
  assert.match(SERVE, /tests[\\/]parity[\\/]lib[\\/]serve\.ts$/); // either separator (Windows)
  assert.throws(() => webTarget(fakeEngine, {}), /root/);
});

const request = (over = {}) => ({
  platform: 'android',
  targetName: 'android-pc',
  slot: 0,
  slots: 1,
  agentDeviceVersion: '0.22.4',
  runId: 'r',
  env: { BAKE_PC_ANDROID_SERIAL: 'emulator-5580', BAKE_PC_AGENT_DEVICE_TOKEN: 'tok' },
  signal: new AbortController().signal,
  log: () => {},
  ...over,
});
const health =
  (body, status = 200) =>
  async () => ({ ok: status === 200, status, json: async () => body });

test('pcAndroid: a lease names the tunnelled daemon and the serial', async () => {
  const seen = [];
  const p = pcAndroid({
    fetch: async (url, o) => {
      seen.push(url);
      return health({ ok: true, version: '0.22.4', rpcProtocolVersion: AGENT_DEVICE_RPC_PROTOCOL })();
    },
  });
  const lease = await p.acquire(request());
  assert.deepEqual(lease, {
    id: 'pc-android:emulator-5580',
    daemon: { baseUrl: 'http://127.0.0.1:4310/agent-device', authToken: 'tok' },
    deviceId: 'emulator-5580',
  });
  assert.deepEqual(seen, ['http://127.0.0.1:4310/agent-device/health']);
  await p.release(lease, { log: () => {} });
});

test('pcAndroid: fails closed', async () => {
  const ok = health({ ok: true, version: '0.22.4', rpcProtocolVersion: 3 });
  assert.throws(() => pcAndroid({ baseUrl: 'http://192.0.2.10:4310' }), /neither loopback nor on the tailnet/);
  assert.throws(() => pcAndroid({ baseUrl: 'http://100.128.0.1:4310' }), /tailnet/);
  assert.throws(() => pcAndroid({ baseUrl: 'http://ts.net.example.com:4310' }), /tailnet/);
  await assert.rejects(
    pcAndroid({ fetch: ok }).acquire(request({ env: { BAKE_PC_ANDROID_SERIAL: 'emulator-5580' } })),
    /BAKE_PC_AGENT_DEVICE_TOKEN/,
  );
  await assert.rejects(
    pcAndroid({ fetch: ok }).acquire(request({ env: { BAKE_PC_AGENT_DEVICE_TOKEN: 't' } })),
    /BAKE_PC_ANDROID_SERIAL/,
  );
  await assert.rejects(pcAndroid({ fetch: ok, serial: 'emulator-5556' }).acquire(request()), /reserved/);
  await assert.rejects(pcAndroid({ fetch: ok }).acquire(request({ slots: 2 })), /one emulator/);
  await assert.rejects(
    pcAndroid({ fetch: health({ ok: true, version: '0.20.0', rpcProtocolVersion: 3 }) }).acquire(request()),
    /0\.20\.0/,
  );
  await assert.rejects(
    pcAndroid({ fetch: health({ ok: true, version: '0.22.4', rpcProtocolVersion: 2 }) }).acquire(request()),
    /protocol 2/,
  );
  await assert.rejects(pcAndroid({ fetch: health({}, 401) }).acquire(request()), /401/);
  await assert.rejects(
    pcAndroid({
      fetch: async () => {
        throw new Error('ECONNREFUSED');
      },
    }).acquire(request()),
    /tunnel/,
  );
  assert.equal(checkDaemonUrl('http://[::1]:4310/').hostname, '[::1]');
});

test('pcAndroid: a tailnet daemon URL is accepted', async () => {
  for (const h of [
    '100.64.0.1',
    '100.64.0.2',
    '100.127.255.254',
    'pc.tailnet.ts.net',
    'PC.TAILNET.TS.NET.',
    '[fd7a:115c:a1e0::1]',
  ]) {
    assert.ok(isTailnetHost(h), h);
  }
  for (const h of ['100.63.255.255', '100.128.0.1', '10.0.0.5', '192.168.0.10', 'ts.net.example.com', '[fd00::1]']) {
    assert.ok(!isTailnetHost(h), h);
  }
  const seen = [];
  const p = pcAndroid({
    baseUrl: 'http://pc.tailnet.ts.net:4310/agent-device/',
    fetch: async (url) => {
      seen.push(url);
      return health({ ok: true, version: '0.22.4', rpcProtocolVersion: 3 })();
    },
  });
  const lease = await p.acquire(request());
  assert.equal(lease.daemon.baseUrl, 'http://pc.tailnet.ts.net:4310/agent-device');
  assert.deepEqual(seen, ['http://pc.tailnet.ts.net:4310/agent-device/health']);
});

test('adb: calls go to the serial (and the remote server), overrides are undone', async () => {
  const calls = [];
  const exec = async (file, args, o) => {
    calls.push({ file, args, server: o.env.ADB_SERVER_SOCKET });
    const reads = {
      'wm size': 'Physical size: 1080x1920',
      'wm density': 'Physical density: 420',
      'settings get system font_scale': 'null',
    };
    return { stdout: Buffer.from(reads[args[3]] ?? 'ok'), stderr: Buffer.alloc(0) };
  };
  const adb = createAdb({ serial: 'emulator-5580', server: 'tcp:127.0.0.1:15037', exec, env: {} });
  assert.equal(await adb.shell('getprop ro.build.version.sdk'), 'ok');
  await adb.display({ size: [1640, 2600], density: 320 });
  await adb.fontScale(1.3);
  await adb.runAs('com.bakenative.demo', "cp -r /data/local/tmp/x files/'y'");
  await adb.broadcast('com.bakenative.parity5.NEXT', { phase: 'hydrate' });
  assert.deepEqual(await adb.reset(), []);
  assert.deepEqual(await adb.reset(), []); // nothing left to undo
  const shells = calls.map((c) => c.args.slice(2).join(' '));
  assert.ok(
    calls.every(
      (c) =>
        c.file === 'adb' && c.args[0] === '-s' && c.args[1] === 'emulator-5580' && c.server === 'tcp:127.0.0.1:15037',
    ),
  );
  assert.deepEqual(shells, [
    'shell getprop ro.build.version.sdk',
    'shell wm size',
    'shell wm size 1640x2600',
    'shell wm density',
    'shell wm density 320',
    'shell settings get system font_scale',
    'shell settings put system font_scale 1.3',
    `shell run-as com.bakenative.demo sh -c 'cp -r /data/local/tmp/x files/'\\''y'\\'''`,
    "shell am broadcast -a 'com.bakenative.parity5.NEXT' --es 'phase' 'hydrate'",
    'shell wm size reset',
    'shell wm density reset',
    'shell settings delete system font_scale',
  ]);
  assert.throws(() => createAdb({ serial: 'emulator-5558' }), /reserved/);
  assert.throws(() => checkAndroidSerial(undefined), /required/);
});

function displayFixture() {
  const calls: string[] = [];
  const replies = new Map([
    ['wm size', 'Physical size: 1080x1920\r\nOverride size: 800x1200'],
    ['wm density', 'Physical density: 420\nOverride density: 360'],
    ['settings get system font_scale', '1.25'],
  ]);
  const failures = new Set<string>();
  const exec = async (_file, args) => {
    const cmd = args[3];
    calls.push(cmd);
    if (failures.has(cmd)) throw new Error('failed ' + cmd);
    return { stdout: Buffer.from(replies.get(cmd) ?? ''), stderr: Buffer.alloc(0) };
  };
  return { calls, replies, failures, options: { serial: 'fixture', exec } };
}

test('adb fixture: failure restores the first values across resets and repeated writes', async () => {
  const { calls, options, replies } = displayFixture();
  const before = process.listenerCount('SIGINT');
  await assert.rejects(
    adbFixture(options)({}, async (adb) => {
      await adb.display({ size: null, density: null });
      await adb.fontScale(1);
      replies.set('settings get system font_scale', '1');
      await adb.fontScale(1.5);
      await adb.display({ size: [600, 900], density: 300 });
      throw new Error('test failed');
    }),
    /test failed/,
  );
  assert.deepEqual(calls, [
    'wm size',
    'wm size reset',
    'wm density',
    'wm density reset',
    'settings get system font_scale',
    'settings put system font_scale 1',
    'settings get system font_scale',
    'settings put system font_scale 1.5',
    'wm size 600x900',
    'wm density 300',
    'wm size 800x1200',
    'wm density 360',
    'settings put system font_scale 1.25',
  ]);
  assert.equal(process.listenerCount('SIGINT'), before);
});

test('adb: unknown values are never overwritten, untouched settings are not restored', async () => {
  const { calls, replies, options } = displayFixture();
  const adb = createAdb(options);
  replies.set('wm size', 'Physical size: 1080x1920\nOverride size: unknown');
  replies.set('wm density', '');
  await assert.rejects(adb.display({ size: null }), /size/);
  await assert.rejects(adb.display({ density: 320 }), /density/);
  await adb.fontScale(1.25);
  const font = 'settings get system font_scale';
  replies.set(font, 'unavailable');
  await assert.rejects(adb.fontScale(1), /font_scale/);
  assert.deepEqual(await adb.reset(), []);
  assert.deepEqual(calls, ['wm size', 'wm density', font, font]);
});

test('adb: a partial write is reversible, failed restores alone are retried and a new run reads afresh', async () => {
  const { calls, failures, replies, options } = displayFixture();
  const adb = createAdb(options);
  failures.add('wm density 300');
  await assert.rejects(adb.display({ size: [600, 900], density: 300 }), /density/);
  failures.add('wm size 800x1200');
  assert.deepEqual(await adb.reset(), ['failed wm size 800x1200']);
  assert.deepEqual(calls.slice(-2), ['wm size 800x1200', 'wm density 360']);
  failures.clear();
  calls.length = 0;
  assert.deepEqual(await Promise.all([adb.reset(), adb.reset()]), [[], []]);
  assert.deepEqual(calls, ['wm size 800x1200']);
  replies.set('wm size', 'Physical size: 1080x1920\nOverride size: 480x800');
  await adb.display({ size: null });
  await adb.reset();
  assert.deepEqual(calls.slice(-3), ['wm size', 'wm size reset', 'wm size 480x800']);
});

// Exercise real process listeners in a child, never signal the test runner.
function signalChild(body: string) {
  const source = `import { createAdb } from '${new URL('./adb.ts', import.meta.url).href}';\n${body}`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(child.error);
  return child;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`adb: ${signal} drains an in-flight write and restores before termination`, () => {
    const child = signalChild(`
      import { setTimeout as delay } from 'node:timers/promises';
      const signal = '${signal}';
      const adb = createAdb({ serial: 'fixture', exec: async (_, args) => {
        const cmd = args[3];
        if (cmd === 'wm size') return { stdout: 'Physical size: 800x1200\\nOverride size: 640x960' };
        if (cmd === 'wm density') return { stdout: 'Physical density: 360\\nOverride density: 280' };
        if (cmd === 'settings get system font_scale') return { stdout: '1.25' };
        if (cmd === 'settings put system font_scale 1') {
          if (process.platform === 'win32') process.emit(signal, signal);
          else process.kill(process.pid, signal);
          await delay(30);
        }
        console.log(cmd);
        return { stdout: '' };
      }});
      await adb.display({ size: null, density: null });
      await adb.fontScale(1);
      await delay(200);
      console.log('still running');
    `);
    assert.deepEqual(
      child.stdout.trim().split(/\r?\n/),
      [
        'wm size reset',
        'wm density reset',
        'settings put system font_scale 1',
        'wm size 640x960',
        'wm density 280',
        'settings put system font_scale 1.25',
      ],
      child.stderr,
    );
    if (process.platform !== 'win32') assert.equal(child.signal, signal);
  });

  const cases = [[1, 'on'], [2, 'on'], [2, 'once']] as const;
  test.each(cases)(`adb: ${signal} × %i with %s during a second device's first read blocks late writes`, (count, mode) => {
    const child = signalChild(`
      const signal = '${signal}';
      const other = () => console.log('other');
      process[${JSON.stringify(mode)}](signal, other);
      const release = Promise.withResolvers();
      const first = createAdb({ serial: 'A', exec: async (_, args) => {
        if (args[3] === 'wm density') return { stdout: 'Physical density: 420\\nOverride density: 300' };
        if (args[3] === 'wm density 300') await release.promise;
        console.log(args[3]);
        return { stdout: '' };
      }});
      const second = createAdb({ serial: 'B', exec: async (_, args) => {
        if (args[3] === 'wm size') {
          for (let i = 0; i < ${count}; i++) process.emit(signal, signal);
          return { stdout: 'Physical size: 800x1200\\nOverride size: 700x900' };
        }
        console.log('late write', args[3]);
        return { stdout: '' };
      }});
      await first.display({ density: 200 });
      await second.display({ size: signal === 'SIGINT' ? [500, 800] : null });
      const late = first.display({ density: 100 });
      release.resolve();
      await late;
      await new Promise(resolve => setImmediate(resolve));
      console.log(process.listeners(signal).includes(other), process.listenerCount(signal), process.listenerCount(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT'));
    `);
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(child.stdout.trim().split(/\r?\n/), [
      'wm density 200',
      ...Array(mode === 'once' ? 1 : count).fill('other'),
      'wm density 300',
      mode === 'once' ? 'false 0 0' : 'true 1 0',
    ]);
  });
}

const fakeReport = (over) => ({ platform: 'mac', variant: 'app-starter', failures: [], notes: [], ...over });

test('expectParity: the harnesses verdict', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'expect-parity-'));
  const judge = (r) => async (input) => ({ ...fakeReport(r), dir: input.dir });
  // Passes: the report is written and returned.
  const ok = await expectParity({ dir, platform: 'mac', variant: 'app-starter', hydrated: {} }, { judge: judge({}) });
  assert.deepEqual(ok.failures, []);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).failures, []);
  // The caller's failures and the after-checks count.
  await assert.rejects(
    expectParity(
      { dir, platform: 'mac', variant: 'v', hydrated: {}, failures: ['adoption check: 1 difference(s)'] },
      { judge: judge({}) },
    ),
    (e) =>
      e instanceof ParityError &&
      /1 difference\(s\) from Chromium/.test(e.message) &&
      e.report.failures[0].startsWith('adoption'),
  );
  await assert.rejects(
    expectParity(
      { dir, platform: 'mac', variant: 'v', hydrated: {}, after: () => ['platform UI: bar moved'] },
      { judge: judge({}) },
    ),
    /platform UI/,
  );
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).failures, ['platform UI: bar moved']);
  // A self-test cell passes on its catches, not on its (expected) differences.
  const caught = { failures: ['structure: .brand x'], caught: [{ what: '.brand padding', caught: true }] };
  const r = await expectParity(
    { dir, platform: 'mac', variant: 'app-starter+mutated', hydrated: {} },
    { judge: judge(caught) },
  );
  assert.equal(r.selftest, 'all injected differences caught');
  const missed = { failures: [], caught: [{ what: '.lede width', caught: false }] };
  await assert.rejects(
    expectParity({ dir, platform: 'mac', variant: 'app-starter+mutated', hydrated: {} }, { judge: judge(missed) }),
    /NOT CAUGHT: \.lede width/,
  );
  assert.deepEqual(verdictOf(fakeReport({ failures: ['x'] })), {
    ok: false,
    mutation: false,
    failures: ['x'],
    selftest: null,
  });
});

test('targets: multi-device pools and cloudMobileTarget', () => {
  const iosPool = iosTarget(fakeEngine, { env: { E2E_IOS_DEVICE: 'UDID-1, UDID-2' } });
  assert.deepEqual(iosPool.engine.options.device, ['UDID-1', 'UDID-2']);
  assert.equal(iosPool.engine.options.session, 'e2e-ios-pool');

  const androidPool = androidTarget(fakeEngine, { env: { E2E_ANDROID_SERIAL: 'emulator-5580,emulator-5582' } });
  assert.deepEqual(androidPool.engine.options.device, ['emulator-5580', 'emulator-5582']);
  assert.throws(
    () => androidTarget(fakeEngine, { env: { E2E_ANDROID_SERIAL: 'emulator-5580,emulator-5554' } }),
    /reserved/,
  );

  const cloudIos = cloudMobileTarget(fakeEngine, { platform: 'ios', provider: { sessions: ['demo'] } });
  assert.equal(cloudIos.name, 'ios-cloud');
  assert.equal(cloudIos.app.bundleId, BUNDLES.iosBrownfield);
  assert.equal(cloudIos.engine.options.device.name, 'agent-device-cloud');

  const cloudAndroid = cloudMobileTarget(fakeEngine, { platform: 'android' });
  assert.equal(cloudAndroid.name, 'android-cloud');
  assert.equal(cloudAndroid.app.bundleId, BUNDLES.androidBrownfield);
});

test('agentDeviceCloud: a hosted proxy session is usable only after commit and before its deadline', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'agent-device-hosted-'));
  try {
    const dir = join(stateDir, 'cloud-connections', 'phone');
    mkdirSync(dir, { recursive: true });
    const record = {
      session: 'galaxy',
      hostedLeaseId: 'lease-1',
      phase: 'committed',
      deadlineAt: new Date(Date.now() + 60000).toISOString(),
    };
    const save = (fields) => writeFileSync(join(dir, 'record.json'), JSON.stringify({ ...record, ...fields }));
    writeFileSync(
      join(dir, 'attachment.json'),
      JSON.stringify({ kind: 'agent-device-daemon', leasing: 'proxy-front' }),
    );
    save({ phase: 'pending' });
    assert.equal(findAgentDeviceCloudSession('galaxy', stateDir), null);
    save({ deadlineAt: new Date(0).toISOString() });
    assert.equal(findAgentDeviceCloudSession('galaxy', stateDir), null);
    save({});
    assert.equal(findAgentDeviceCloudSession('galaxy', stateDir)?.lease.leaseId, 'lease-1');
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('localCaptureDevice: each leased Android session captures its own emulator on the named adb server', () => {
  const record = (serial: string) => ({ deviceKey: 'android:mobile:' + serial });
  const adb = { E2E_ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5038' };
  assert.equal(localCaptureDevice('android', 'a', record('emulator-5586'), adb), 'emulator-5586');
  assert.equal(localCaptureDevice('android', 'b', record('emulator-5588'), adb), 'emulator-5588');
  // No adb server named, no record, or another platform's device: through agent-device.
  assert.equal(localCaptureDevice('android', 'a', record('emulator-5586'), {}), undefined);
  assert.equal(localCaptureDevice('android', 'a', null, adb), undefined);
  assert.equal(localCaptureDevice('android', 'a', { deviceKey: 'ios:mobile:sim-a' }, adb), undefined);
  // A serial that is not the session's is still refused.
  assert.throws(
    () => localCaptureDevice('android', 'a', record('emulator-5586'), { ...adb, E2E_ANDROID_SERIAL: 'emulator-5588' }),
    /does not match the capture device/,
  );
});

test('agentDeviceCloud refuses to capture a different device from the attached session', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'agent-device-local-'));
  try {
    const dir = join(stateDir, 'remote-connections');
    mkdirSync(dir);
    for (const platform of ['ios', 'android'] as const) {
      const record = {
        session: 'phone',
        leaseId: 'lease-1',
        tenant: 'home',
        runId: 'run-1',
        leaseBackend: platform + '-instance',
        deviceKey: platform + ':mobile:other',
      };
      writeFileSync(join(dir, 'phone.json'), JSON.stringify(record));
      const provider = agentDeviceCloud({ sessions: ['phone'], stateDir });
      const env = {
        E2E_IOS_DEVICE: 'sim-1',
        E2E_IOS_DEVICE_SET: '/simulators',
        E2E_ANDROID_SERIAL: 'emulator-5610',
        E2E_ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5038',
      };
      await assert.rejects(async () => {
        const lease = await provider.acquire({
          platform,
          targetName: platform + '-cloud',
          slot: 0,
          slots: 1,
          runId: 'run-1',
          env,
          signal: new AbortController().signal,
          log: () => {},
        });
        await provider.release(lease, { env, log: () => {} });
      }, /does not match the capture device/);
    }
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('localCaptureDevice: each leased iOS session captures its own simulator when the local device set holds it', () => {
  const set = '/simulators';
  const env = { E2E_IOS_DEVICE_SET: set };
  const here = new Set([join(set, 'sim-a', 'device.plist'), join(set, 'sim-b', 'device.plist')]);
  const exists = (path: string) => here.has(path);
  const record = (udid: string) => ({ deviceKey: 'ios:mobile:' + udid });
  assert.equal(localCaptureDevice('ios', 'a', record('sim-a'), env, exists), 'sim-a');
  assert.equal(localCaptureDevice('ios', 'b', record('sim-b'), env, exists), 'sim-b');
  // A simulator of another machine, no device set, or no record: through agent-device.
  assert.equal(localCaptureDevice('ios', 'c', record('sim-c'), env, exists), undefined);
  assert.equal(localCaptureDevice('ios', 'a', record('sim-a'), {}, exists), undefined);
  assert.equal(localCaptureDevice('ios', 'a', null, env, exists), undefined);
  // Android needs its serial and adb server named.
  assert.equal(
    localCaptureDevice('android', 'p', { deviceKey: 'android:mobile:emulator-5554' }, env, exists),
    undefined,
  );
  assert.equal(
    localCaptureDevice(
      'android',
      'p',
      { deviceKey: 'android:mobile:emulator-5554' },
      {
        E2E_ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5037',
        E2E_ANDROID_SERIAL: 'emulator-5554',
      },
    ),
    'emulator-5554',
  );
  // A named simulator is the session's or an error.
  assert.equal(localCaptureDevice('ios', 'a', record('sim-a'), { ...env, E2E_IOS_DEVICE: 'sim-a' }, exists), 'sim-a');
  assert.throws(
    () => localCaptureDevice('ios', 'a', record('sim-a'), { ...env, E2E_IOS_DEVICE: 'sim-b' }, exists),
    /does not match the capture device sim-b/,
  );
});

test('agentDeviceCloud: locates active sessions, rejects expired ones, and bridges HTTP RPC', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'agent-device-cloud-test-'));
  try {
    const remoteDir = join(stateDir, 'remote-connections');
    mkdirSync(remoteDir, { recursive: true });
    const future = new Date(Date.now() + 600_000).toISOString();
    const past = new Date(Date.now() - 60_000).toISOString();
    writeFileSync(
      join(remoteDir, 'demo.json'),
      JSON.stringify({
        session: 'demo',
        tenant: 'cloud',
        runId: 'cloud-run-1',
        leaseId: 'lease-1',
        leaseBackend: 'ios-instance',
        leaseProvider: 'limrun',
        cloudSession: { deadlineAt: future },
      }),
    );
    writeFileSync(
      join(remoteDir, 'expired.json'),
      JSON.stringify({
        session: 'expired',
        tenant: 'cloud',
        runId: 'cloud-run-2',
        leaseId: 'lease-2',
        leaseBackend: 'ios-instance',
        cloudSession: { deadlineAt: past },
      }),
    );

    const active = findAgentDeviceCloudSession('demo', stateDir);
    assert.equal(active?.lease.leaseId, 'lease-1');
    assert.equal(active?.lease.leaseProvider, 'limrun');
    assert.equal(findAgentDeviceCloudSession('expired', stateDir), null);
    assert.equal(findAgentDeviceCloudSession('missing', stateDir), null);

    // A fake CLI records each call, so acquire's device setup is checked without a device. It is
    // laid out as npm installs agent-device (a `.cmd` shim beside node_modules/agent-device/bin),
    // so cloudCommand runs its JS entry through Node on every OS, Windows included.
    const calls = join(stateDir, 'calls.log');
    const bin = join(stateDir, 'bin');
    const entryDir = join(bin, 'node_modules', 'agent-device', 'bin');
    mkdirSync(entryDir, { recursive: true });
    writeFileSync(
      join(entryDir, 'agent-device.mjs'),
      `import { appendFileSync } from 'node:fs';\n` +
        `appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' ') + '\\n');\n`,
    );
    const cli = join(bin, 'agent-device.cmd');
    writeFileSync(cli, '@node "%~dp0\\node_modules\\agent-device\\bin\\agent-device.mjs" %*\r\n');
    const provider = agentDeviceCloud({ sessions: ['demo'], stateDir, binary: cli });
    await assert.rejects(
      provider.acquire({
        platform: 'ios',
        targetName: 'ios-cloud',
        slot: 1,
        slots: 2,
        runId: 'run-1',
        env: {},
        signal: new AbortController().signal,
        log: () => {},
      }),
      /only 1 cloud session/,
    );

    const logs: string[] = [];
    const lease = await provider.acquire({
      platform: 'ios',
      targetName: 'ios-cloud',
      slot: 0,
      slots: 1,
      runId: 'run-1',
      env: {},
      signal: new AbortController().signal,
      log: (line) => logs.push(line),
    });
    try {
      assert.equal(lease.id, 'attached:demo');
      assert.equal(readFileSync(calls, 'utf8'), 'settings locale en_US --session demo --json\n');
      const healthRes = await fetch(`${lease.daemon.baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody: any = await healthRes.json();
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.version, '0.22.8');
      assert.equal(healthBody.rpcProtocolVersion, 3);

      const unauth = await fetch(`${lease.daemon.baseUrl}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'agent_device.command', params: { command: 'boot' } }),
      });
      assert.equal(unauth.status, 401);

      const bootRes = await fetch(`${lease.daemon.baseUrl}/rpc/checked`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${lease.daemon.authToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'agent_device.command', params: { command: 'boot' } }),
      });
      assert.equal(bootRes.status, 200);
      const bootBody: any = await bootRes.json();
      assert.equal(bootBody.result?.ok, true);
      assert.equal(bootBody.result?.data?.booted, true);
    } finally {
      await provider.release(lease, { env: {}, log: (line) => logs.push(line) });
    }
    assert.ok(logs.some((l) => l.includes('kept pre-existing session "demo"')));
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('cloud commands launch npm and pnpm Windows shims through Node without shell parsing', () => {
  const args = ['type', 'a b & c', '--session', 'board'];
  for (const bin of ['tools', join('node_modules', '.bin')]) {
    const shim = join(bin, 'agent-device.cmd');
    const base = bin === 'tools' ? join(bin, 'node_modules') : 'node_modules';
    const entry = join(base, 'agent-device', 'bin', 'agent-device.mjs');
    assert.deepEqual(
      cloudCommand(shim, args, (path) => path === entry),
      {
        file: process.execPath,
        args: [entry, ...args],
      },
    );
  }
  assert.deepEqual(cloudCommand('agent-device', args), { file: 'agent-device', args });
});

test('bridgeCliArgs gives the CLI the points of a structured swipe', () => {
  // agent-device 0.22.4's client sends a swipe's points as input, the CLI takes them positionally.
  const swipe = {
    command: 'swipe',
    positionals: [],
    input: { from: { x: 201, y: 338.5 }, to: { x: 201, y: 289.5 }, count: 1, pauseMs: 0 },
    flags: { count: 1, pauseMs: 0 },
  };
  assert.deepEqual(bridgeCliArgs(swipe, 'ios-1'), [
    'swipe',
    '201',
    '338.5',
    '201',
    '289.5',
    '--count',
    '1',
    '--pause-ms',
    '0',
    '--session',
    'ios-1',
    '--json',
  ]);
  // A swipe given positionally, and the structured gestures, keep their translation.
  assert.deepEqual(bridgeCliArgs({ command: 'swipe', positionals: [1, 2, 3, 4] }, 'ios-1'), [
    'swipe',
    '1',
    '2',
    '3',
    '4',
    '--session',
    'ios-1',
    '--json',
  ]);
  assert.deepEqual(bridgeCliArgs({ command: 'gesture', input: { kind: 'swipe', preset: 'back' } }, 'ios-1'), [
    'gesture',
    'swipe',
    'back',
    '--session',
    'ios-1',
    '--json',
  ]);
  assert.deepEqual(
    bridgeCliArgs(
      { command: 'gesture', input: { kind: 'pan', origin: { x: 5, y: 6 }, delta: { x: 7, y: 8 }, durationMs: 300 } },
      'ios-1',
    ),
    ['gesture', 'pan', '5', '6', '7', '8', '300', '--session', 'ios-1', '--json'],
  );
});

test('sessionSetupCommands sets an iOS session to English and leaves other platforms alone', () => {
  assert.deepEqual(sessionSetupCommands('ios', 'ios-1'), [
    ['settings', 'locale', 'en_US', '--session', 'ios-1', '--json'],
  ]);
  assert.deepEqual(sessionSetupCommands('android', 'android-1'), []);
});

test('buildCliArgs passes longpress durationMs positionally without --duration-ms', () => {
  // SDK daemonWriter sends durationMs in both positionals and flags.
  assert.deepEqual(buildCliArgs('longpress', ['@e9', '1000'], { durationMs: 1000, settle: true }, 'ios-1'), [
    'longpress',
    '@e9',
    '1000',
    '--settle',
    '--session',
    'ios-1',
    '--json',
  ]);
  assert.deepEqual(buildCliArgs('longpress', ['120', '340', '800'], { durationMs: 800 }, 'ios-1'), [
    'longpress',
    '120',
    '340',
    '800',
    '--session',
    'ios-1',
    '--json',
  ]);
  // If positionals omitted durationMs, append it positionally before flags.
  assert.deepEqual(buildCliArgs('longpress', ['@e9'], { durationMs: 1000, settle: true }, 'ios-1'), [
    'longpress',
    '@e9',
    '1000',
    '--settle',
    '--session',
    'ios-1',
    '--json',
  ]);
  assert.deepEqual(buildCliArgs('longpress', ['120', '340'], { durationMs: 800 }, 'ios-1'), [
    'longpress',
    '120',
    '340',
    '800',
    '--session',
    'ios-1',
    '--json',
  ]);
  // Commands that accept --duration-ms keep the flag unchanged.
  assert.deepEqual(buildCliArgs('scroll', ['down'], { durationMs: 50 }, 'ios-1'), [
    'scroll',
    'down',
    '--duration-ms',
    '50',
    '--session',
    'ios-1',
    '--json',
  ]);
});
