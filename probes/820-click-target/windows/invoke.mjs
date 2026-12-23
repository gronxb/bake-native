// Which key does Windows' UI Automation send when a program calls Invoke()? One window, once, for a few seconds:
//   node invoke.mjs --host=<folder of the host app> --probe=<bakenative-win-probe.exe> --bundle=<app> --out=<folder> [--open-window]
// It refuses to start before 5 minutes without input. An input that Windows does not mark as sent by a program
// closes the window at once. Marked inputs are only written down.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { QUIET_PERCENT, quietMinute } from './load.mjs';

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const [hostDir, probeExe, bundle, out] = ['host', 'probe', 'bundle', 'out'].map(option);
const hostExe = join(hostDir, 'bakenative-app.exe');
for (const file of [hostExe, probeExe, join(bundle, 'manifest.json'), out]) if (!existsSync(file)) throw new Error(`missing ${file}`);
const lock = process.env.E2E_WINDOWS_LOCK_FILE?.trim() || join(tmpdir(), 'bake-native-windows-desktop.lock');

const log = [];
const note = (what, at = Date.now()) => log.push({ at, what });
let host, idle, watching, person, locked;
const free = () => {
  if (person) throw new Error(`STOPPED, no result: ${person}`);
};
const reader = (name, onLine) => {
  const file = fileURLToPath(new URL(name, import.meta.url));
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: child.stdout }).on('line', onLine);
  return child;
};
const stop = (why) => {
  person ??= why;
  host?.kill();
};
const readers = [
  reader('idle.ps1', (line) => (idle = Number(line))),
  reader('watch-input.ps1', (line) => {
    if (line === 'ready') return (watching = true);
    if (!line.startsWith('program ')) return stop(line);
    note(line, Number(line.split(',')[4]));
  }),
];
const probe = spawn(probeExe, { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
createInterface({ input: probe.stdout }).on('line', (line) => {
  const reply = JSON.parse(line);
  waiting.get(reply.id)?.(reply);
});
let id = 0;
const ask = (cmd, extra = {}) =>
  new Promise((done, fail) => {
    const n = ++id;
    const timer = setTimeout(() => fail(new Error(`${cmd}: no answer in 10 s`)), 10_000);
    waiting.set(n, (reply) => {
      clearTimeout(timer);
      reply.ok ? done(reply) : fail(new Error(`${cmd}: ${reply.error}`));
    });
    probe.stdin.write(`${JSON.stringify({ id: n, cmd, ...extra })}\n`);
  });
/** The path of child places to the node named `name`. */
const pathTo = (node, name, path = []) =>
  node.name === name && node.patterns?.includes('Invoke')
    ? path
    : (node.children ?? []).reduce((found, child, i) => found ?? pathTo(child, name, [...path, i]), undefined);

try {
  for (let i = 0; i < 200 && !(watching && idle !== undefined); i++) await delay(50);
  const load = await quietMinute();
  console.log(`CPU load of the last minute: ${load.percent} percent, at most ${QUIET_PERCENT} to start`);
  const session = await ask('session');
  const ready = load.quiet && watching && session.interactive && session.shown && idle >= 300_000 && !existsSync(lock);
  console.log(new Date().toISOString(), 'no input for', Math.round(idle / 1000), 's | desktop', session.interactive && session.shown, '| lock held', existsSync(lock));
  if (!ready || !process.argv.includes('--open-window')) console.log(ready ? 'ready, nothing opened' : 'NOT OPENED');
  else {
    const fd = openSync(lock, 'wx');
    locked = true;
    writeFileSync(fd, JSON.stringify({ pid: process.pid, token: randomUUID(), cwd: process.cwd(), since: new Date().toISOString() }));
    closeSync(fd);
    free();
    note('window opens');
    let printed = '';
    host = spawn(hostExe, ['--bundle', bundle, '--width', '390', '--height', '500', '--title', 'Key test, closes by itself', '--fresh-state'], { stdio: ['ignore', 'pipe', 'pipe'] });
    host.stdout.on('data', (d) => (printed += d));
    host.stderr.on('data', (d) => (printed += d));
    let win, path;
    for (let i = 0; i < 40 && !path; i++) {
      free();
      await delay(250);
      try {
        win = await ask('window', { pid: host.pid });
        const reply = await ask('uia-tree', { hwnd: win.hwnd });
        path = pathTo(reply.root ?? reply.tree ?? reply, 'Large');
      } catch {}
    }
    if (!path) throw new Error(`no button to invoke\n${printed}`);
    await delay(1000); // what comes before this pause is not from Invoke
    free();
    note('Invoke is called');
    await ask('uia-act', { hwnd: win.hwnd, path, pattern: 'Invoke' });
    note('Invoke has returned');
    await delay(1500);
    free();
    note(`the app printed: ${[...printed.matchAll(/ev (\w+ \w+)/g)].map((m) => m[1]).join(', ')}`);
  }
} catch (error) {
  console.log(error.message);
  process.exitCode = 1;
} finally {
  host?.kill();
  probe.stdin.end();
  for (const child of readers) child.kill();
  if (locked) unlinkSync(lock);
  log.sort((a, b) => a.at - b.at);
  const start = log.find((l) => l.what === 'Invoke is called')?.at;
  const text = log.map((l) => `${new Date(l.at).toISOString()} ${start ? `${l.at - start} ms`.padStart(9) : ''}  ${l.what}`).join('\n');
  console.log(text);
  if (log.length) writeFileSync(join(out, `invoke-${Date.now()}.txt`), text);
}
