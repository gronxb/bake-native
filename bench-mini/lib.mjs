// What both measurements need on macOS: the quiet check and the CPU share of T3 Code. Only reads; stops nothing.
import { execFileSync, spawnSync } from 'node:child_process';

const read = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, LC_ALL: 'C' } });

/** The machine, to be named in each row. */
export const machine = () =>
  `Mac mini, ${read('sysctl', ['-n', 'machdep.cpu.brand_string']).trim()}, ${read('sysctl', ['-n', 'hw.ncpu']).trim()} cores, macOS ${read('sw_vers', ['-productVersion']).trim()}`;

const T3 = /^T3 Code/;

/** The last sample of `top -l 2 -stats pid,cpu,command`: idle %, processes in % of ONE core. */
export function parseTop(text, own = 0) {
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
    t3: Math.round(others.filter((r) => T3.test(r.name)).reduce((sum, r) => sum + r.cpu, 0)),
    busy: others.filter((r) => r.cpu > 20 && !T3.test(r.name)).sort((a, b) => b.cpu - a.cpu),
  };
}

/** Three samples of 5 s in a row: at least 75 % idle, no process but T3 Code above 20 % of one core. */
export function quiet(tries = 12) {
  let good = 0;
  for (let i = 0; i < tries; i++) {
    const top = spawnSync('top', ['-l', '2', '-s', '5', '-n', '60', '-o', 'cpu', '-stats', 'pid,cpu,command'], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    });
    if (top.status !== 0) throw new Error(`top failed: ${top.stderr}`);
    // `top` itself is the check, not a load: its own row does not count.
    const { idle, t3, busy } = parseTop(top.stdout, top.pid);
    good = idle >= 75 && !busy.length ? good + 1 : 0;
    const names = busy.map((r) => `${r.name} ${r.pid} ${r.cpu} %`).join(', ') || 'none';
    console.log(
      `${new Date().toISOString()} idle ${idle} %; above 20 % of a core: ${names}; T3 Code ${t3} % of a core; good in a row ${good}`,
    );
    if (good === 3) return true;
  }
  return false;
}

/** CPU seconds of each T3 Code process, from `ps -Ao pid=,time=,comm=` ([[d-]h:]m:s.cc). */
export function parsePs(text) {
  const times = new Map();
  for (const [, pid, days, time, path] of text.matchAll(/^\s*(\d+)\s+(?:(\d+)-)?([\d:.]+)\s+(.+)$/gm))
    if (path.includes('T3 Code'))
      times.set(pid, Number(days ?? 0) * 86400 + time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0));
  return times;
}

/** Runs `part`; returns its value and what T3 Code used meanwhile, in % of ONE core. Reads only before and after. */
export async function withLoad(part) {
  const ps = () => parsePs(read('ps', ['-Ao', 'pid=,time=,comm=']));
  const before = ps();
  const start = performance.now();
  const value = await part();
  const seconds = (performance.now() - start) / 1000;
  let used = 0;
  for (const [pid, time] of ps()) used += time - (before.get(pid) ?? 0);
  return { value, t3: Math.round((100 * used) / seconds) };
}
