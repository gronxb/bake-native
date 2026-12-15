import { cpSync, existsSync, mkdirSync, mkdtempSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { execTool } from './tool-run.ts';

/** The `dmg` options of a mac target, as `bake.config.ts` resolves them. */
export interface MacDmgOptions {
  background?: string;
  window?: { x: number; y: number; width: number; height: number };
  iconSize?: number;
  textSize?: number;
  appPosition?: [number, number];
  applicationsPosition?: [number, number];
  /** True when custom background/window/icon layout options are configured. */
  styled: boolean;
}

/**
 * Finder script that lays out the mounted volume. It takes its values as `argv`. Finder may not have opened
 * the window yet when the first property is set (-10006), so the layout is retried, and every Apple event
 * has a timeout. Finder writes the layout to `.DS_Store` when the window closes, so the script then reopens
 * the folder and closes it again. A window reference goes stale once its window closes, so that last close
 * looks the window up again and tolerates it being gone; the caller checks `.DS_Store` afterwards.
 */
export function macDmgLayoutScript(): string {
  return [
    'on run argv',
    '  set mountPath to item 1 of argv',
    '  set appLeaf to item 2 of argv',
    '  set bgName to item 3 of argv',
    '  set winL to (item 4 of argv) as integer',
    '  set winT to (item 5 of argv) as integer',
    '  set winR to (item 6 of argv) as integer',
    '  set winB to (item 7 of argv) as integer',
    '  set icoSz to (item 8 of argv) as integer',
    '  set txtSz to (item 9 of argv) as integer',
    '  set appX to (item 10 of argv) as integer',
    '  set appY to (item 11 of argv) as integer',
    '  set appsX to (item 12 of argv) as integer',
    '  set appsY to (item 13 of argv) as integer',
    '  tell application "Finder"',
    '    set diskRef to (POSIX file mountPath) as alias',
    '    repeat with attempt from 1 to 10',
    '      try',
    '        with timeout of 15 seconds',
    '          open diskRef',
    '          delay 0.2',
    '          set w to container window of diskRef',
    '          set current view of w to icon view',
    '          set toolbar visible of w to false',
    '          set statusbar visible of w to false',
    '          set bounds of w to {winL, winT, winR, winB}',
    '          set opts to icon view options of w',
    '          set arrangement of opts to not arranged',
    '          set icon size of opts to icoSz',
    '          set text size of opts to txtSz',
    '          if bgName is not "" then',
    '            set background picture of opts to file (".background:" & bgName) of diskRef',
    '          end if',
    '          set position of item appLeaf of diskRef to {appX, appY}',
    '          set position of item "Applications" of diskRef to {appsX, appsY}',
    '          close w',
    '        end timeout',
    '        exit repeat',
    '      on error errMsg number errNum',
    '        if attempt is 10 then error errMsg number errNum',
    '        delay 0.5',
    '      end try',
    '    end repeat',
    '    try',
    '      with timeout of 15 seconds',
    '        open diskRef',
    '        update diskRef without registering applications',
    '        delay 1',
    '        close (container window of diskRef)',
    '      end timeout',
    '    end try',
    '  end tell',
    'end run',
  ].join('\n');
}

/** The whole-disk device (`/dev/diskN`) that `hdiutil attach` printed, used to detach the image. */
export function parseHdiutilAttachDevice(output: string): string | undefined {
  return /^(\/dev\/disk\d+)(?=\s|$)/m.exec(output)?.[1];
}

function waitForFile(path: string, timeoutMs: number): boolean {
  const deadline = Date.now() + timeoutMs;
  const tick = new Int32Array(new SharedArrayBuffer(4));
  while (!existsSync(path)) {
    if (Date.now() >= deadline) return false;
    Atomics.wait(tick, 0, 0, 100);
  }
  return true;
}

/**
 * Builds the `.dmg` for a mac `.app`. A styled image is mounted read-write under the system temp directory
 * (never under the project: macOS refuses mountpoints on some external volumes, and a fixed `/Volumes`
 * name can collide with another mounted volume), laid out by Finder, then compressed.
 */
export function buildMacDmg({
  appDir,
  appLeaf,
  work,
  dmg,
  volumeName,
  outDmgPath,
  runTool,
  tmpRoot = tmpdir(),
  layoutTimeoutMs = 10_000,
}: {
  appDir: string;
  appLeaf: string;
  work: string;
  dmg: MacDmgOptions;
  volumeName: string;
  outDmgPath: string;
  runTool: typeof execTool;
  tmpRoot?: string;
  layoutTimeoutMs?: number;
}) {
  const dmgStage = join(work, 'dmg-stage');
  mkdirSync(dmgStage, { recursive: true });
  runTool('ditto', [appDir, join(dmgStage, appLeaf)]);
  symlinkSync('/Applications', join(dmgStage, 'Applications'));

  if (!dmg.styled) {
    runTool(
      'hdiutil',
      ['create', '-volname', volumeName, '-srcfolder', dmgStage, '-ov', '-format', 'UDZO', outDmgPath],
      { timeoutSec: 300 },
    );
    return;
  }

  let bgFileName: string | undefined;
  if (dmg.background) {
    const bgDir = join(dmgStage, '.background');
    mkdirSync(bgDir, { recursive: true });
    bgFileName = basename(dmg.background);
    cpSync(dmg.background, join(bgDir, bgFileName));
  }

  const rwDmg = join(work, 'rw.dmg');
  runTool('hdiutil', ['create', '-volname', volumeName, '-srcfolder', dmgStage, '-ov', '-format', 'UDRW', rwDmg], {
    timeoutSec: 300,
  });

  const mountRoot = mkdtempSync(join(tmpRoot, 'bake-dmg-'));
  let detachTarget: string | undefined;
  let failed = false;
  try {
    const attachOut = runTool(
      'hdiutil',
      ['attach', '-readwrite', '-noverify', '-noautoopen', '-nobrowse', '-mountpoint', mountRoot, rwDmg],
      { timeoutSec: 120 },
    );
    const device = parseHdiutilAttachDevice(attachOut);
    detachTarget = device ?? mountRoot;
    if (!device) throw new Error(`hdiutil attach printed no device for ${rwDmg}:\n${attachOut}`);

    const w = dmg.window ?? { x: 200, y: 120, width: 600, height: 400 };
    const appPos = dmg.appPosition ?? [Math.round(w.width * 0.28), Math.round(w.height * 0.48)];
    const appsPos = dmg.applicationsPosition ?? [Math.round(w.width * 0.72), Math.round(w.height * 0.48)];
    const scriptPath = join(work, 'layout.applescript');
    writeFileSync(scriptPath, macDmgLayoutScript());
    runTool(
      'osascript',
      [
        scriptPath,
        mountRoot,
        appLeaf,
        bgFileName ?? '',
        String(w.x),
        String(w.y),
        String(w.x + w.width),
        String(w.y + w.height),
        String(dmg.iconSize ?? 128),
        String(dmg.textSize ?? 13),
        String(appPos[0]),
        String(appPos[1]),
        String(appsPos[0]),
        String(appsPos[1]),
      ],
      { timeoutSec: 240 },
    );
    if (!waitForFile(join(mountRoot, '.DS_Store'), layoutTimeoutMs)) {
      throw new Error(`Finder did not save the DMG window layout (.DS_Store) in ${mountRoot}.`);
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (detachTarget) {
      try {
        runTool('hdiutil', ['detach', detachTarget], { timeoutSec: 60 });
      } catch {
        try {
          runTool('hdiutil', ['detach', '-force', detachTarget], { timeoutSec: 60 });
        } catch (detachError) {
          // Keep the error that stopped the layout; a failed detach after success is the error.
          if (!failed) throw detachError;
        }
      }
    }
    try {
      // Not recursive: if the volume is somehow still mounted, its contents stay untouched.
      rmdirSync(mountRoot);
    } catch {}
  }

  runTool('hdiutil', ['convert', rwDmg, '-format', 'UDZO', '-imagekey', 'zlib-level=9', '-ov', '-o', outDmgPath], {
    timeoutSec: 300,
  });
}
