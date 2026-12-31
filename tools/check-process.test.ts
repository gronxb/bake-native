// tools/check-process.ts: tool copies keep their file name (.exe on Windows), and steps run
// without `nice` where there is none.
//   node --test tools/check-process.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, win32 } from 'node:path';
import { test } from 'vitest';
import { niceAvailable, niceCommand, noNiceNote, resolveCommand, toolCopyPath } from './check-process.ts';

test('a copied tool keeps its file name, .exe included', () => {
  assert.equal(
    toolCopyPath(join('state', 'bin'), join('target', 'release', 'bake-css-lint')),
    join('state', 'bin', 'bake-css-lint'),
  );
  // cargo's `executable` on Windows: the copy must keep `.exe`, or `bake-css-lint --version` cannot run.
  const windowsExe = 'C:\\build\\target\\x86_64-pc-windows-msvc\\release\\bake-css-lint.exe';
  assert.equal(win32.basename(windowsExe), 'bake-css-lint.exe');
  if (process.platform === 'win32')
    assert.equal(toolCopyPath('C:\\state\\bin', windowsExe), 'C:\\state\\bin\\bake-css-lint.exe');
  else assert.equal(toolCopyPath('/state/bin', '/target/release/bake-frame.exe'), '/state/bin/bake-frame.exe');
});

test('steps run under nice when it is there, and as is when it is not', () => {
  const where = { npmExecPath: undefined, platform: 'linux' };
  assert.deepEqual(niceCommand('cargo', ['test'], { niceness: 10, nice: true, ...where }), [
    'nice',
    ['-n', '10', 'cargo', 'test'],
    {},
  ]);
  assert.deepEqual(niceCommand('cargo', ['test'], { niceness: 10, nice: false, ...where }), ['cargo', ['test'], {}]);
});

test("on Windows, a step under Git's nice starts with the argument rewriting off", () => {
  const where = { niceness: 10, npmExecPath: undefined, platform: 'win32' };
  const [, , env] = niceCommand('cargo', ['test'], { nice: true, ...where });
  assert.deepEqual(env, { MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' });
  assert.deepEqual(niceCommand('cargo', ['test'], { nice: false, ...where }), ['cargo', ['test'], {}]);
});

// The real programs, started the way spawnLogged in check.ts starts a step. Niceness 0: a busy PC
// must not starve the step. The checks read what arrived, so a slow start is never the red.
const onWindowsWithNice = test.runIf(process.platform === 'win32' && niceAvailable());
function runStep(cmd: string, args: string[]) {
  const [c, a, niceEnv] = niceCommand(cmd, args, { niceness: 0, nice: true, npmExecPath: undefined });
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.MSYS_NO_PATHCONV; // set by hand, they would hide the fault
  delete env.MSYS2_ARG_CONV_EXCL;
  const r = spawnSync(c, a, { encoding: 'utf8', env: { ...env, ...niceEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim() };
}

onWindowsWithNice("a step gets its arguments unchanged through Git's nice", { timeout: 120_000 }, () => {
  const args = ['/d', '/s', '/c', '@bake-native/compiler', '--out=/tmp/x'];
  const seen = runStep(process.execPath, ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', ...args]);
  assert.deepEqual(JSON.parse(seen.stdout), args);
});

// cmd.exe is how check.ts runs pnpm when pnpm did not start it.
onWindowsWithNice('cmd.exe takes its own /c, not the one in @bake-native/compiler', { timeout: 120_000 }, () => {
  assert.deepEqual(runStep('cmd.exe', ['/d', '/s', '/c', 'echo', '@bake-native/compiler']), {
    status: 0,
    stdout: '@bake-native/compiler',
    stderr: '',
  });
});

test("pnpm runs as node and pnpm's script when pnpm check started the run", () => {
  const where = { execPath: 'C:\\node\\node.exe', npmExecPath: 'C:\\pnpm\\bin\\pnpm.cjs' };
  assert.deepEqual(resolveCommand('pnpm', ['--filter', 'x', 'build'], where), [
    'C:\\node\\node.exe',
    ['C:\\pnpm\\bin\\pnpm.cjs', '--filter', 'x', 'build'],
  ]);
  assert.deepEqual(niceCommand('pnpm', ['build'], { niceness: 10, nice: false, ...where }), [
    'C:\\node\\node.exe',
    ['C:\\pnpm\\bin\\pnpm.cjs', 'build'],
    {},
  ]);
  // corepack's pnpm.mjs, and the standalone pnpm.exe.
  assert.deepEqual(
    resolveCommand('pnpm', ['build'], { execPath: '/node', npmExecPath: '/corepack/pnpm/11.25.0/bin/pnpm.mjs' }),
    ['/node', ['/corepack/pnpm/11.25.0/bin/pnpm.mjs', 'build']],
  );
  assert.deepEqual(
    resolveCommand('pnpm', ['build'], { npmExecPath: 'C:\\Users\\me\\AppData\\Local\\pnpm\\pnpm.exe' }),
    ['C:\\Users\\me\\AppData\\Local\\pnpm\\pnpm.exe', ['build']],
  );
  // Started another way (node tools/check.ts, or npm): pnpm from PATH.
  assert.deepEqual(resolveCommand('pnpm', ['build'], { npmExecPath: undefined }), ['pnpm', ['build']]);
  assert.deepEqual(resolveCommand('pnpm', ['build'], { npmExecPath: '/usr/lib/node_modules/npm/bin/npm-cli.js' }), [
    'pnpm',
    ['build'],
  ]);
  assert.deepEqual(resolveCommand('node', ['x.ts'], where), ['node', ['x.ts']]);
});

test('nice is found by running it', () => {
  assert.equal(
    niceAvailable(() => ({ status: 0 })),
    true,
  );
  // Not on PATH (spawn ENOENT), or it fails.
  assert.equal(
    niceAvailable(() => ({ error: Object.assign(new Error('spawn nice ENOENT'), { code: 'ENOENT' }), status: null })),
    false,
  );
  assert.equal(
    niceAvailable(() => ({ status: 1 })),
    false,
  );
});

test('without nice, the note says where Windows has it', () => {
  assert.match(noNiceNote('win32'), /Git for Windows' usr\\bin/);
  assert.doesNotMatch(noNiceNote('darwin'), /Git/);
});

test('Windows pnpm steps run the executable directly and use cmd only for the PATH shim', () => {
  const options = { platform: 'win32', niceness: 0, nice: false };
  const args = ['--filter', '@bake-native/compiler', 'build'];
  const exe = 'C:/Program Files/pnpm/pnpm.exe';
  assert.deepEqual(niceCommand('pnpm', args, { ...options, npmExecPath: exe }), [exe, args, {}]);
  for (const npmExecPath of [undefined, 'C:/npm/npm-cli.js', 'C:/bin/pnpm.cmd']) {
    assert.deepEqual(niceCommand('pnpm', args, { ...options, npmExecPath }), [
      'cmd.exe',
      ['/d', '/s', '/c', 'pnpm', ...args],
      {},
    ]);
  }
});
