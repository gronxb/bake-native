// What Chromium sends for a ctrl+click, and how core's web-press.js ends the press. Headless, writes nothing.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(repo, 'tests/e2e/package.json'))('playwright');
const plain = (file) =>
  readFileSync(join(repo, 'packages/core/src', file), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
await page.setContent('<style>body{margin:0}</style><button id="b" style="width:200px;height:80px">x</button>');
await page.addScriptTag({
  content: `${plain('inner-button.js')}\n${plain('web-press.js')}
  globalThis.sent = []; globalThis.app = [];
  const b = document.getElementById('b');
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu', 'click', 'blur'])
    addEventListener(type, (e) => sent.push(type + (e.button === undefined ? '' : ':' + e.button) + (e.ctrlKey ? ':ctrl' : '')), true);
  b.addEventListener('pointerdown', (e) => { if (!beginsPress(e)) return; app.push('in'); holdWebPress(e, () => app.push('out')); });
  b.addEventListener('click', () => app.push('press'));`,
});
const report = async (what) => {
  await page.waitForTimeout(200);
  const [sent, app] = await page.evaluate(() => [globalThis.sent.splice(0), globalThis.app.splice(0)]);
  console.log(`${what} | sent: ${sent.join(' ') || '-'} | app: ${app.join(' ') || '-'}`);
};
console.log(process.platform, browser.version());
await page.mouse.move(100, 40);
await page.mouse.click(100, 40);
await report('click');
await page.keyboard.down('Control');
await page.mouse.click(100, 40);
await page.keyboard.up('Control');
await report('ctrl+click');
await page.mouse.click(100, 40);
await report('click after it');
await browser.close();
