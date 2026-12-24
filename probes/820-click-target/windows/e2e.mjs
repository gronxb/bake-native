// The shared E2E of #820 on Windows, once, with no retry:
//   node e2e.mjs --repo=<worktree with the bundles> --host=<folder of the host app> --out=<folder for logs> [--specs=<a,b>] [--run]
// Without --run it only checks. It opens a window, so ask first. It refuses to start before 5 minutes without input
// beside a build or another host, or on a busy PC. input-rule.mjs decides which input ends it, and so does the start of
// another host. A stopped run is no result.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createGuard, createHosts } from './input-rule.mjs';
import { QUIET_PERCENT, quietMinute } from './load.mjs';

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const [repo, host, out] = ['repo', 'host', 'out'].map((name) => option(name) ?? process.exit((console.log(`--${name} is missing`), 2)));
const say = (...text) => console.log(new Date().toTimeString().slice(0, 8), ...text);
const builds = () =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', '(Get-Process cargo,rustc,java,gradle,link,cl -ErrorAction SilentlyContinue).Name; exit 0'],
    { encoding: 'utf8' },
  ).match(/\S+/g);

const specs = (option('specs') ?? 'scenarios/dialog-clicks/clicks,platform/dialog-clicks/overlay,platform/dialog-clicks/moved-press,scenarios/press-target/press-target').split(',');
for (const spec of specs) if (!existsSync(join(repo, 'tests/e2e', `${spec}.e2e.ts`))) throw new Error(`no test file ${spec}`);
const stamp = Date.now();
const runnerLog = join(out, `runner-${stamp}.jsonl`);
let run, idle, watching, looked;
const guard = createGuard({
  readInvokes: () =>
    existsSync(runnerLog)
      ? readFileSync(runnerLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((l) => l.invoke).map((l) => l.at)
      : [],
  stop(why) {
    say('STOPPED, no result:', why);
    if (!run) return;
    try {
      execFileSync('taskkill', ['/T', '/F', '/PID', String(run.pid)], { stdio: 'ignore' });
    } catch (error) {
      // 128: a process of the tree had already ended by itself. The others are closed.
      say('taskkill ended with', error.status);
      run.kill();
    }
  },
});

const reader = (name, onLine) => {
  const file = fileURLToPath(new URL(name, import.meta.url));
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: child.stdout }).on('line', onLine);
  child.on('exit', () => run && guard.blind(name));
  return child;
};
const hosts = createHosts((host) => run && guard.host(host, run.pid));
const readers = [
  reader('hosts.ps1', (line) => {
    if (line === 'ready') looked = true;
    else hosts.line(line);
  }),
  reader('idle.ps1', (line) => {
    idle = Number(line);
    if (run) guard.idle(idle);
  }),
  reader('watch-input.ps1', (line) => {
    if (line === 'ready') return (watching = true);
    say('input:', line);
    if (run) guard.input(line);
  }),
];
for (let i = 0; i < 200 && !(watching && looked && idle !== undefined); i++) await delay(50);

let code = 1;
const load = await quietMinute();
say(`CPU load of the last minute: ${load.percent} percent, at most ${QUIET_PERCENT} to start`);
const busy = builds();
await delay(700); // one more look at the hosts
const others = hosts.others().map((host) => host.name);
say('no input for', Math.round(idle / 1000), 's | builds:', busy?.join(' ') ?? 'none', '| other hosts:', others.join(', ') || 'none');
if (busy) say('NOT STARTED: a build runs');
else if (others.length) say('NOT STARTED: another host runs');
else if (!watching || !looked) say('NOT STARTED: a watcher did not start');
else if (!load.quiet) say('NOT STARTED: the PC is busy');
else if (!(idle >= 300_000)) say('NOT STARTED: input in the last 5 minutes');
else if (!process.argv.includes('--run')) say('checked only');
else {
  say('start');
  run = spawn('cmd.exe', ['/d', '/c', `pnpm -s e2e:windows ${specs.map((s) => `${s}.e2e.ts`).join(' ')} --retries 0 --reporter list`], {
    cwd: repo,
    env: {
      ...process.env,
      E2E_WINDOWS_HOST_DIR: host,
      NO_COLOR: '1',
      RUNNER_LOG: runnerLog,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${new URL('runner-log.mjs', import.meta.url)}`.trim(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const text = createWriteStream(join(out, `e2e-${stamp}.txt`));
  run.stdout.pipe(text, { end: false });
  run.stderr.pipe(text, { end: false });
  const exit = await new Promise((done) => run.on('close', done));
  await delay(700); // the last idle sample and its check
  code = guard.stopped ? 1 : exit;
  say(guard.stopped ? 'no result' : `exit ${exit}`, '| logs:', stamp);
}
run = undefined;
for (const child of readers) child.kill();
process.exitCode = code;
