// My own wrong changes. PART=k/n, run in a checkout. Prints caught / SURVIVED.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const D = 'tests/e2e/parity5/';
const M = [
  ['web.ts', 'reach is one radius', '2 * parseFloat(blur.slice(5))', 'parseFloat(blur.slice(5))'],
  ['web.ts', 'reach of the last blur', 'reach = Math.max(reach, 2 * parseFloat(blur.slice(5)))', 'reach = 2 * parseFloat(blur.slice(5))'],
  ['web.ts', 'near in one direction is enough', 'const near = (a, b) => [0, 1].every(', 'const near = (a, b) => [0, 1].some('],
  ['web.ts', 'nothing is ever near', 'a[k] - reach < b[k] + b[k + 2]', 'a[k] + 1e4 < b[k] + b[k + 2]'],
  ['web.ts', 'at the threshold counts', '> behind + PIXEL', '>= behind + PIXEL'],
  ['web.ts', 'change behind read from the letters', 'Math.abs(noText.data[c] - sharpNoText.data[c])', 'Math.abs(screen.data[c] - sharp.data[c])'],
  ['web.ts', 'no-letters capture keeps its letters', 'await look(still + off + NO_TEXT_CSS)', 'await look(still + off)'],
  ['web.ts', 'first look without still', 'const sharp: PNG = await look(still + off);', 'const sharp: PNG = await look(off);'],
  ['web.ts', 'turn without still', 'const letters = `${still}${NO_TEXT_CSS}', 'const letters = `${NO_TEXT_CSS}'],
  ['web.ts', 'drawn in red only', 'const drawn = (i) => [i, i + 1, i + 2].some(', 'const drawn = (i) => [i].some('],
  ['web.ts', 'first filter in red only', 'const anyChannel = (i) => [0, 1, 2].some(', 'const anyChannel = (i) => [0].some('],
  ['web.ts', 'a turn for each text (slower)', 'if (turn) turn.push(n);', 'if (false) turn.push(n);'],
  ['web.ts', 'only the first of a turn is marked', 'for (const n of turn) await mark(n, String(t));', 'for (const n of turn.slice(0, 1)) await mark(n, String(t));'],
  ['web.ts', 'only the first of a turn is noted', 'for (const n of turn) {\n      const blurred', 'for (const n of turn.slice(0, 1)) {\n      const blurred'],
  ['web.ts', 'no margin below', 'Math.ceil((y + n.rect[3]) * scale) + pad', 'Math.ceil((y + n.rect[3]) * scale)'],
  ['web.ts', 'no margin at the right', 'Math.ceil((x + n.rect[2]) * scale) + pad', 'Math.ceil((x + n.rect[2]) * scale)'],
  ['web.ts', 'letters before blurred', 'const found = blurred ?? pixels(n, drawn);', 'const found = pixels(n, drawn) ?? blurred;'],
  ['web.ts', 'the file of the looks stays', 'await rm(path, { force: true });', ''],
  ['web.ts', 'no name for the first layer', "first.textContent = '@layer parity5;';", ''],
  ['web.ts', 'only the first of two blurs is off', "filter.replace(/blur\\([^)]*\\)/g, 'blur(0px)')", "filter.replace(/blur\\([^)]*\\)/, 'blur(0px)')"],
  ['web.ts', 'letters drawn in black', '-webkit-text-fill-color: currentcolor !important', '-webkit-text-fill-color: black !important'],
  ['web.ts', 'letters in the no-letters colour', '-webkit-text-fill-color: currentcolor !important', '-webkit-text-fill-color: transparent !important'],
  ['web.ts', 'only the vertical scroll', 'n.rect[k] - scroll[k])', 'n.rect[k] - (k && scroll[k]))'],
  ['web.ts', 'threshold one higher', '+ PIXEL_TOLERANCES.channelThreshold', '+ PIXEL_TOLERANCES.channelThreshold + 1'],
  ['web.ts', 'noted from the letters of all', 'const differs = blurs(on, await look(letters + off));', 'const differs = blurs(on, sharp);'],
  ['web.ts', 'importance is not noted', "el.setAttribute('data-parity5-important', '');", ''],
  ['compare.ts', 'blurred one px wider', "noted('blurred')", "noted('blurred', 1)"],
  ['compare.ts', 'half the room around letters', "Math.ceil(2 * scale)", 'Math.ceil(scale)'],
  ['compare.ts', 'only the owner with letters', 'if (w.blurred || w.letters) okPx[i] = 0;', 'if (w.letters) okPx[i] = 0;'],
  ['compare.ts', 'only when every text is blurred', 'nodes.some(({ w }) => w.blurred)', 'nodes.every(({ w }) => w.blurred)'],
  ['compare.ts', 'only when the first text is blurred', 'nodes.some(({ w }) => w.blurred)', 'nodes[0]?.w.blurred'],
  ['compare.ts', 'no room at the left', 'Math.max(0, x - by)', 'Math.max(0, x)'],
  ['compare.ts', 'no room above', 'Math.max(0, y - by)', 'Math.max(0, y)'],
  ['compare.ts', 'rows and columns swapped', '[left + (i % width), top + Math.floor(i / width)]', '[left + Math.floor(i / width), top + (i % width)]'],
];
const [part, parts] = process.env.PART.split('/').map(Number), out = `${process.env.TMPDIR}/m.json`;
const run = () => { spawnSync('pnpm', ['exec', 'vitest', 'run', D + 'web.test.ts', D + 'compare.test.ts', '--reporter=json', `--outputFile=${out}`], { maxBuffer: 1e9 }); const j = JSON.parse(readFileSync(out, 'utf8')); rmSync(out); return { n: j.numTotalTests, bad: j.testResults.flatMap((t) => t.assertionResults).filter((t) => t.status === 'failed').map((t) => t.title) }; };
if (!part) { const c = run(); console.log('CLEAN', c.n, 'failed', c.bad.length, c.bad.join(' | ')); }
for (const [i, [f, name, a, b]] of M.entries()) { if (i % parts !== part) continue;
  const src = readFileSync(D + f, 'utf8'); if (src.split(a).length !== 2) { console.log('MUT', f, name, 'NOT APPLIED', src.split(a).length - 1); continue; }
  if (process.env.DRY) continue;
  try { writeFileSync(D + f, src.replace(a, () => b)); const { n, bad } = run(); console.log('MUT', bad.length ? 'caught' : 'SURVIVED', f, '|', name, `${bad.length}/${n}`, bad.slice(0, 2).join(' | ').slice(0, 160)); } finally { writeFileSync(D + f, src); } }
console.log('END', part);
