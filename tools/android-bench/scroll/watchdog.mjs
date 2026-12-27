// The supervisor owns the write end of stdin. This process is the new group's leader.
// It stays responsive when the driver blocks inside ADB or the machine checker.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function parentsAlive(supervisor, leader, parent, probe) {
  if (!Number.isSafeInteger(supervisor) || supervisor <= 1 || leader !== parent || parent <= 1) return false;
  try {
    probe(supervisor, 0);
    return true;
  } catch {
    return false;
  }
}

export function orphaned(mark, terminate) {
  try { mark(); } catch { /* disk failure must not leave a process running */ }
  finally { terminate(); }
}

function watch(folder) {
  const supervisor = Number(process.env.BENCH_SUPERVISOR_PID);
  const alive = () => parentsAlive(supervisor, supervisor, process.ppid, process.kill);
  if (!folder || process.stdin.isTTY || !alive()) throw new Error('expected supervisor pipe');
  let driver;
  const stop = () => {
    if (!driver) process.exit(79);
    orphaned(
      () => writeFileSync(join(folder, 'CANCEL'), '', { flag: 'a' }),
      () => process.kill(-process.pid, 'SIGKILL'),
    );
  };
  // The supervisor sends the group signal itself. Keep the pipe open until the driver exits.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
    if (!driver) process.exit(79);
  });
  const timer = setInterval(() => { if (!alive()) stop(); }, 200);
  process.stdin.once('end', stop);
  process.stdin.once('error', stop);
  process.stdin.once('data', (chunk) => {
    // Parent checks the new session and durably records this process group before sending G.
    if (!alive() || chunk.toString() !== 'G') process.exit(79);
    driver = spawn(process.execPath, [join(import.meta.dirname, 'run.mjs'), folder], {
      env: { ...process.env, BENCH_GROUP_PID: String(process.pid) },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    driver.once('error', () => process.exit(79));
    driver.once('exit', (code) => {
      clearInterval(timer);
      process.exit(code ?? 79);
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) watch(process.argv[2]);
