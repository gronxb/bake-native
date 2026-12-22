// host-dialog.mjs <log> <shown>: one row per step of host-dialog.sh. `move` events are only counted.
// A `did…` without a `will…` before it is one event of the host. The page's handler gets it as a start and an end
// (keyboardPhaseListener), so a start with the state `did…` is not listed.
import { readFileSync } from 'node:fs';

const [log, shown] = process.argv.slice(2).map((file) => readFileSync(file, 'utf8').split(/\r?\n/));
const keyboard = new Map(shown.filter(Boolean).map((line) => line.split(' ')));
const steps = [];
let failed = false;
for (const line of log) {
  const name = /^== (.+)/.exec(line)?.[1];
  if (name) steps.push({ name, events: [], moves: 0, focus: [], settled: '' });
  const step = steps.at(-1);
  if (/FATAL|Exception/.test(line)) failed = true;
  if (!step) continue;
  const event = /\[JS\] KB (\w+) (\w+) height=(\d+) visible=(\w+)/.exec(line);
  if (event?.[1] === 'move') step.moves++;
  else if (event && !(event[1] === 'start' && event[2].startsWith('did')))
    step.events.push(`${event[2]} ${event[3]}${event[4] === 'true' ? '' : ' (not visible)'}`);
  if (line.startsWith('page window focus=')) step.focus.push(line.slice(18));
  if (line.startsWith('settled ')) step.settled = line.slice(8);
}
console.log(
  '| Step | Keyboard on screen | Told to the page (state, height) | Moves | Window focus | At the end of the step |',
);
console.log('| --- | --- | --- | --- | --- | --- |');
for (const s of steps.filter((s) => s.name !== 'done')) {
  const on = keyboard.get(s.name)?.replace('mInputShown=', '') ?? 'unknown';
  console.log(
    `| ${s.name} | ${on} | ${s.events.join(', ') || 'nothing'} | ${s.moves} | ${s.focus.join(', ') || '-'} | ${s.settled} |`,
  );
}
if (!steps[0]?.events.length) failed = true;
if (failed) {
  console.log('\nFAIL: a crash in the log, or the first step told the page nothing. The table proves nothing.');
  process.exitCode = 1;
}
