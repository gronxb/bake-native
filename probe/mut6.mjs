// Each change must make a test fail. PART=k/n: every n-th mutant, in the checkout given by cwd.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const D = 'tests/e2e/parity5/', BOXES = "for (const box of ['', '::before', '::after', '::backdrop'])";
const W = [
  ['NEW fill color ignored', "...(n.textFill ? ", "...(false ? "],
  ['NEW shadow ignored', "...(n.textShadow ? ", "...(false ? "],
  ['NEW shadow not noted', "if (cs.textShadow !== 'none') n.textShadow = cs.textShadow;", ""],
  ['NEW letters without the reach of their shadow', "      if (n.textShadow)\n", "      if (false)\n"],
  ['NEW reach of a shadow without its offset across', "left: q.left + +x - +blur,", "left: q.left - +blur,"],
  ['NEW reach of a shadow without its offset down', "top: q.top + +y - +blur,", "top: q.top - +blur,"],
  ['NEW reach of a shadow without its blur', "([\\d.]+)px/g))", "([\\d.]+)px/g).map((q) => [q[0], q[1], q[2], '0']))"],
  ['NEW one name for the texts of all turns', "await mark(n, `${t} ${t}-${k}`)", "await mark(n, `${t} 0-${k}`)"],
  ['NEW a clear fill color counts', " && !hex(textFill).endsWith('00')", ''],
  ['NEW letters only in the box of the element', 'n.lettersRect ?? n.rect', 'n.rect'],
  ['NEW letters to the left of the element ignored', 'Math.min(r.left, ...around.map((q) => q.left))', 'r.left'],
  ['NEW letters to the right ignored', 'Math.max(r.right, ...around.map((q) => q.right))', 'r.right'],
  ['NEW letters below ignored', 'Math.max(r.bottom, ...around.map((q) => q.bottom))', 'r.bottom'],
  ['NEW generated text only in the box', 'if (n.otherLetters)\n', 'if (false)\n'],
  ['NEW turns by the boxes', '!near(areaOf(o), areaOf(n))', '!near(o.rect, n.rect)'],
  ['NEW letters above ignored', 'Math.min(r.top, ...around.map((q) => q.top))', 'r.top'],
  ['NEW letters of fields ignored', "if (/^(input|textarea|select)$/.test(tag)) n.otherLetters = true;", ''],
  ['NEW a select ignored', '(input|textarea|select)$/.test(tag)) n.other', '(input|textarea)$/.test(tag)) n.other'],
  ['NEW generated text ignored', "        n.otherLetters = true;\n        if (hex", "        if (hex"],
  ['NEW placeholders stay hidden', '[still, NO_INK_CSS,', '[still, NO_TEXT_CSS,'],
  ['no ::after', BOXES, "for (const box of ['', '::before', '::backdrop'])"],
  ['no ::before', BOXES, "for (const box of ['', '::after', '::backdrop'])"],
  ['no ::backdrop', BOXES, "for (const box of ['', '::before', '::after'])"],
  ['no element', BOXES, "for (const box of ['::before', '::after', '::backdrop'])"],
  ['one mark for all boxes', "String(still.length)", "'0'"],
  ['other filters dropped in the off sheet', "${filter.replace(/blur\\([^)]*\\)/g, 'blur(0px)')}", 'blur(0px)'],
  ['none instead of blur(0px)', "${filter.replace(/blur\\([^)]*\\)/g, 'blur(0px)')}", 'none'],
  ['blur(0px) counts (only slower)', '(?!0px\\))', ''],
  ['reach 0', '2 * parseFloat(blur.slice(5))', '0'],
  ['all texts in one turn', '!near(areaOf(o), areaOf(n))', 'true'],
  ['only the first turn', 'of turns.entries()', 'of [...turns.entries()].slice(0, 1)'],
  ['noted without a turn of their own', 'const changed = blurs(on, unblurred);', 'const changed = blurs(screen, sharp);'],
  ['first filter names no text', 'texts = texts.filter((n) => some(pixels(n, blurs(screen, sharp))));', 'texts = [];'],
  ['every noted text counts as blurred', 'n.letters = packed(', 'n.blurred = packed('],
  ['letters not noted', 'n.letters = packed(pixels(n, some(blurred) ? clear : drawn));', ''],
  ['letters as large as the text', 'some(blurred) ? clear : drawn', 'some(blurred) ? clear : () => true'],
  ['no bound by the change behind', '> behind + PIXEL_TOLERANCES.channelThreshold', '> PIXEL_TOLERANCES.channelThreshold'],
  ['threshold 0', 'behind + PIXEL_TOLERANCES.channelThreshold', 'behind + 0'],
  ['threshold 200', 'behind + PIXEL_TOLERANCES.channelThreshold', 'behind + 200'],
  ['pixels without the scroll', 'rect[k] - scroll[k])', 'rect[k])'],
  ['own text beside elements ignored', '(n.text || n.ownText || n.otherLetters) && some', '(n.text || n.otherLetters) && some'],
  ['only the red channel', '[i, i + 1, i + 2].some((c) => {', '[i].some((c) => {'],
  ['transitions stay', 'transition: none !important; ', ''],
  ['still does not hold the blur', ' backdrop-filter: ${filter} !important; }`);\n      off', ' }`);\n      off'],
  ['no margin around a text', 'const pad = Math.ceil(scale);', 'const pad = 0;'],
  ['a margin in CSS px', 'const pad = Math.ceil(scale);', 'const pad = Math.floor(scale);'],
  ['a partly blurred text has no letters', 'pixels(n, some(blurred) ? clear : drawn)', 'pixels(n, some(blurred) ? () => false : drawn)'],
  ['all letters of a partly blurred text', 'pixels(n, some(blurred) ? clear : drawn)', 'pixels(n, drawn)'],
  ['no distance from the blurred pixels', 'const room = Math.ceil(LETTER_ROOM * scale);', 'const room = 0;'],
  ['half the distance from the blurred pixels', 'const room = Math.ceil(LETTER_ROOM * scale);', 'const room = 1;'],
  ['marks stay in the page', 'el.removeAttribute(name)', 'void el'],
  ['the layer stays in the page', "document.querySelector('[data-parity5-layer]').remove();", ''],
  ['the importance does not come back', "el.setAttribute('style', el.getAttribute('data-parity5-important'))", 'void el'],
  ['the importance of a style attribute stays', "(el as HTMLElement).style.setProperty('backdrop-filter', filter);", ''],
  ['no layer first', 'document.documentElement.prepend(first);', 'document.documentElement.append(first);'],
  ['sheets outside the layer', "`@layer parity5 { ${rules.join('\\n')} }`", "rules.join('\\n')"],
  ['the whole box of the changed pixels', '+differs((py * width + px) * 4)', '1'],
  ['the box starts at its text', "return [x0, y0, x1", "return [x0 + 1, y0, x1"],
  ['the box one row lower', "return [x0, y0, x1", "return [x0, y0 + 1, x1"],
  ['no ::before in a turn', "const at = ['', '::before', '::after']", "const at = ['', '::after']"],
  ['no ::after in a turn', "const at = ['', '::before', '::after']", "const at = ['', '::before']"],
  ['filters behind the blur dropped', "${filter.replace(/blur\\([^)]*\\)/g, 'blur(0px)')}", "${filter.replace(/blur\\([^)]*\\).*/g, 'blur(0px)')}"],
  ['a text that draws nothing keeps the allowance', 'n.letters = packed(pixels(n, some(blurred) ? clear : drawn));', 'const own = pixels(n, some(blurred) ? clear : drawn); if (some(own)) n.letters = packed(own);'],
  ['captures for a page that no host is compared with', 'o.blurredText !== false && ', ''],
  ['the computed value comes back, not the text', "el.setAttribute('style', el.getAttribute('data-parity5-important'))", "(el as HTMLElement).style.setProperty('backdrop-filter', (el as HTMLElement).style.backdropFilter, 'important')"],
  ['NEW only the vertical scroll', 'rect[k] - scroll[k])', 'rect[k] - (k ? scroll[k] : 0))'],
  ['NEW letters in the red channel only', '[i, i + 1, i + 2].some((c) => on.data[c] !== noText.data[c])', '[i].some((c) => on.data[c] !== noText.data[c])'],
  ['NEW only the first blur of a filter', "filter.replace(/blur\\([^)]*\\)/g", "filter.replace(/blur\\([^)]*\\)/"],
  ['NEW half the reach', '2 * parseFloat(blur', '1 * parseFloat(blur'],
  ['NEW the reach of the last blur', 'reach = Math.max(reach, 2 * parseFloat(blur.slice(5)))', 'reach = 2 * parseFloat(blur.slice(5))'],
].map((m) => ['web.ts', ...m]);
const C = [
  ['nothing taken away', 'if (w.blurred || w.letters) okPx[i] = 0;', ''],
  ['texts far from any blur too', 'if (w.blurred || w.letters) okPx[i] = 0;', 'okPx[i] = 0;'],
  ['only the own pixels', 'if (w.blurred || w.letters) okPx[i] = 0;', 'if (w.blurred) okPx[i] = 0;'],
  ['the letters on the box are not kept', ' || over[i]) continue;', ') continue;'],
  ['no room around the letters', "noted('letters', Math.ceil(LETTER_ROOM * scale))", "noted('letters')"],
  ['too much room around the letters', "Math.ceil(LETTER_ROOM * scale)", "Math.ceil(LETTER_ROOM * scale) + 1"],
  ['room without the scale', "Math.ceil(LETTER_ROOM * scale)", "2"],
  ['the whole blurred text', '!blurred[i] || ', ''],
  ['each pixel of the box', 'if (!set) continue;', ''],
  ['only the first text', "for (const w of web.nodes) {\n      if (!w[key]) continue;", "for (const w of web.nodes.filter((n) => n[key]).slice(0, 1)) {"],
  ['only the last text', "for (const w of web.nodes) {\n      if (!w[key]) continue;", "for (const w of web.nodes.filter((n) => n[key]).slice(-1)) {"],
  ['left forgotten', 'left + (i % width)', 'i % width'],
  ['top forgotten', 'top + Math.floor(i / width)', 'Math.floor(i / width)'],
  ['one column less', 'Math.min(W, x + by + 1)', 'Math.min(W, x + by)'],
  ['one row less', 'py <= Math.min(H - 1, y + by)', 'py < Math.min(H - 1, y + by)'],
  ['the text is not judged', "  if (web.nodes.some((w) => w.blurred)) {\n", "  if (web.nodes.some((w) => w.blurred)) {\n    for (let f = failures.length - 1; f >= 0; f--) if (nodes.some((n) => n.w.blurred && n.w.path === failures[f].path)) failures.splice(f, 1);\n"],
  ['only texts that are judged', 'for (const w of web.nodes) {\n      if (!w[key]) continue;', 'for (const { w } of nodes) {\n      if (!w[key]) continue;'],
].map((m) => ['compare.ts', ...m]);
const [part, parts] = process.env.PART.split('/').map(Number);
const out = `${process.env.TMPDIR}/m${part}.json`;
const run = () => {
  spawnSync('pnpm', ['exec', 'vitest', 'run', D + 'web.test.ts', D + 'compare.test.ts', '--bail=1', '--reporter=json', `--outputFile=${out}`], { encoding: 'utf8', maxBuffer: 1e9 });
  const j = JSON.parse(readFileSync(out, 'utf8')); rmSync(out);
  return { total: j.numTotalTests, failed: j.testResults.flatMap((t) => t.assertionResults).filter((t) => t.status === 'failed').map((t) => t.title) };
};
if (part === 0 && !process.env.DRY) { const c = run(); console.log('CLEAN', c.total, 'failed', c.failed.length, c.failed.join(' | ')); }
for (const [i, [file, name, a, b]] of [...W, ...C].entries()) {
  if (i % parts !== part || (process.env.ONLY && !process.env.ONLY.split('|').some((o) => name.includes(o)))) continue;
  const src = readFileSync(D + file, 'utf8');
  if (src.split(a).length !== 2) { console.log('MUTANT', file, name, 'NOT APPLIED', src.split(a).length - 1); continue; }
  if (process.env.DRY) { console.log('ok', name); continue; }
  let t = src.replace(a, () => b);
  try { writeFileSync(D + file, t); const { total, failed } = run(); console.log('MUTANT', file, name, failed.length ? 'caught' : 'SURVIVED', `${failed.length}/${total}`, failed.slice(0, 2).join(' | ')); } finally { writeFileSync(D + file, src); }
}
