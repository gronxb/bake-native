// Whether a finger that drags up from the open toast scrolls the page in Chromium.
// node tests/e2e/platform/react-shadcn-base/toast-touch.mjs <folder with playwright-core> <chrome-headless-shell>
//
// The box and the drag are those of the Studio kit on Android 9 (1080 px wide, 2.625 px to a CSS px):
// the toast is at (16, 782) to (395, 850), the finger goes from (206, 798) up by 90.
// The listeners are those of @base-ui/react 1.9.0, toast/root/ToastRoot.js: `pointerdown` sets the active
// pointer and captures it (230-275), `pointermove` calls preventDefault (282), and a `touchmove` listener
// that is not passive calls preventDefault while a pointer is active (396-407). It sets no touch-action.
import { createRequire } from 'node:module';

const [folder, executablePath] = process.argv.slice(2);
const { chromium } = createRequire(`${folder}/`)('playwright-core');
const browser = await chromium.launch({ executablePath });
const context = await browser.newContext({ viewport: { width: 411, height: 866 }, hasTouch: true, isMobile: true });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
console.log('Chromium', browser.version());

const onToast = { x: 206, y: 798 };
const free = { x: 27, y: 419 };
const cases = [
  { name: 'free place, toast as in the library', from: free, pointer: true, touchmove: true },
  { name: 'toast as in the library', from: onToast, pointer: true, touchmove: true },
  { name: 'toast without the touchmove listener', from: onToast, pointer: true, touchmove: false },
  { name: 'fixed box without any listener', from: onToast, pointer: false, touchmove: false },
  { name: 'fixed box, touch-action: pan-y', from: onToast, pointer: false, touchmove: false, action: 'pan-y' },
  { name: 'fixed box, touch-action: none', from: onToast, pointer: false, touchmove: false, action: 'none' },
];

for (const { name, from, pointer, touchmove, action = 'auto' } of cases) {
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width">
    <style>
      body { margin: 0; height: 3000px }
      #viewport { position: fixed; left: 16px; right: 16px; bottom: 16px; pointer-events: none }
      #toast { position: absolute; right: 0; bottom: 0; width: 100%; height: 68px; background: silver;
        pointer-events: auto; user-select: none; touch-action: ${action} }
    </style>
    <div id="viewport"><div id="toast">Brief saved</div></div>`);
  await page.evaluate(
    ({ pointer, touchmove }) => {
      window.scrollTo(0, 0);
      const toast = document.querySelector('#toast');
      const seen = (window.seen = { touchmove: 0, prevented: 0, pointercancel: 0 });
      let active = null;
      document.addEventListener('pointercancel', () => {
        seen.pointercancel += 1;
        active = null;
      });
      document.addEventListener('pointerup', () => (active = null));
      if (pointer) {
        toast.addEventListener('pointerdown', (event) => {
          active = event.pointerId;
          toast.setPointerCapture(event.pointerId);
        });
        toast.addEventListener('pointermove', (event) => {
          if (event.pointerId === active) event.preventDefault();
        });
      }
      if (touchmove) {
        toast.addEventListener(
          'touchmove',
          (event) => {
            if (active === null) return;
            seen.touchmove += 1;
            event.preventDefault();
            if (event.defaultPrevented) seen.prevented += 1;
          },
          { passive: false },
        );
      }
    },
    { pointer, touchmove },
  );
  const target = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).id || 'page', from);
  const steps = 20;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= steps; i += 1) {
    await page.waitForTimeout(350 / steps);
    const at = { x: from.x, y: from.y - (90 * i) / steps };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1000);
  const result = await page.evaluate(() => ({ scrolled: Math.round(window.scrollY), ...window.seen }));
  console.log(JSON.stringify({ name, target, ...result }));
}
await browser.close();
