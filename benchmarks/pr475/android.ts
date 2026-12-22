// Run on the lease host, with its adb server and the serial returned for this session.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { env, exec, run, sha, sleep } from './run.ts';

const serial = env('E2E_ANDROID_SERIAL');
const adb = (...args: string[]) => exec('adb', '-s', serial, ...args);
const pkg = 'com.bakenative.demo';
const abi = adb('shell', 'getprop', 'ro.product.cpu.abi');
const apkHashes = new Map<string, string>();
await run({
  extension: 'apk',
  hashes(apk, subset) {
    const hashes: Record<string, string> = { apk: sha(readFileSync(apk)) };
    apkHashes.set(apk, hashes.apk);
    const files = exec('unzip', '-Z1', apk).split('\n');
    const libs = files.filter((x) => x.startsWith('lib/' + abi + '/') && x.endsWith('.so'));
    const bytecode = files.filter((x) => x.startsWith('assets/bundles/') && x.endsWith('.hbc'));
    if (!libs.includes('lib/' + abi + '/libbakenative.so')) throw Error('missing JNI library for ' + abi);
    for (const w of subset) {
      if (!bytecode.includes('assets/bundles/' + w + '/app.hbc')) throw Error('missing HBC for ' + w);
    }
    for (const file of [...libs, ...bytecode]) {
      hashes[file] = sha(execFileSync('unzip', ['-p', apk, file], { maxBuffer: 256 << 20 }));
    }
    return hashes;
  },
  async launch(apk, work, log) {
    if (!adb('install', '-r', apk).includes('Success')) throw Error('install failed');
    const path = adb('shell', 'pm', 'path', pkg).replace(/^package:/, '');
    if (adb('shell', 'sha256sum', path).split(/\s/)[0] !== apkHashes.get(apk)) throw Error('APK mismatch');
    adb('shell', 'am', 'force-stop', pkg);
    // Do not clear another session's log. Filter by both new PID and launch time.
    const after = adb('shell', 'date', '+%s.%N');
    try {
      const start = adb(
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        pkg + '/.BenchActivity',
        '--es',
        'trial',
        work,
        '--ez',
        'pss',
        'false',
      );
      writeFileSync(log + '.am', start);
      if (!start.includes('Status: ok')) throw Error('Activity did not start');
      const pid = adb('shell', 'pidof', pkg);
      if (!/^\d+$/.test(pid)) throw Error('missing or ambiguous pid');
      for (let i = 0; i < 30; i++) {
        await sleep(500);
        const raw = adb('logcat', '-d', '-T', after, '-v', 'raw', '--pid=' + pid, '-s', 'bn:I');
        writeFileSync(log, raw);
        if (raw.includes('PR475 ') || raw.includes('PR475_START ')) return raw;
      }
      throw Error('missing result after 15s');
    } finally {
      adb('shell', 'am', 'force-stop', pkg);
    }
  },
});
