// What both measurements need on macOS: the quiet check and the CPU shares of the named exceptions. Only reads; stops nothing.
import { execFileSync, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { cpus, freemem, homedir, version } from 'node:os';
import { join } from 'node:path';

const onMac = process.platform === 'darwin';

const read = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, LC_ALL: 'C' } });

/** "Mac mini", from the system itself. */
const model = () => /Model Name: (.+)/.exec(read('system_profiler', ['SPHardwareDataType']))?.[1]?.trim() ?? 'unknown';

/** The machine, to be named in each row. */
export const machine = () =>
  !onMac
    ? `${cpus()[0].model.trim()}, ${cpus().length} cores, ${version()}`
    : `${model()}, ${read('sysctl', ['-n', 'machdep.cpu.brand_string']).trim()}, ${read('sysctl', ['-n', 'hw.ncpu']).trim()} cores, macOS ${read('sw_vers', ['-productVersion']).trim()}`;

/** The processes that may use more than 20 % of a core. The list ends here (RULES.txt). `top` gives a name, `ps` a path. */
export const exceptionsOn = (name) => [
  { label: 'T3 Code', is: (text) => /(^|\/)T3 Code/.test(text) },
  ...(name === 'Mac mini'
    ? ['dasd', 'OrbStack Helper'].map((label) => ({ label, is: (text) => text.split('/').at(-1).trim() === label }))
    : []),
];
let named;
const exceptions = () => (named ??= exceptionsOn(model()));

/** "T3 Code 12 %, dasd 99 %, OrbStack Helper 27 %", each in % of ONE core. */
const shares = (list, used) => list.map((e) => `${e.label} ${Math.round(used(e))} %`).join(', ');

/** The last sample of `top -l 2 -stats pid,cpu,command`: idle %, processes in % of ONE core. */
export function parseTop(text, own, list) {
  const last = text.slice(text.lastIndexOf('Processes:'));
  const idle = Number(/CPU usage:.*?([\d.]+)% idle/.exec(last)?.[1] ?? NaN);
  const rows = [...last.matchAll(/^\s*(\d+)[*+-]?\s+([\d.]+)\s+(\S.*?)\s*$/gm)].map(([, pid, cpu, name]) => ({
    pid: Number(pid),
    cpu: Number(cpu),
    name,
  }));
  if (Number.isNaN(idle) || !rows.length) throw new Error('the output of top was not understood: nothing starts');
  const others = rows.filter((r) => r.pid !== own);
  return {
    idle,
    named: shares(list, (e) => others.filter((r) => e.is(r.name)).reduce((sum, r) => sum + r.cpu, 0)),
    busy: others.filter((r) => r.cpu > 20 && !list.some((e) => e.is(r.name))).sort((a, b) => b.cpu - a.cpu),
  };
}

/** Three samples of 5 s in a row: at least 75 % idle, no process but the named exceptions above 20 % of one core. */
export function quiet(tries = 12) {
  console.log(`machine: ${machine()}`);
  let good = 0;
  for (let i = 0; i < tries; i++) {
    const top = spawnSync('top', ['-l', '2', '-s', '5', '-n', '60', '-o', 'cpu', '-stats', 'pid,cpu,command'], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    });
    if (top.status !== 0) throw new Error(`top failed: ${top.stderr}`);
    // `top` itself is the check, not a load: its own row does not count.
    const { idle, named, busy } = parseTop(top.stdout, top.pid, exceptions());
    good = idle >= 75 && !busy.length ? good + 1 : 0;
    const names = busy.map((r) => `${r.name} ${r.pid} ${r.cpu} %`).join(', ') || 'none';
    console.log(
      `${new Date().toISOString()} idle ${idle} %; above 20 % of a core: ${names}; exceptions, of one core: ${named}; good in a row ${good}`,
    );
    if (good === 3) return true;
  }
  return false;
}

/** CPU seconds of each process and its path, from `ps -Ao pid=,time=,comm=` ([[d-]h:]m:s.cc). */
export function parsePs(text) {
  const times = new Map();
  for (const [, pid, days, time, path] of text.matchAll(/^\s*(\d+)\s+(?:(\d+)-)?([\d:.]+)\s+(.+)$/gm))
    times.set(pid, {
      path,
      time: Number(days ?? 0) * 86400 + time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0),
    });
  return times;
}

/** When the owner's cleaning job last wrote its log, in ms, or null. Only the time of the file is read. */
const cleaned = () => statSync(join(homedir(), 'Library/Logs/hu-load.log'), { throwIfNoEntry: false })?.mtimeMs ?? null;
let lastCleaned = cleaned();

/** Minutes to wait until `minutes` fit before the next run of the cleaning job, which comes every 30 minutes. */
export function waitForCleaning(minutes, last = cleaned(), now = Date.now()) {
  const next = last === null ? Infinity : (last + 30 * 60_000 - now) / 60_000;
  // Overdue by more than 2 minutes: it does not come in time, and nobody can say when.
  return next < -2 || next >= minutes ? 0 : Math.max(1, Math.ceil(next) + 1);
}

const ticks = () => {
  const all = cpus().map(({ times }) => [times.idle, Object.values(times).reduce((sum, t) => sum + t, 0)]);
  return [0, 1].map((i) => all.reduce((sum, core) => sum + core[i], 0));
};
let lastTicks = ticks();
/** On the PC, between two rounds: the load since the last call, the free memory and the time since the last input. */
export function roundNote() {
  if (process.platform !== 'win32') return '';
  const now = ticks();
  const load = 100 * (1 - (now[0] - lastTicks[0]) / (now[1] - lastTicks[1]));
  const input = read('powershell', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    join(import.meta.dirname, 'input.ps1'),
  ]);
  lastTicks = ticks();
  return `load of all cores ${load.toFixed(0)} %, free ${(freemem() / 2 ** 30).toFixed(1)} GB, last input ${input.trim()} s ago`;
}

/** Runs `part`; returns its value and what each named exception used meanwhile, in % of ONE core. Reads only before and after. */
export async function withLoad(part) {
  // Elsewhere only a trial runs, and it judges nothing.
  if (!onMac) return { value: await part(), share: 'load not read' };
  const ps = () => parsePs(read('ps', ['-Ao', 'pid=,time=,comm=']));
  const before = ps();
  const start = performance.now();
  const value = await part();
  const seconds = (performance.now() - start) / 1000;
  const after = [...ps()];
  const used = (e) =>
    after.filter(([, p]) => e.is(p.path)).reduce((sum, [pid, p]) => sum + p.time - (before.get(pid)?.time ?? 0), 0);
  const wrote = cleaned();
  const mark = wrote === lastCleaned ? '' : ', hu-load wrote its log';
  lastCleaned = wrote;
  return { value, share: shares(exceptions(), (e) => (100 * used(e)) / seconds) + mark };
}
