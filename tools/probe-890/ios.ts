#!/usr/bin/env node
// The crashes of #890 on an iOS simulator, not for `main`:
//   node ios.ts --repo <checkout> --udid <simulator> --out <dir> [--tries 10] [--jobs 4] [--only testPress]
// Every try of native/uikit-tests/CloseCrashTests.swift gets a process of its own. Three builds:
//   debug  as `xcodebuild` makes it
//   opt    the same with Swift's -O, which lets go of references earlier
//   asan   debug with Address Sanitizer, in Swift and in native/jsi (C++). Hermes and the Rust core are not instrumented.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    repo: { type: 'string', default: '.' },
    udid: { type: 'string' },
    out: { type: 'string' },
    tries: { type: 'string', default: '10' },
    jobs: { type: 'string', default: '4' },
    only: { type: 'string', default: 'test' },
    builds: { type: 'string', default: 'debug,opt,asan' },
    'skip-build': { type: 'boolean', default: false },
  },
});
if (!o.udid || !o.out) throw new Error('--udid and --out are missing');
const repo = resolve(o.repo);
const out = resolve(o.out);
const udid = o.udid;
mkdirSync(join(out, 'logs'), { recursive: true });
const say = (text: string) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${text}`);
const run = (command: string, args: string[], env = {}, log?: string) => {
  try {
    const text = execFileSync(command, args, {
      cwd: repo,
      encoding: 'utf8',
      maxBuffer: 1 << 30,
      env: { ...process.env, ...env },
    });
    if (log) writeFileSync(log, text);
    return text;
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    if (log) writeFileSync(log, `${stdout ?? ''}\n${stderr ?? ''}`);
    console.error(
      `${stdout ?? ''}\n${stderr ?? ''}`
        .split('\n')
        .filter((l) => /error:|FAILED/.test(l))
        .slice(0, 20)
        .join('\n'),
    );
    throw new Error(`${command} ${args.slice(0, 4).join(' ')} failed`);
  }
};
const product = (build: string) => join(out, `dd-${build}/Build/Products/Debug-iphonesimulator`);

/** `xcrun` that compiles C++ with Address Sanitizer: the build script of bake-jsi takes no flags. */
function sanitizingPath(): string {
  const dir = join(out, 'bin');
  mkdirSync(dir, { recursive: true });
  const shim = `#!/bin/sh\ncase " $* " in *" clang++ -c "*) exec /usr/bin/xcrun "$@" -fsanitize=address -fno-omit-frame-pointer -g;; esac\nexec /usr/bin/xcrun "$@"\n`;
  writeFileSync(join(dir, 'xcrun'), shim, { mode: 0o755 });
  return `${dir}${delimiter}${process.env.PATH}`;
}

let rust = '';
function make(build: string) {
  if (!existsSync(join(repo, 'native/hermes/artifacts')))
    throw new Error('native/hermes/artifacts is missing: pnpm hermes');
  const want = build === 'asan' ? 'asan' : 'plain';
  if (rust !== want) {
    say(`Rust core and native/jsi, ${want}`);
    const now = new Date();
    utimesSync(join(repo, 'native/jsi/bake_jsi_c.cpp'), now, now);
    const env: Record<string, string> = { BAKE_RUST_SLICES: 'ios-sim', CARGO_TARGET_DIR: join(out, 'cargo') };
    Object.assign(env, { CARGO_PROFILE_RELEASE_LTO: 'off', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16' });
    if (want === 'asan') env['PATH'] = sanitizingPath();
    run('sh', ['tools/build-rust-apple.sh'], env, join(out, `logs/rust-${want}.log`));
    const lib = join(out, 'cargo/aarch64-apple-ios-sim/release/libbake_abi.a');
    const hits = run('sh', ['-c', `nm -u "${lib}" 2>/dev/null | grep -c ___asan_report_load || true`]).trim();
    say(`${hits} objects of the library call Address Sanitizer`);
    if ((want === 'asan') !== Number(hits) > 0) throw new Error('native/jsi has the wrong instrumentation');
    rust = want;
  }
  say(`xcodebuild build-for-testing, ${build}`);
  const extra = { debug: [], opt: ['SWIFT_OPTIMIZATION_LEVEL=-O'], asan: ['-enableAddressSanitizer', 'YES'] }[build]!;
  const args = [
    'build-for-testing',
    '-scheme',
    'BakeNativeKitTests',
    '-destination',
    `platform=iOS Simulator,id=${udid}`,
  ];
  run(
    'xcodebuild',
    [...args, '-derivedDataPath', join(out, `dd-${build}`), ...extra],
    {},
    join(out, `logs/xcode-${build}.log`),
  );
}

const platform = join(run('xcode-select', ['-p']).trim(), 'Platforms/iPhoneSimulator.platform/Developer');
const agent = join(platform, 'Library/Xcode/Agents/xctest');
const clang = run('xcrun', ['clang', '-print-resource-dir']).trim();

type Result = { kind: 'fine' | 'crashed' | 'sanitizer' | 'failed' | 'hung'; detail: string; note: string };

function one(build: string, test: string, number: number): Promise<Result> {
  const dir = product(build);
  const env: Record<string, string> = {
    SIMCTL_CHILD_DYLD_FRAMEWORK_PATH: `${dir}:${dir}/PackageFrameworks:${platform}/Library/Frameworks`,
    SIMCTL_CHILD_DYLD_LIBRARY_PATH: `${dir}:${platform}/usr/lib`,
  };
  // Freed memory is overwritten, so that a read of it does not pass unnoticed.
  env['SIMCTL_CHILD_MallocScribble'] = '1';
  if (build === 'asan') {
    env['SIMCTL_CHILD_DYLD_INSERT_LIBRARIES'] = `${clang}/lib/darwin/libclang_rt.asan_iossim_dynamic.dylib`;
    env['SIMCTL_CHILD_PROBE_ASAN'] = '1';
    env['SIMCTL_CHILD_ASAN_OPTIONS'] = 'abort_on_error=0:exitcode=99:handle_segv=1:handle_abort=1:handle_sigtrap=1';
  }
  const args = ['simctl', 'spawn', udid, agent, '-XCTest', `BakeNativeKitTests.CloseCrashTests/${test}`];
  const child = spawn('xcrun', [...args, join(dir, 'BakeNativeKitTests.xctest')], { env: { ...process.env, ...env } });
  let text = '';
  child.stdout.on('data', (d: Buffer) => (text += d));
  child.stderr.on('data', (d: Buffer) => (text += d));
  return new Promise((done) => {
    let hung = false;
    const timer = setTimeout(() => ((hung = true), child.kill('SIGKILL')), 60_000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      writeFileSync(join(out, 'logs', `${build}-${test}-${number}.log`), `${text}\nexit ${code} ${signal ?? ''}\n`);
      const note = /CLOSE (.*)/.exec(text)?.[1] ?? '';
      const report = /ERROR: AddressSanitizer: (.*)/.exec(text)?.[1];
      const passed = /Executed 1 test, with 0 failures/.test(text);
      const failed = /Executed 1 test, with [1-9]/.test(text);
      if (hung) done({ kind: 'hung', detail: '60 s', note });
      else if (report) done({ kind: 'sanitizer', detail: report, note });
      else if (passed && code === 0) done({ kind: 'fine', detail: '', note });
      else if (failed) done({ kind: 'failed', detail: /error: .*/.exec(text)?.[0] ?? '', note });
      else done({ kind: 'crashed', detail: `exit ${code}${signal ? ` ${signal}` : ''}`, note });
    });
  });
}

const builds = o.builds.split(',');
say(
  `source ${process.env['SOURCE'] ?? run('git', ['rev-parse', 'HEAD']).trim()}`,
);
run('xcrun', ['simctl', 'bootstatus', udid, '-b']);
say(`iOS ${run('xcrun', ['simctl', 'getenv', udid, 'SIMULATOR_RUNTIME_VERSION']).trim()}`);
const source = readFileSync(join(repo, 'native/uikit-tests/CloseCrashTests.swift'), 'utf8');
const tests = [...source.matchAll(/func (test\w+)\(\)/g)].map((m) => m[1]!).filter((t) => t.startsWith(o.only));
const table: Record<string, Record<string, Result[]>> = {};
for (const build of builds) {
  if (!o['skip-build']) make(build);
  const results: Record<string, Result[]> = (table[build] = Object.fromEntries(tests.map((t) => [t, []])));
  const queue = tests.flatMap((test) => Array.from({ length: Number(o.tries) }, (_, n) => ({ test, n })));
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift())
      results[next.test]![next.n] = await one(build, next.test, next.n);
  };
  await Promise.all(Array.from({ length: Number(o.jobs) }, worker));
  for (const test of tests) {
    const count: Record<string, number> = {};
    for (const r of results[test]!) count[r.kind] = (count[r.kind] ?? 0) + 1;
    const details = [...new Set(results[test]!.map((r) => r.detail.replace(/0x[0-9a-f]+/g, '0x…')).filter(Boolean))];
    const notes = [...new Set(results[test]!.map((r) => r.note).filter(Boolean))];
    say(
      `${build} ${test}: ${Object.entries(count)
        .map(([k, v]) => `${v} ${k}`)
        .join(', ')} ${details.slice(0, 2).join(' | ')} ${notes.slice(0, 2).join(' | ')}`,
    );
  }
  say(`${build} is through`);
}
say('all builds are through');
writeFileSync(join(out, 'results.json'), JSON.stringify(table, null, 2));
