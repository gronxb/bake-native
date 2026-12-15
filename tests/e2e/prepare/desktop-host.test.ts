import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type DesktopHostPlan,
  type HostContext,
  type HostDeps,
  buildDesktopHost,
  cargoBuild,
  cargoTargetDir,
  desktopHostPlan,
  hasRpath,
  hermesArtifacts,
  infoPlist,
  linksHermesFramework,
  macAppLayout,
  plist,
  failed,
} from './desktop-host.ts';
import type { Job } from './run.ts';

const windows: HostContext = { repo: 'C:\\src\\bake', path: win32, env: {} };
const mac: HostContext = { repo: '/Users/dev/bake', path: posix, env: {} };

describe('Info.plist', () => {
  it('is the host app of the macos target, exactly', () => {
    expect(infoPlist()).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.bakenative.e2e.desktop</string>
  <key>CFBundleName</key>
  <string>BakeNative E2E</string>
  <key>CFBundleDisplayName</key>
  <string>BakeNative E2E</string>
  <key>CFBundleExecutable</key>
  <string>bakenative-app</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`);
  });

  it('escapes text and writes booleans as elements', () => {
    expect(plist({ 'A&B': 'x < y > z & w', Off: false })).toContain(
      '  <key>A&amp;B</key>\n  <string>x &lt; y &gt; z &amp; w</string>\n  <key>Off</key>\n  <false/>',
    );
  });
});

describe('the macOS app layout', () => {
  it('is a bundle named after the app, with its executable under Contents/MacOS', () => {
    expect(macAppLayout('/out/desktop/mac', posix)).toEqual({
      app: '/out/desktop/mac/BakeNative E2E.app',
      contents: '/out/desktop/mac/BakeNative E2E.app/Contents',
      macos: '/out/desktop/mac/BakeNative E2E.app/Contents/MacOS',
      executable: '/out/desktop/mac/BakeNative E2E.app/Contents/MacOS/bakenative-app',
      infoPlist: '/out/desktop/mac/BakeNative E2E.app/Contents/Info.plist',
      frameworks: '/out/desktop/mac/BakeNative E2E.app/Contents/Frameworks',
    });
  });
});

describe('cargo', () => {
  it('writes to native/rust/target unless CARGO_TARGET_DIR names another directory', () => {
    expect(cargoTargetDir(windows)).toBe('C:\\src\\bake\\native\\rust\\target');
    expect(cargoTargetDir({ ...windows, env: { CARGO_TARGET_DIR: 'C:\\scratch\\cargo-target' } })).toBe(
      'C:\\scratch\\cargo-target',
    );
    expect(cargoTargetDir({ ...mac, env: { CARGO_TARGET_DIR: '/tmp/target' } })).toBe('/tmp/target');
    // cargo runs in the repository, so that is what a relative value is relative to.
    expect(cargoTargetDir({ ...mac, env: { CARGO_TARGET_DIR: 'out/target' } })).toBe('/Users/dev/bake/out/target');
  });

  it('builds one release binary of the workspace, from the repository', () => {
    const ctx = { ...windows, env: { CARGO_TARGET_DIR: 'C:\\scratch\\cargo-target' } };
    expect(cargoBuild(ctx, 'bake-host-gpui', 'bakenative-app')).toEqual({
      id: 'cargo build -p bake-host-gpui',
      command: 'cargo',
      args: [
        'build',
        '--locked',
        '--release',
        '--manifest-path',
        'C:\\src\\bake\\native\\rust\\Cargo.toml',
        '--target-dir',
        'C:\\scratch\\cargo-target',
        '-p',
        'bake-host-gpui',
        '--bin',
        'bakenative-app',
      ],
      cwd: 'C:\\src\\bake',
    });
    expect(cargoBuild(ctx, 'bake-win-probe').args.slice(-2)).toEqual(['-p', 'bake-win-probe']);
  });

  it('finds Hermes in BAKE_HERMES_ARTIFACTS, else in the checkout', () => {
    expect(hermesArtifacts(windows)).toBe('C:\\src\\bake\\native\\hermes\\artifacts');
    expect(hermesArtifacts({ ...windows, env: { BAKE_HERMES_ARTIFACTS: 'C:\\src\\hermes' } })).toBe('C:\\src\\hermes');
  });
});

describe('the windows host plan', () => {
  const ctx = {
    ...windows,
    env: { CARGO_TARGET_DIR: 'C:\\scratch\\cargo-target', BAKE_HERMES_ARTIFACTS: 'C:\\src\\hermes' },
  };
  const plan = desktopHostPlan('windows', ctx);
  const stage = 'C:\\src\\bake\\tests\\e2e\\.out\\desktop\\windows';

  it('stages the host, the probe and the Hermes DLLs next to each other', () => {
    expect(plan.stageDir).toBe(stage);
    expect(plan.app).toBeUndefined();
    expect(plan.items.map((item) => [item.name, item.copies])).toEqual([
      [
        'host',
        [{ from: 'C:\\scratch\\cargo-target\\release\\bakenative-app.exe', to: `${stage}\\bakenative-app.exe` }],
      ],
      [
        'probe',
        [
          {
            from: 'C:\\scratch\\cargo-target\\release\\bakenative-win-probe.exe',
            to: `${stage}\\bakenative-win-probe.exe`,
          },
        ],
      ],
      [
        'hermes',
        [
          { from: 'C:\\src\\hermes\\windows\\x64\\bakenative_hermes.dll', to: `${stage}\\bakenative_hermes.dll` },
          { from: 'C:\\src\\hermes\\windows\\x64\\hermesvm.dll', to: `${stage}\\hermesvm.dll` },
        ],
      ],
    ]);
  });

  it('builds the host binary and the probe crate, each with its own cargo run', () => {
    expect(plan.items[0].build?.args.slice(-4)).toEqual(['-p', 'bake-host-gpui', '--bin', 'bakenative-app']);
    expect(plan.items[1].build?.args.slice(-2)).toEqual(['-p', 'bake-win-probe']);
    expect(plan.items[2].build).toBeUndefined();
  });

  it('needs the probe crate in the checkout, and says so by path', () => {
    expect(plan.items[1].requires).toEqual({
      path: 'C:\\src\\bake\\native\\rust\\crates\\bake-win-probe\\Cargo.toml',
      message:
        "C:\\src\\bake\\native\\rust\\crates\\bake-win-probe is not in this checkout: bakenative-win-probe.exe (the Windows engine's native half) cannot be built or staged",
    });
  });
});

describe('the macos host plan', () => {
  const plan = desktopHostPlan('macos', mac);
  const app = '/Users/dev/bake/tests/e2e/.out/desktop/mac/BakeNative E2E.app';

  it('builds the host and assembles the app around it', () => {
    expect(plan.stageDir).toBe('/Users/dev/bake/tests/e2e/.out/desktop/mac');
    expect(plan.items.map((item) => [item.name, item.build?.command, item.copies])).toEqual([['host', 'cargo', []]]);
    expect(plan.app).toMatchObject({
      layout: macAppLayout(plan.stageDir, posix),
      infoPlist: infoPlist(),
      executable: '/Users/dev/bake/native/rust/target/release/bakenative-app',
      hermesFramework: '/Users/dev/bake/native/hermes/artifacts/hermesvm.xcframework/macos-arm64/hermesvm.framework',
      rpath: '@executable_path/../Frameworks',
    });
  });

  it('embeds Hermes, adds its rpath and signs ad hoc with the commands bake package desktop uses', () => {
    expect(plan.app?.embedHermes).toMatchObject({
      command: 'ditto',
      args: [plan.app?.hermesFramework, `${app}/Contents/Frameworks/hermesvm.framework`],
    });
    expect(plan.app?.addRpath).toMatchObject({
      command: 'install_name_tool',
      args: ['-add_rpath', '@executable_path/../Frameworks', `${app}/Contents/MacOS/bakenative-app`],
    });
    expect(plan.app?.codesign).toMatchObject({ command: 'codesign', args: ['--force', '--deep', '--sign', '-', app] });
  });
});

describe('a failed command', () => {
  const cargo: Job = { id: 'cargo build -p bake-host-gpui', command: 'cargo', args: ['build', '-p', 'bake-host-gpui'] };

  it('names the command and how it ended', () => {
    expect(failed(cargo, { code: 101, output: '' })).toBe('cargo build -p bake-host-gpui failed (exit 101)');
    expect(failed(cargo, { code: null, output: '', error: 'stopped by SIGTERM' })).toBe(
      'cargo build -p bake-host-gpui failed (stopped by SIGTERM)',
    );
  });

  it('says a command that is not installed is not on PATH', () => {
    expect(failed(cargo, { code: null, output: '', error: 'spawn cargo ENOENT' })).toBe(
      'cargo is not on PATH, so cargo build -p bake-host-gpui did not start (install Rust with rustup, or add ~/.cargo/bin to PATH)',
    );
    const sign: Job = { id: 'codesign', command: 'codesign', args: ['--sign', '-', 'A.app'] };
    expect(failed(sign, { code: null, output: '', error: 'spawn codesign ENOENT' })).toBe(
      'codesign is not on PATH, so codesign did not start',
    );
    // A command that ran and printed the word is a failure of its own.
    expect(failed(sign, { code: 1, output: '', error: 'ENOENT in a log line' })).toBe(
      'codesign --sign - A.app failed (ENOENT in a log line)',
    );
  });
});

describe('otool output', () => {
  it('tells a host that loads Hermes as a framework from one that links it statically', () => {
    expect(
      linksHermesFramework(
        'bakenative-app:\n\t@rpath/hermesvm.framework/Versions/1/hermesvm (compatibility version 1.0.0)\n\t/usr/lib/libc++.1.dylib',
      ),
    ).toBe(true);
    expect(linksHermesFramework('bakenative-app:\n\t/usr/lib/libc++.1.dylib (compatibility version 1.0.0)')).toBe(
      false,
    );
  });

  it('finds an rpath among the load commands', () => {
    const commands =
      '          cmd LC_RPATH\n      cmdsize 48\n         path @executable_path/../Frameworks (offset 12)';
    expect(hasRpath(commands, '@executable_path/../Frameworks')).toBe(true);
    expect(hasRpath(commands, '@loader_path/../Frameworks')).toBe(false);
  });
});

/** A disk and a process table in memory: `files` exist, cargo "writes" what `built` names. */
function machine(files: string[], options: { fail?: (job: Job) => boolean; otool?: string; path?: typeof posix } = {}) {
  const disk = new Set(files);
  const log: string[] = [];
  const path = options.path ?? win32;
  const deps: HostDeps = {
    run: async (job) => {
      log.push(`run ${job.command} ${job.args.at(-1)}`);
      return options.fail?.(job) ? { code: 101, output: '' } : { code: 0, output: '' };
    },
    capture: (command, args) => {
      log.push(`capture ${command} ${args[0]}`);
      return options.otool ?? '';
    },
    exists: (file) => disk.has(file),
    mkdir: (dir) => void log.push(`mkdir ${dir}`),
    remove: (file) => void log.push(`remove ${file}`),
    copy: (from, to) => {
      log.push(`copy ${from}`);
      disk.add(to);
    },
    write: (file) => void log.push(`write ${file}`),
    makeExecutable: (file) => void log.push(`chmod ${file}`),
    dirname: path.dirname,
  };
  return { deps, log, disk };
}

describe('buildDesktopHost on Windows', () => {
  const ctx = { ...windows, env: { CARGO_TARGET_DIR: 'C:\\t', BAKE_HERMES_ARTIFACTS: 'C:\\h' } };
  const plan = desktopHostPlan('windows', ctx);
  const everything = [
    'C:\\src\\bake\\native\\rust\\crates\\bake-win-probe\\Cargo.toml',
    'C:\\t\\release\\bakenative-app.exe',
    'C:\\t\\release\\bakenative-win-probe.exe',
    'C:\\h\\windows\\x64\\bakenative_hermes.dll',
    'C:\\h\\windows\\x64\\hermesvm.dll',
  ];
  const stage = plan.stageDir;

  it('builds, then copies, each item in turn', async () => {
    const { deps, log } = machine(everything);
    const results = await buildDesktopHost(plan, deps);
    expect(results).toEqual([
      { name: 'host', ok: true, staged: [`${stage}\\bakenative-app.exe`] },
      { name: 'probe', ok: true, staged: [`${stage}\\bakenative-win-probe.exe`] },
      { name: 'hermes', ok: true, staged: [`${stage}\\bakenative_hermes.dll`, `${stage}\\hermesvm.dll`] },
    ]);
    expect(log.filter((line) => !line.startsWith('mkdir'))).toEqual([
      'run cargo bakenative-app',
      'copy C:\\t\\release\\bakenative-app.exe',
      'run cargo bake-win-probe',
      'copy C:\\t\\release\\bakenative-win-probe.exe',
      'copy C:\\h\\windows\\x64\\bakenative_hermes.dll',
      'copy C:\\h\\windows\\x64\\hermesvm.dll',
    ]);
  });

  it('without the probe crate: no cargo run for it, a clear error, and the host and DLLs still staged', async () => {
    const { deps, log } = machine(everything.slice(1));
    const results = await buildDesktopHost(plan, deps);
    expect(results.map((r) => [r.name, r.ok])).toEqual([
      ['host', true],
      ['probe', false],
      ['hermes', true],
    ]);
    expect(results[1]).toEqual({ name: 'probe', ok: false, staged: [], error: plan.items[1].requires?.message });
    expect(log).not.toContain('run cargo bake-win-probe');
  });

  it('a failed cargo build stages nothing of that item, and the others go on', async () => {
    const { deps, log } = machine(everything, { fail: (job) => job.args.includes('bake-host-gpui') });
    const results = await buildDesktopHost(plan, deps);
    expect(results[0].ok).toBe(false);
    expect(results[0].staged).toEqual([]);
    expect(results[0].error).toMatch(
      /^cargo build --locked --release .* -p bake-host-gpui --bin bakenative-app failed \(exit 101\)$/,
    );
    expect(log).not.toContain('copy C:\\t\\release\\bakenative-app.exe');
    expect(results.slice(1).every((r) => r.ok)).toBe(true);
  });

  it('missing Hermes DLLs: what to set', async () => {
    const { deps } = machine(everything.slice(0, 3));
    const hermes = (await buildDesktopHost(plan, deps))[2];
    expect(hermes).toMatchObject({ ok: false, staged: [] });
    expect(hermes.error).toBe(
      'the Hermes DLLs are not in C:\\h\\windows\\x64: set BAKE_HERMES_ARTIFACTS to a Hermes build (or run pnpm hermes)',
    );
  });

  it('a file that cannot be written (the app is running) fails that item with the reason', async () => {
    const { deps } = machine(everything);
    deps.copy = (from) => {
      if (from.endsWith('bakenative-app.exe')) throw new Error('EBUSY: resource busy or locked');
    };
    const [host] = await buildDesktopHost(plan, deps);
    expect(host.ok).toBe(false);
    expect(host.error).toBe(
      `could not write ${stage}\\bakenative-app.exe (is the app still running?): EBUSY: resource busy or locked`,
    );
  });
});

describe('buildDesktopHost on macOS', () => {
  const plan = desktopHostPlan('macos', mac) as DesktopHostPlan & { app: NonNullable<DesktopHostPlan['app']> };
  const { layout } = plan.app;
  const built = [plan.app.executable];

  it('a statically linked host: a fresh app with the executable, the plist and a signature', async () => {
    const { deps, log } = machine(built, { path: posix, otool: 'bakenative-app:\n\t/usr/lib/libc++.1.dylib' });
    const results = await buildDesktopHost(plan, deps);
    expect(results).toEqual([
      { name: 'host', ok: true, staged: [] },
      { name: 'app', ok: true, staged: [layout.app] },
    ]);
    expect(log).toEqual([
      'run cargo bakenative-app',
      `remove ${layout.app}`,
      `mkdir ${layout.macos}`,
      `copy ${plan.app.executable}`,
      `chmod ${layout.executable}`,
      `write ${layout.infoPlist}`,
      'capture otool -L',
      `run codesign ${layout.app}`,
    ]);
  });

  it('a host that loads Hermes as a framework: the framework and its rpath, before the signature', async () => {
    const { deps, log } = machine([...built, plan.app.hermesFramework], {
      path: posix,
      otool: '\t@rpath/hermesvm.framework/Versions/1/hermesvm (compatibility version 1.0.0)',
    });
    expect((await buildDesktopHost(plan, deps)).every((r) => r.ok)).toBe(true);
    expect(log.slice(-6)).toEqual([
      'capture otool -L',
      `mkdir ${layout.frameworks}`,
      'capture otool -l',
      `run ditto ${layout.frameworks}/hermesvm.framework`,
      `run install_name_tool ${layout.executable}`,
      `run codesign ${layout.app}`,
    ]);
  });

  it('does not add an rpath the executable already has', async () => {
    const { deps, log } = machine([...built, plan.app.hermesFramework], {
      path: posix,
      otool: 'hermesvm.framework/Versions/1/hermesvm\n path @executable_path/../Frameworks (offset 12)',
    });
    await buildDesktopHost(plan, deps);
    expect(log.some((line) => line.startsWith('run install_name_tool'))).toBe(false);
    expect(log.at(-1)).toBe(`run codesign ${layout.app}`);
  });

  it('no app when the host did not build', async () => {
    const { deps } = machine(built, { path: posix, fail: (job) => job.command === 'cargo' });
    expect((await buildDesktopHost(plan, deps)).map((r) => [r.name, r.ok])).toEqual([['host', false]]);
  });

  it('a failed signature fails the app', async () => {
    const { deps } = machine(built, { path: posix, fail: (job) => job.command === 'codesign' });
    const app = (await buildDesktopHost(plan, deps))[1];
    expect(app).toMatchObject({ name: 'app', ok: false, staged: [] });
    expect(app.error).toBe(`codesign --force --deep --sign - ${layout.app} failed (exit 101)`);
  });
});
