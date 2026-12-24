#!/usr/bin/env node
// Probe for #715 on an Android device or emulator. No fix, not for `main`. Build once, for the ABI of the device:
//   BAKE_ANDROID_ABIS=<abi> BAKE_HERMES_ARTIFACTS="$PWD/native/hermes/artifacts" sh native/android/bakenative/build-rust.sh
//   sh native/android/gradlew --project-dir native/android -I "$PWD/tools/android-device-tests/min-sdk-28.init.gradle" \
//     :bakenative:assembleDebugAndroidTest
// Then:
//   node tools/probe-715/android.ts --serial <adb serial> --out <dir> [--tries 10] [--only press]
// Every try of CloseFromModuleTest.kt gets a process of its own. The stack of each crash is in <dir>.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const repo = resolve(import.meta.dirname, '../..');
const { values: o } = parseArgs({
  options: {
    serial: { type: 'string' },
    out: { type: 'string' },
    tries: { type: 'string', default: '10' },
    only: { type: 'string', default: '' },
  },
});
if (!o.serial || !o.out) throw new Error('--serial and --out are missing');
const { serial } = o;
const out = resolve(o.out);
mkdirSync(out, { recursive: true });
const adb = (...args: string[]): string =>
  execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120_000 }).replaceAll(
    '\r',
    '',
  );

const source = readFileSync(
  join(repo, 'native/android/bakenative/src/androidTest/kotlin/com/bakenative/CloseFromModuleTest.kt'),
  'utf8',
);
const tests = [...source.matchAll(/@Test fun (\w+)\(\)/g)].map((m) => m[1]!).filter((t) => t.startsWith(o.only));
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
console.log(`commit ${git('rev-parse', 'HEAD')}${git('status', '--porcelain', '-uno') ? ' with local changes' : ''}`);
const property = (name: string) => adb('shell', 'getprop', name).trim();
console.log(`API ${property('ro.build.version.sdk')}, ${property('ro.product.cpu.abilist')}`);

adb(
  'install',
  '-r',
  '-t',
  join(repo, 'native/android/bakenative/build/outputs/apk/androidTest/debug/bakenative-debug-androidTest.apk'),
);
try {
  for (const test of tests) {
    const count: Record<string, number> = {};
    const notes = new Set<string>();
    let stack = '';
    for (let n = 0; n < Number(o.tries); n++) {
      adb('logcat', '-b', 'all', '-c');
      const target = `com.bakenative.CloseFromModuleTest#${test}`;
      const runner = 'com.bakenative.test/androidx.test.runner.AndroidJUnitRunner';
      let text: string;
      try {
        text = adb('shell', 'am', 'instrument', '-w', '-r', '-e', 'class', target, runner);
      } catch (error) {
        text = `HUNG ${String(error)}`;
        adb('shell', 'am', 'force-stop', 'com.bakenative.test');
      }
      const crash = adb('logcat', '-b', 'crash', '-d');
      const log = adb('logcat', '-d');
      writeFileSync(join(out, `${test}-${n}.log`), `${text}\n=== crash\n${crash}\n=== log\n${log}`);
      let kind = 'crashed';
      if (text.startsWith('HUNG')) kind = 'hung';
      else if (/^OK \(1 test\)/m.test(text)) kind = 'fine';
      else if (/FAILURES!!!/.test(text)) kind = 'failed';
      count[kind] = (count[kind] ?? 0) + 1;
      const note =
        /PROBE (answersAfter.*)/.exec(log)?.[1] ??
        /INSTRUMENTATION_STATUS: stack=(.*)/.exec(text)?.[1] ??
        /signal \d+ .*|Abort message.*/.exec(crash)?.[0].replace(/0x[0-9a-f]+/g, '0x…');
      if (note) notes.add(note);
      if (kind === 'crashed' && !stack)
        stack = crash
          .split('\n')
          .filter((l) => /signal \d+|Abort message|#\d\d pc/.test(l))
          .slice(0, 16)
          .map((l) => `    ${l.replace(/^.*? F DEBUG\s*: /, '')}`)
          .join('\n');
    }
    const counts = Object.entries(count).map(([k, v]) => `${v} ${k}`);
    console.log(`${test}: ${counts.join(', ')} | ${[...notes].slice(0, 3).join(' | ')}${stack ? `\n${stack}` : ''}`);
  }
} finally {
  adb('uninstall', 'com.bakenative.test');
}
