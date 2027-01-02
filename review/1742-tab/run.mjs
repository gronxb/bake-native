// All cases at one checkout:  node run.mjs <checkout> [--no-apps]
// Exit code 1 when a case is wrong.
import { cases } from './cases.mjs';
import { runApps } from './apps.mjs';
import { coreOf, pages, tools, walk } from './lib.mjs';

const checkout = process.argv[2];
if (!checkout) throw new Error('usage: node run.mjs <checkout> [--no-apps]');
const t = await tools(checkout);
const browser = await t.playwright.chromium.launch();
let wrong = 0;
try {
  const { modal, dialog } = await pages(browser, await coreOf(t));
  for (const x of cases) {
    const judge = (await walk(dialog, true, x)).join(' ');
    if (judge !== x.dialog.join(' ')) throw new Error(`${x.name}: this browser's <dialog> gives ${judge}, not ${x.dialog.join(' ')}`);
    const got = (await walk(modal, false, x)).join(' ');
    const ok = got === x.modal.join(' ');
    wrong += !ok;
    console.log(`${ok ? 'right' : 'WRONG'}  ${x.group.padEnd(6)} ${x.name}: ${got}${ok ? '' : `, expected ${x.modal.join(' ')}`}`);
  }
  if (!process.argv.includes('--no-apps')) wrong += await runApps(t, browser);
} finally {
  await browser.close();
}
console.log(wrong ? `${wrong} wrong` : 'all right');
process.exitCode = wrong ? 1 : 0;
