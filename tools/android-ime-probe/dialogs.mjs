// dialogs.mjs <log>: one row per step of dialogs.sh. Times are ms from the start of the step.
import { readFileSync } from 'node:fs';

const steps = [];
const lines = readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
for (const line of lines) {
  const name = /^== (.+)/.exec(line)?.[1];
  if (name) steps.push({ name, told: [], drawn: [], animation: [], focus: [], settled: '' });
  const step = steps.at(-1);
  const [, ms, kind, value] = /^(\d+) (told|drawn|animation|focus) (.+)$/.exec(line) ?? [];
  if (step && ms) step[kind].push(`${value} at ${ms} ms`);
  if (step && line.startsWith('settled ')) step.settled = line.slice(8);
}
const row = (cells) => console.log(`| ${cells.join(' | ')} |`);
row([
  'Step',
  'Keyboard height the page is told',
  'Of these, drawn',
  'Animation',
  'Window focus',
  'At the end of the step',
]);
row(Array(6).fill('---'));
for (const s of steps.filter((s) => s.name !== 'done')) {
  row([s.name, ...['told', 'drawn', 'animation', 'focus'].map((kind) => s[kind].join(', ') || '-'), s.settled]);
}
if (steps.at(-1)?.name !== 'done' || !steps[0].told.length || lines.some((line) => /FATAL|Exception/.test(line))) {
  console.log(
    '\nFAIL: it did not reach the end, the first step told the page nothing, or it crashed. The table proves nothing.',
  );
  process.exitCode = 1;
}
