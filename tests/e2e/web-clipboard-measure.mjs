// Measurement, never merged: does Chromium reach the clipboard of the computer? Hosted runners only.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
  throw new Error('overwrites the clipboard of the computer; runs on a GitHub-hosted runner only');

const mac = process.platform === 'darwin';
const ps = (command, env) =>
  execFileSync('powershell', ['-NoProfile', '-STA', '-Command', command], { encoding: 'utf8', env: { ...process.env, ...env } });
const put = (text) =>
  mac ? execFileSync('pbcopy', { input: text }) : ps('Set-Clipboard -Value $env:CLIP_TEXT', { CLIP_TEXT: text });
const get = () => (mac ? execFileSync('pbpaste', { encoding: 'utf8' }) : ps('Get-Clipboard -Raw')).trim();

const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title>'));
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://localhost:${server.address().port}`;
const ways = {
  writeText: (text) => navigator.clipboard.writeText(text),
  execCommand: (text) => {
    const area = document.body.appendChild(document.createElement('textarea'));
    area.value = text;
    area.select();
    if (!document.execCommand('copy')) throw new Error('execCommand returned false');
  },
};

let failed = false;
for (const headless of [true, false]) {
  const mode = headless ? 'headless' : 'headed (control)';
  let browser;
  try {
    browser = await chromium.launch({ headless });
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    await page.goto(origin);
    await page.bringToFront();
    for (const [way, write] of Object.entries(ways)) {
      const before = `runner ${mode} ${way}`;
      const text = `page ${mode} ${way}`;
      put(before);
      if (get() !== before) throw new Error('the runner has no clipboard that keeps a text');
      const seen = await page.evaluate(() => navigator.clipboard.readText());
      // A click first: execCommand needs one.
      await page.mouse.click(5, 5);
      await page.evaluate(write, text);
      const own = await page.evaluate(() => navigator.clipboard.readText());
      if (own !== text) throw new Error(`the page did not write: ${JSON.stringify(own)}`);
      const after = get();
      const write_ = after === text ? 'REACHES the computer' : after === before ? 'stays in the browser' : `unclear: ${after}`;
      console.log(`RESULT ${process.platform} ${browser.version()} ${mode} ${way}: write ${write_}; read ${seen === before ? 'SEES the computer' : 'sees only the browser'}`);
    }
  } catch (error) {
    failed = true;
    console.log(`RESULT ${process.platform} ${mode}: not measured: ${error.message.split('\n')[0]}`);
  } finally {
    await browser?.close();
  }
}
server.close();
process.exitCode = failed ? 1 : 0;
