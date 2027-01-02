// End-to-end desktop GPUI verification for issues #241 (native-dialogs), #242 (page-visibility),
// #235 (modal-dialog), and #234 (visual-viewport).
//
// 1. Builds all 4 fixtures for the current desktop target (`windows` on win32, `mac` on darwin)
//    with `--bake`.
// 2. Runs `bake_gpui_check` on every built bundle + `.baked` first frame and asserts `ok: true`,
//    `bakedLoaded: true`, and `viewsCreatedOnAdopt === 0`.
// 3. On Windows, launches the real `bake_desktop.exe` GUI window for all 4 fixtures — including
//    exercising real Win32 OS minimize (`SW_MINIMIZE`) and restore (`SW_RESTORE`) lifecycle
//    transitions on `page-visibility` — and verifies clean startup and shutdown without crashes.
// 4. On Windows, builds an app into an output folder written with a small drive letter. It is here because
//    this is the file that the Windows job of CI runs.
//
// Run:
//   pnpm exec vitest run tests/native-programs/desktop-issues.test.ts

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, onTestFinished, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const bakeCli = join(repo, 'packages/cli/dist/bake.js');

const desktopTarget = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : null;
const exeExt = process.platform === 'win32' ? '.exe' : '';

const FIXTURES = [
  { id: 'native-dialogs', root: 'tests/native-dialogs' },
  { id: 'page-visibility', root: 'tests/page-visibility' },
  { id: 'modal-dialog', root: 'tests/modal-dialog/react' },
  { id: 'visual-viewport', root: 'tests/visual-viewport/react' },
] as const;

type BuiltFixture = {
  id: string;
  bundlePath: string;
  bakedPath: string;
};

/** Environment with Hermes native DLLs on PATH so cargo-built GPUI binaries load `hermesvm.dll`. */
function gpuiProcessEnv(): NodeJS.ProcessEnv {
  if (process.platform !== 'win32') return process.env;
  const artifacts = process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
  const dllDir = join(artifacts, 'windows/x64');
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  return {
    ...process.env,
    [pathKey]: `${dllDir};${process.env[pathKey] ?? ''}`,
  };
}

function findOrBuildGpuiBin(binName: 'bake_gpui_check' | 'bake_desktop'): string {
  // The one that `pnpm check` has built.
  const given = binName === 'bake_gpui_check' && process.env.BAKE_GPUI_CHECK;
  if (given) return given;
  const candidates = [
    join(repo, 'native/rust/target/debug', `${binName}${exeExt}`),
    join(repo, 'native/rust/target/release', `${binName}${exeExt}`),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  const res = spawnSync('cargo', ['build', '-p', 'bake-host-gpui', '--bin', binName], {
    cwd: join(repo, 'native/rust'),
    encoding: 'utf8',
    timeout: 600_000,
  });
  assert.equal(res.status, 0, `cargo build -p bake-host-gpui --bin ${binName} failed:\n${res.stdout}\n${res.stderr}`);
  assert.ok(existsSync(candidates[0]), `expected built binary at ${candidates[0]}`);
  return candidates[0];
}

function driveWin32Window(
  desktopBin: string,
  info: BuiltFixture,
  title: string,
  { minimizeRestore }: { minimizeRestore: boolean },
) {
  const child = spawn(
    desktopBin,
    ['--bundle', info.bundlePath, '--baked', info.bakedPath, '--title', title, '--width', '480', '--height', '640'],
    { cwd: repo, env: gpuiProcessEnv(), stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });

  try {
    assert.ok(child.pid, 'bake_desktop.exe failed to spawn');
    const lifecycleSteps = minimizeRestore
      ? `
# Minimize (SW_MINIMIZE = 6) -> triggers hidden visibility state
[void][Win32Lifecycle]::ShowWindow($hwnd, 6)
Start-Sleep -Milliseconds 350
$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
if (-not $p) { throw "bake_desktop.exe crashed during SW_MINIMIZE" }

# Restore (SW_RESTORE = 9) -> triggers visible visibility state
[void][Win32Lifecycle]::ShowWindow($hwnd, 9)
Start-Sleep -Milliseconds 350
$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
if (-not $p) { throw "bake_desktop.exe crashed during SW_RESTORE" }
`
      : `
Start-Sleep -Milliseconds 250
$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
if (-not $p) { throw "bake_desktop.exe crashed shortly after launch" }
`;

    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win32Lifecycle {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$targetPid = ${child.pid}
$hwnd = [IntPtr]::Zero
$deadline = [DateTime]::UtcNow.AddSeconds(10)
while ([DateTime]::UtcNow -lt $deadline) {
  $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
  if (-not $p) { throw "bake_desktop.exe exited before creating a window" }
  $p.Refresh()
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
    $hwnd = $p.MainWindowHandle
    break
  }
  Start-Sleep -Milliseconds 100
}
if ($hwnd -eq [IntPtr]::Zero) { throw "Timed out waiting for bake_desktop.exe MainWindowHandle" }
${lifecycleSteps}
# Close cleanly (WM_CLOSE = 0x0010)
[void][Win32Lifecycle]::PostMessageW($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output "OK"
`;
    const drive = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(
      drive.status,
      0,
      `Win32 window check failed for ${info.id}:\nstdout: ${drive.stdout}\nstderr: ${drive.stderr}\ndesktop stderr: ${stderr}`,
    );
    assert.match(drive.stdout, /OK/);
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

describe.skipIf(!desktopTarget)('Desktop GPUI E2E (issues #241, #242, #235, #234)', () => {
  let workDir = '';
  let gpuiCheckBin = '';
  const built = new Map<string, BuiltFixture>();

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'bake-desktop-issues-'));
    gpuiCheckBin = findOrBuildGpuiBin('bake_gpui_check');

    const buildEnv = { ...process.env };
    delete buildEnv.NODE_ENV;
    delete buildEnv.VITEST;
    delete buildEnv.VITEST_WORKER_ID;

    for (const fixture of FIXTURES) {
      const outDir = join(workDir, fixture.id);
      const res = spawnSync(
        process.execPath,
        [bakeCli, 'build', '--root', join(repo, fixture.root), '--target', desktopTarget!, '--out', outDir],
        { cwd: repo, env: buildEnv, encoding: 'utf8', timeout: 180_000 },
      );
      assert.equal(
        res.status,
        0,
        `bake build --target ${desktopTarget} --bake failed for ${fixture.id}:\n${res.stdout}\n${res.stderr}`,
      );

      const targetOut = join(outDir, desktopTarget!);
      const hbc = join(targetOut, 'app.hbc');
      const js = join(targetOut, 'app.js');
      const bundlePath = existsSync(hbc) ? hbc : js;
      assert.ok(existsSync(bundlePath), `missing bundle app.hbc/app.js in ${targetOut}`);

      const bakedPath = join(targetOut, 'frame.baked');
      assert.ok(existsSync(bakedPath), `missing frame.baked in ${targetOut}`);

      built.set(fixture.id, { id: fixture.id, bundlePath, bakedPath });
    }
  }, 300_000);

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  for (const fixture of FIXTURES) {
    test(`bake_gpui_check adopts .baked with 0 new views for ${fixture.id}`, () => {
      const info = built.get(fixture.id);
      assert.ok(info, `fixture ${fixture.id} was not built`);
      const res = spawnSync(gpuiCheckBin, ['--bundle', info.bundlePath, '--baked', info.bakedPath], {
        cwd: repo,
        env: gpuiProcessEnv(),
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(
        res.status,
        0,
        `bake_gpui_check failed for ${fixture.id}:\nstdout: ${res.stdout}\nstderr: ${res.stderr}`,
      );
      const line = res.stdout
        .trim()
        .split(/\r?\n/)
        .findLast((l) => l.startsWith('{'));
      assert.ok(line, `expected JSON output from bake_gpui_check, got:\n${res.stdout}`);
      const report = JSON.parse(line);
      assert.equal(report.ok, true, `expected ok:true for ${fixture.id}: ${line}`);
      assert.equal(report.bakedLoaded, true, `expected bakedLoaded:true for ${fixture.id}: ${line}`);
      assert.equal(report.viewsCreatedOnAdopt, 0, `expected viewsCreatedOnAdopt===0 for ${fixture.id}: ${line}`);
      assert.ok(report.sceneRecords > 0, `expected sceneRecords > 0 for ${fixture.id}: ${line}`);
    }, 60_000);
  }

  test.skipIf(process.platform !== 'win32')(
    'real Windows bake_desktop.exe survives Win32 SW_MINIMIZE / SW_RESTORE on page-visibility',
    () => {
      const desktopBin = findOrBuildGpuiBin('bake_desktop');
      const info = built.get('page-visibility');
      assert.ok(info, 'page-visibility was not built');
      driveWin32Window(desktopBin, info, 'BakeE2E-PageVisibility', { minimizeRestore: true });
    },
    60_000,
  );

  for (const id of ['native-dialogs', 'modal-dialog', 'visual-viewport'] as const) {
    test.skipIf(process.platform !== 'win32')(
      `real Windows bake_desktop.exe launches and closes cleanly for ${id}`,
      () => {
        const desktopBin = findOrBuildGpuiBin('bake_desktop');
        const info = built.get(id);
        assert.ok(info, `${id} was not built`);
        driveWin32Window(desktopBin, info, `BakeE2E-${id}`, { minimizeRestore: false });
      },
      60_000,
    );
  }
});

// Only Windows takes `c:\\app` and `C:\\app` for the same folder. What the checks do with the two spellings is tested on
// every system in packages/react/compiler/output-folder.test.ts.
test.skipIf(process.platform !== 'win32')(
  'a build into c: answers as a build into C:',
  () => {
    // A generated view has code that only its generator may write, so the build must know it again.
    const spec = {
      format: 1,
      kind: 'view',
      name: 'Clip',
      doc: 'A clip.',
      size: 'css',
      props: { source: { type: 'string' } },
    };
    const files = {
      'package.json': '{ "private": true, "type": "module" }',
      'bake.config.ts': `export default { renderer: 'react', targets: ['ios', 'web'] };\n`,
      'native/views/Clip.view.json': JSON.stringify(spec),
      'native/views/Clip.web.js': `export const defineClipElement = () => {};\n`,
      'src/App.tsx': `import { Clip } from '../native/views/generated/Clip.js';\nexport const App = () => <Clip source="a" />;\n`,
    };
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-drive-letter-')));
    onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    const bake = (...args: string[]) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [bakeCli, ...args], {
        cwd: root,
        encoding: 'utf8',
      });
      return { status, said: stdout + stderr };
    };
    const generated = bake('native', 'view', 'gen', join(root, 'native/views/Clip.view.json'));
    assert.equal(generated.status, 0, generated.said);
    const out = join(root, 'dist');
    for (const drive of [out[0].toUpperCase(), out[0].toLowerCase()]) {
      const { status, said } = bake('build', '-t', 'web', '--out', drive + out.slice(1));
      assert.equal(status, 0, `${drive}: ${said}`);
    }
  },
  120_000,
);
