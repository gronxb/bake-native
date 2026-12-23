// #711 probe: what Chromium does with a touch. After the window, from the repository root:
//   ~/.bake-slots/slot heavy -- node <this file>                  headless, touches through CDP
//   ~/.bake-slots/slot heavy -- node <this file> --adb <serial>   Chrome on Android, touches from the system
// Only the second one can answer "a stopped fling": the suppression is off in Chromium's desktop defaults.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const { chromium, _android } = createRequire(join(process.cwd(), 'package.json'))('playwright');

const page711 = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<style>body{margin:0}button{display:block;width:100vw;border:0;font:20px sans-serif;background:#cde}
#box{height:300px;overflow-y:auto}#in{height:60000px}#out{height:120px;background:#dec}
button:active{padding-left:77px}</style>
<div id=box><button id=in>in a scroller</button></div><button id=out>outside</button>
<script>
const log = []; let t0 = 0, watch = 0;
const add = (what, el) => log.push([Math.round(performance.now() - t0), what, el?.id, el ? getComputedStyle(el).paddingLeft : '']);
for (const el of document.querySelectorAll('button'))
  for (const type of ['pointerdown','pointerup','pointercancel','click','contextmenu','focus'])
    el.addEventListener(type, () => { if (type === 'pointerdown') { t0 = performance.now(); watch = 1; } add(type, el); });
let was = '';
(function frame() {
  const now = [...document.querySelectorAll('button:active')].map((e) => e.id).join();
  if (now !== was) { add('active=' + (now || 'none')); was = now; }
  requestAnimationFrame(frame);
})();
box.addEventListener('scrollend', () => add('scrollend'));
window.take = () => ({ log: log.splice(0), y: Math.round(box.scrollTop) });
</script>`;

const server = createServer((_, res) => res.end(page711)).listen(0);
await new Promise((done) => server.once('listening', done));
const url = `http://localhost:${server.address().port}/`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const serial = process.argv.includes('--adb') ? process.argv[process.argv.indexOf('--adb') + 1] : null;

let page, close, touch;
if (serial) {
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' });
  console.log('animation scales', ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']
    .map((key) => adb('shell', 'settings', 'get', 'global', key).trim()).join(' '));
  adb('reverse', `tcp:${server.address().port}`, `tcp:${server.address().port}`);
  const device = (await _android.devices()).find((d) => d.serial() === serial);
  const context = await device.launchBrowser();
  page = await context.newPage();
  await page.goto(url);
  // One touch gives the offset between the page and the screen.
  const dpr = await page.evaluate(() => devicePixelRatio);
  await page.evaluate(() => addEventListener('pointerdown', (e) => (window.at = [e.clientX, e.clientY]), { capture: true, once: true }));
  const [w, h] = adb('shell', 'wm', 'size').trim().split(' ').at(-1).split('x').map(Number);
  adb('shell', 'input', 'tap', String(w >> 1), String(h >> 1));
  await sleep(500);
  const at = await page.evaluate(() => window.at);
  if (!at) throw new Error('the first touch did not reach the page');
  const screen = (x, y) => `${Math.round(x * dpr + (w >> 1) - at[0] * dpr)} ${Math.round(y * dpr + (h >> 1) - at[1] * dpr)}`;
  touch = {
    hold: async (x, y, ms) => adb('shell', `input swipe ${screen(x, y)} ${screen(x, y)} ${ms}`),
    drag: async (x, y, dy, ms) => adb('shell', `input swipe ${screen(x, y)} ${screen(x, y + dy)} ${ms}`),
    // One shell, so the second touch lands while the page still coasts.
    flingThenHold: async (x, y, ms) =>
      adb('shell', `input swipe ${screen(x, y + 100)} ${screen(x, y - 100)} 60; input swipe ${screen(x, y)} ${screen(x, y)} ${ms}`),
  };
  close = async () => { adb('reverse', '--remove', `tcp:${server.address().port}`); await context.close(); await device.close(); };
} else {
  const browser = await chromium.launch();
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } });
  page = await context.newPage();
  await page.goto(url);
  const cdp = await context.newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const drag = async (x, y, dy, ms) => {
    await send('touchStart', x, y);
    for (let i = 1; i <= 6; i++) { await sleep(ms / 6); await send('touchMove', x, y + (dy * i) / 6); }
    await send('touchEnd');
  };
  const hold = async (x, y, ms) => { await send('touchStart', x, y); await sleep(ms); await send('touchEnd'); };
  touch = { hold, drag, flingThenHold: async (x, y, ms) => { await drag(x, y + 100, -200, 60); await sleep(50); await hold(x, y, ms); } };
  close = () => browser.close();
}
const version = await page.evaluate(() => navigator.userAgent);
console.log(version);
await page.evaluate(() => window.take());
for (const [name, run] of [
  ['quick tap in a scroller', () => touch.hold(150, 150, 30)],
  ['hold 400 ms in a scroller', () => touch.hold(150, 150, 400)],
  ['drag in a scroller', () => touch.drag(150, 200, -100, 300)],
  ['quick tap outside', () => touch.hold(150, 360, 30)],
  ['hold 400 ms outside', () => touch.hold(150, 360, 400)],
  ['stopped fling, quick tap', () => touch.flingThenHold(150, 150, 30)],
  ['stopped fling, hold 700 ms', () => touch.flingThenHold(150, 150, 700)],
]) {
  await run();
  await sleep(600);
  const { log, y } = await page.evaluate(() => window.take());
  console.log(`\n${name} (scrollTop ${y})`);
  for (const [ms, what, id, pad] of log) console.log(`  ${String(ms).padStart(6)} ms  ${what} ${id ?? ''} ${pad ? `padding ${pad}` : ''}`);
  await sleep(2500);
}
console.log('\nA fling case counts only if its scrollend comes after the second pointerdown.');
await close();
server.close();
