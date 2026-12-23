// #747, PR B: where do Up and Down (without Shift) put the caret when text is selected?
// Real keys in a real Chromium. The predictions below were written before any run.
//   node mac-rule.mjs [folder of playwright-core]
// Mac rule:     Up starts on the line of the selection's start, Down on the line of its end.
// Other rule:   both start on the line of the end that moved last (the focus).
// Both rules:   the column is that of the end that moved last.
import { createRequire } from 'node:module';
import { platform, release } from 'node:os';
import { pathToFileURL } from 'node:url';
const at = process.argv[2];
const { chromium } = at
  ? createRequire(pathToFileURL(at + '/package.json'))(at)
  : createRequire(import.meta.url)('playwright-core');

const row = 'abcdefghij';
// [from, to] of the selection; per direction [Up on the Mac, Down on the Mac, Up elsewhere, Down elsewhere].
const cases = [
  { name: 'same line', text: [row, row, row, row].join('\n'), from: 13, to: 17,
    forward: [6, 28, 6, 28], backward: [2, 24, 2, 24] },
  { name: 'across a short line', text: [row, row, 'ab', row, row].join('\n'), from: 15, to: 32,
    forward: [7, 43, 24, 43], backward: [4, 40, 4, 24] },
  // One paragraph without a line feed; the box is 10.5 characters wide, so it wraps after every 10.
  { name: 'wrapped lines', text: '0123456789'.repeat(4), from: 13, to: 26,
    forward: [6, 36, 16, 36], backward: [3, 33, 3, 23] },
];
const mac = platform() === 'darwin';
const browser = await chromium.launch({ channel: 'chromium' });
console.log(`Chromium ${browser.version()} on ${platform()} ${release()}`);
const page = await browser.newPage();
await page.setContent(`<textarea style="font:16px monospace;width:10.5ch;height:200px;padding:0;border:0;overflow:hidden;resize:none"></textarea>`);
const field = page.locator('textarea');
const caret = () => field.evaluate((e) => [e.selectionStart, e.selectionEnd, e.selectionDirection]);
const put = async (text, offset) => {
  await field.fill(text);
  await field.focus();
  await field.evaluate((e, n) => e.setSelectionRange(n, n), offset);
};
const wrong = [];
// The box must wrap as the predictions assume: without a selection, one line is 10 characters.
await put(cases[2].text, 3);
for (const stop of [13, 23, 33]) {
  await page.keyboard.press('ArrowDown');
  const [start, end] = await caret();
  if (start !== stop || end !== stop) throw new Error(`the box does not wrap after 10: ${start}..${end}, not ${stop}`);
}
for (const c of cases)
  for (const direction of ['forward', 'backward'])
    for (const [i, key] of ['ArrowUp', 'ArrowDown'].entries()) {
      const got = [];
      for (let run = 0; run < 3; run++) {
        await put(c.text, direction === 'forward' ? c.from : c.to);
        // Only sideways keys, so that no earlier Up or Down leaves a column behind.
        for (let n = c.from; n < c.to; n++)
          await page.keyboard.press(direction === 'forward' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
        const made = await caret();
        if (made.join() !== [c.from, c.to, direction].join()) throw new Error(`${c.name}: selected ${made}`);
        await page.keyboard.press(key);
        const [start, end] = await caret();
        got.push(start === end ? start : `${start}..${end}`);
      }
      const expected = c[direction][mac ? i : i + 2];
      const ok = got.every((x) => x === expected);
      if (!ok) wrong.push(`${c.name} ${direction} ${key}`);
      console.log(`${ok ? 'as predicted' : 'DIFFERENT   '} | ${c.name} ${c.from}-${c.to} | ${direction} | ${key} | predicted ${expected} | got ${got.join(', ')}`);
    }
await browser.close();
console.log(wrong.length === 0 ? 'all 12 as predicted' : `${wrong.length} of 12 differ: ${wrong.join('; ')}`);
process.exitCode = wrong.length === 0 ? 0 : 1;
