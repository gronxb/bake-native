import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { buildMacDmg, macDmgLayoutScript, parseHdiutilAttachDevice } from '../src/mac-dmg.ts';

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the layout script never closes a Finder window reference after the folder was reopened', () => {
  const lines = macDmgLayoutScript()
    .split('\n')
    .map((line) => line.trim());
  const reopen = lines.lastIndexOf('open diskRef');
  assert.ok(reopen > lines.indexOf('open diskRef'), 'reopens the folder so Finder writes .DS_Store');
  const after = lines.slice(reopen + 1);
  assert.ok(!after.includes('close w'), `stale window reference closed after reopen:\n${after.join('\n')}`);
  // The final close resolves the window again, inside a try block, so a closed window can't fail the layout.
  const finalClose = lines.findIndex((line) => line === 'close (container window of diskRef)');
  assert.ok(finalClose > reopen, lines.join('\n'));
  const enclosingTry = lines.lastIndexOf('try', finalClose);
  assert.ok(enclosingTry >= 0 && !lines.slice(enclosingTry, finalClose).includes('end try'), lines.join('\n'));
});

test('the layout script retries while Finder is still opening the window, with Apple event timeouts', () => {
  const lines = macDmgLayoutScript()
    .split('\n')
    .map((line) => line.trim());
  const retry = lines.findIndex((line) => /^repeat with attempt from 1 to \d+$/.test(line));
  const firstSet = lines.indexOf('set current view of w to icon view');
  assert.ok(retry >= 0 && retry < firstSet, 'window properties are set inside a retry loop');
  assert.ok(lines.slice(retry, firstSet).includes('try'));
  assert.ok(lines.filter((line) => line.startsWith('with timeout of')).length >= 2);
});

test('parseHdiutilAttachDevice reads the whole-disk device from hdiutil attach output', () => {
  const out = [
    '/dev/disk8          \tEF57347C-0000-11AA-AA11-0030654\t',
    '/dev/disk8s1        \t41504653-0000-11AA-AA11-0030654\t/private/var/folders/x/T/bake-dmg-abc',
  ].join('\n');
  assert.equal(parseHdiutilAttachDevice(out), '/dev/disk8');
  assert.equal(parseHdiutilAttachDevice('hdiutil: WARNING: deprecated\n/dev/disk12\tGUID_partition_scheme\t\n'), '/dev/disk12');
  assert.equal(parseHdiutilAttachDevice(''), undefined);
});

function fakeApp(root: string) {
  const app = join(root, 'App.app');
  mkdirSync(join(app, 'Contents'), { recursive: true });
  writeFileSync(join(app, 'Contents/Info.plist'), 'plist');
  return app;
}

test('a styled DMG mounts under the temp directory, never under the project, and detaches', () => {
  const project = tempDir('bake-dmg-project-');
  const tmpRoot = tempDir('bake-dmg-tmp-');
  const work = join(project, 'dist/standalone/.desktop-x');
  mkdirSync(work, { recursive: true });
  const calls: string[][] = [];
  let mountPoint = '';
  buildMacDmg({
    appDir: fakeApp(project),
    appLeaf: 'App.app',
    work,
    dmg: { styled: true, volumeName: 'App', window: { x: 1, y: 2, width: 300, height: 200 } },
    volumeName: 'App',
    outDmgPath: join(work, 'App.dmg'),
    tmpRoot,
    runTool: ((cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      if (cmd === 'hdiutil' && args[0] === 'attach') {
        mountPoint = args[args.indexOf('-mountpoint') + 1];
        return `/dev/disk9\tGUID_partition_scheme\t\n/dev/disk9s1\tApple_HFS\t${mountPoint}\n`;
      }
      if (cmd === 'osascript') writeFileSync(join(args[1], '.DS_Store'), 'layout');
      if (cmd === 'hdiutil' && args[0] === 'detach') rmSync(join(mountPoint, '.DS_Store'));
      if (cmd === 'hdiutil' && args[0] === 'convert') writeFileSync(args.at(-1)!, 'dmg');
      return '';
    }) as any,
  });
  assert.deepEqual(calls.find((c) => c[0] === 'ln'), ['ln', '-s', '/Applications', join(work, 'dmg-stage', 'Applications')]);
  assert.ok(mountPoint.startsWith(`${tmpRoot}${sep}`), mountPoint);
  assert.ok(!mountPoint.startsWith(project), mountPoint);
  assert.deepEqual(
    calls.find((c) => c[0] === 'osascript')?.slice(2, 3),
    [mountPoint],
  );
  assert.deepEqual(calls.find((c) => c[1] === 'detach'), ['hdiutil', 'detach', '/dev/disk9']);
  assert.ok(!existsSync(mountPoint), 'removes the empty mountpoint after detaching');
  assert.ok(existsSync(join(work, 'App.dmg')));
});

test('a styled DMG fails when Finder never saved the layout, and still detaches', () => {
  const project = tempDir('bake-dmg-project-');
  const tmpRoot = tempDir('bake-dmg-tmp-');
  const work = join(project, 'work');
  mkdirSync(work, { recursive: true });
  const calls: string[][] = [];
  assert.throws(
    () =>
      buildMacDmg({
        appDir: fakeApp(project),
        appLeaf: 'App.app',
        work,
        dmg: { styled: true },
        volumeName: 'App',
        outDmgPath: join(work, 'App.dmg'),
        tmpRoot,
        layoutTimeoutMs: 50,
        runTool: ((cmd: string, args: string[]) => {
          calls.push([cmd, ...args]);
          if (cmd === 'hdiutil' && args[0] === 'attach') return '/dev/disk9\tGUID_partition_scheme\t\n';
          return '';
        }) as any,
      }),
    /\.DS_Store/,
  );
  assert.ok(calls.some((c) => c[0] === 'hdiutil' && c[1] === 'detach'));
  assert.ok(!calls.some((c) => c[1] === 'convert'));
});

test('a styled DMG detaches by mountpoint when hdiutil prints no device', () => {
  const project = tempDir('bake-dmg-project-');
  const tmpRoot = tempDir('bake-dmg-tmp-');
  const work = join(project, 'work');
  mkdirSync(work, { recursive: true });
  const calls: string[][] = [];
  assert.throws(() =>
    buildMacDmg({
      appDir: fakeApp(project),
      appLeaf: 'App.app',
      work,
      dmg: { styled: true },
      volumeName: 'App',
      outDmgPath: join(work, 'App.dmg'),
      tmpRoot,
      runTool: ((cmd: string, args: string[]) => {
        calls.push([cmd, ...args]);
        return '';
      }) as any,
    }),
  );
  const attach = calls.find((c) => c[1] === 'attach')!;
  const mountPoint = attach[attach.indexOf('-mountpoint') + 1];
  assert.deepEqual(calls.find((c) => c[1] === 'detach'), ['hdiutil', 'detach', mountPoint]);
  assert.ok(!calls.some((c) => c[0] === 'osascript'));
});
