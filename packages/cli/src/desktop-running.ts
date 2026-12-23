// Windows keeps a running exe locked: `bake package windows` can move the previous `windows/`
// folder aside, but not delete the exe inside it while the app still runs. These helpers find the
// running exes of a packaged folder up front, so packaging stops before it builds anything and says
// which process to close.
import { closeSync, existsSync, openSync, readdirSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { execFileSync } from 'node:child_process';

/** An exe of the packaged folder that a process is running, and the IDs of the processes with its name. */
export interface RunningExe {
  exe: string;
  pids: number[];
}

export interface RunningExeProbe {
  /** Whether Windows refuses to open the file for writing because it is a running image. */
  busy(path: string): boolean;
  /** Process IDs whose image name is `image` (e.g. `Receipts.exe`). */
  pids(image: string): number[];
}

const nodeProbe: RunningExeProbe = {
  busy(path) {
    try {
      closeSync(openSync(path, 'r+'));
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EBUSY';
    }
  },
  pids(image) {
    try {
      const csv = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
      });
      return parseTasklistPids(csv, image);
    } catch {
      return [];
    }
  },
};

/** The PIDs in `tasklist /FO CSV /NH` output for `image` (an "INFO: No tasks…" line has none). */
export function parseTasklistPids(csv: string, image: string): number[] {
  const pids: number[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const m = /^"([^"]*)","(\d+)"/.exec(line.trim());
    if (m && m[1].toLowerCase() === image.toLowerCase()) pids.push(Number(m[2]));
  }
  return pids;
}

/** The exes directly inside `dir` that are running now. */
export function runningDesktopExes(dir: string, probe: RunningExeProbe = nodeProbe): RunningExe[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith('.exe'))
    .map((file) => join(dir, file))
    .filter((exe) => probe.busy(exe))
    .map((exe) => ({ exe, pids: probe.pids(win32.basename(exe)) }));
}

/** Why packaging can't replace `dir`, naming each running exe and what to do about it. */
export function runningDesktopMessage(dir: string, running: readonly RunningExe[]): string {
  const names = running.map(({ exe, pids }) => {
    const ids = pids.length ? ` (${pids.map((pid) => `pid ${pid}`).join(', ')})` : '';
    return `${win32.basename(exe)}${ids}`;
  });
  const [is, it] = running.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return (
    `Cannot replace ${dir}: ${names.join(', ')} ${is} still running from it, and Windows locks a running exe. ` +
    `Close ${it} and run the command again.`
  );
}
