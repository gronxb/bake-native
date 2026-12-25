// node bench-mini/run-tab-pc.mjs <apps> <new folder> [HH:MM]   #1019's Tab row on the PC, with a hard stop (16:59).
// Exit 0: all rounds ran, the verdicts are in result.txt. 6: a process of ours is not on the list of ours.mjs, nothing
// ran. 1: NOT RUN, also when the time was up: what was measured until then does not count.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAll, say, selftest, strangers } from './ours.mjs';

const [apps, out, until = '16:59'] = process.argv.slice(2);
if (!out) throw new Error('usage: run-tab-pc.mjs <apps> <new folder> [HH:MM]');
const stop = new Date();
stop.setHours(...until.split(':').map(Number), 0, 0);
const left = stop - Date.now();
if (left <= 0) throw new Error(`${until} is over: nothing starts`);
if (selftest().wrong) throw new Error('the self-test of ours.mjs failed: nothing starts');
const unknown = say(strangers(readAll(), process.pid));
if (unknown) {
  console.log(`NOT STARTED: ${unknown}`);
  process.exit(6);
}
mkdirSync(out); // Fails when it exists: a measurement that ran counts.
const file = join(out, 'result.txt');
const note = (text) => {
  process.stdout.write(text);
  appendFileSync(file, text);
};
note(`${new Date().toISOString()} only listed processes, hard stop at ${until}\n`);
const args = ['tests/e2e/list-order/time.ts', '--only', 'tab', '--apps', resolve(apps), '--save', resolve(out)];
const child = spawn(process.execPath, args, { cwd: join(import.meta.dirname, '..'), windowsHide: true });
child.stdout.on('data', note);
child.stderr.on('data', note);
let cut = false;
const timer = setTimeout(() => {
  cut = true;
  // The run and the browser it started, nothing else.
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
}, left);
child.on('close', () => {
  clearTimeout(timer);
  // The verdicts come after the last round, two lines for each renderer.
  const verdicts = readFileSync(file, 'utf8').match(/^(react|octane) tab .* (control|head): .*$/gm) ?? [];
  const done = !cut && verdicts.length === 4;
  note(`${new Date().toISOString()} ${done ? 'ALL ROUNDS RAN' : `NOT RUN${cut ? ': the time was up' : ''}`}\n`);
  process.exitCode = done ? 0 : 1;
});
