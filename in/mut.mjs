// My own wrong changes. PART=k/n, run in a checkout. Prints caught / SURVIVED.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const D = 'tests/e2e/parity5/';
const M = [
  ['web.ts', 'reach is one radius', '2 * parseFloat(blur.slice(5))', 'parseFloat(blur.slice(5))'],
  ['web.ts', 'reach of the last blur', 'reach = Math.max(reach, 2 * parseFloat(blur.slice(5)))', 'reach = 2 * parseFloat(blur.slice(5))'],
  ['web.ts', 'drawn in red only', 'const drawn = (i) => [i, i + 1, i + 2].some(', 'const drawn = (i) => [i].some('],
  ['web.ts', 'only the first of two blurs is off', "filter.replace(/blur\\([^)]*\\)/g, 'blur(0px)')", "filter.replace(/blur\\([^)]*\\)/, 'blur(0px)')"],
  ['web.ts', 'only the vertical scroll', 'n.rect[k] - scroll[k])', 'n.rect[k] - (k && scroll[k]))'],
  ['web.ts', 'noted from the letters of all', 'const unblurred = await look(letters + off);', 'const unblurred = sharp;'],
  ['compare.ts', 'only the owner with letters', 'if (w.blurred || w.letters) okPx[i] = 0;', 'if (w.letters) okPx[i] = 0;'],
  ['compare.ts', 'only when every text is blurred', 'web.nodes.some((w) => w.blurred)', 'web.nodes.every((w) => w.blurred)'],
  ['compare.ts', 'only when the first text is blurred', 'web.nodes.some((w) => w.blurred)', 'web.nodes[0]?.blurred'],
  ['compare.ts', 'no room at the left', 'Math.max(0, x - by)', 'Math.max(0, x)'],
  ['compare.ts', 'no room above', 'Math.max(0, y - by)', 'Math.max(0, y)'],
  ['compare.ts', 'rows and columns swapped', '[left + (i % width), top + Math.floor(i / width)]', '[left + Math.floor(i / width), top + (i % width)]'],
  ['web.ts', 'a blurred text keeps all its letters', 'some(blurred) ? clear : drawn', 'drawn'],
  ['web.ts', 'a blurred text has no letters', 'n.letters = packed(', 'else n.letters = packed('],
  ['web.ts', 'letters of a blurred text: the large threshold', 'blurs(on, unblurred, 1)', 'blurs(on, unblurred)'],
  ['web.ts', 'letters right up to the blur', 'const room = Math.ceil(LETTER_ROOM * scale);', 'const room = 0;'],
  ['web.ts', 'room without the scale', 'const room = Math.ceil(LETTER_ROOM * scale);', 'const room = LETTER_ROOM;'],
  ['web.ts', 'empty letters are not noted', 'n.letters = packed(pixels(n, some(blurred) ? clear : drawn));', 'const l = pixels(n, some(blurred) ? clear : drawn); if (some(l)) n.letters = packed(l);'],
  ['web.ts', 'clear also where nothing is drawn', 'if (!drawn(i)) return false;', ''],
  ['web.ts', 'column of the byte, not of the pixel', '[(i / 4) % width, Math.floor(i / 4 / width)]', '[i % width, Math.floor(i / 4 / width)]'],
  ['web.ts', 'room only above', 'py <= Math.min(height - 1, y + room)', 'py <= y'],
  ['web.ts', 'room only at the left', 'px <= Math.min(width - 1, x + room)', 'px <= x'],
  ['web.ts', 'room not below', 'let py = Math.max(0, y - room)', 'let py = y'],
  ['web.ts', 'room not at the left', 'let px = Math.max(0, x - room)', 'let px = x'],
  ['web.ts', 'blurred from one level on', 'threshold: number = PIXEL_TOLERANCES.channelThreshold', 'threshold: number = 1'],
  ['web.ts', 'blurredText is not read', "o.blurredText !== false && ", ''],
  ['web.ts', 'the style attribute does not come back', "el.setAttribute('style', el.getAttribute('data-parity5-important'));", ''],
  ['web.ts', 'the style is saved too late', "        el.setAttribute('data-parity5-important', el.getAttribute('style'));\n        (el as HTMLElement).style.setProperty('backdrop-filter', filter);", "        (el as HTMLElement).style.setProperty('backdrop-filter', filter);\n        el.setAttribute('data-parity5-important', el.getAttribute('style'));"],
  ['web.ts', 'no touch for phones', 'hasTouch: isMobile(o.target)', 'hasTouch: false'],
  ['cell.ts', 'the WebView notes blurred texts', 'blurredText: false,', ''],
  ['compare.ts', 'marks only of judged texts', 'for (const w of web.nodes) {\n      if (!w[key]) continue;', 'for (const { w } of nodes) {\n      if (!w[key]) continue;'],
  ['compare.ts', 'blurred only when a judged text is', 'web.nodes.some((w) => w.blurred)', 'nodes.some(({ w }) => w.blurred)'],
  ['compare.ts', 'room of 1', 'LETTER_ROOM = 2', 'LETTER_ROOM = 1'],
  ['compare.ts', 'room of 3', 'LETTER_ROOM = 2', 'LETTER_ROOM = 3'],
];
const [part, parts] = process.env.PART.split('/').map(Number), out = `${process.env.TMPDIR}/m.json`;
const run = () => { spawnSync('pnpm', ['exec', 'vitest', 'run', D + 'web.test.ts', D + 'compare.test.ts', '--reporter=json', `--outputFile=${out}`], { maxBuffer: 1e9 }); const j = JSON.parse(readFileSync(out, 'utf8')); rmSync(out); return { n: j.numTotalTests, bad: j.testResults.flatMap((t) => t.assertionResults).filter((t) => t.status === 'failed').map((t) => t.title) }; };
if (!part) { const c = run(); console.log('CLEAN', c.n, 'failed', c.bad.length, c.bad.join(' | ')); }
for (const [i, [f, name, a, b]] of M.entries()) { if (i % parts !== part) continue;
  const src = readFileSync(D + f, 'utf8'); if (src.split(a).length !== 2) { console.log('MUT', f, name, 'NOT APPLIED', src.split(a).length - 1); continue; }
  if (process.env.DRY) continue;
  try { writeFileSync(D + f, src.replace(a, () => b)); const { n, bad } = run(); console.log('MUT', bad.length ? 'caught' : 'SURVIVED', f, '|', name, `${bad.length}/${n}`, bad.slice(0, 2).join(' | ').slice(0, 160)); } finally { writeFileSync(D + f, src); } }
console.log('END', part);
