// Which events end a press on the web. Usage: node probe.mjs <checkout of main with node_modules>
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
const root = process.argv[2].replaceAll('\\', '/');
const { bundle } = await import(pathToFileURL(root + '/tests/style-order/bundle.ts').href);
const { chromium, webkit } = createRequire(root + '/tests/e2e/package.json')('playwright');
const shared = `
const box = document.querySelector('#scroll');
const press = (n) => () => log.push(n);
globalThis.act = {};`;
const handlers = `onPressIn={press('onPressIn')} onPressOut={press('onPressOut')} onPress={press('onPress')}`;
const react = (dynamic) => `import { useState } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { Pressable, Text } from '@bake-native/react';
${shared}
function App() { const [mode, set] = useState('on'); act.set = (m) => flushSync(() => set(m));
  return mode === 'gone' ? null : <Pressable testID="b" disabled={mode === 'off'} ${handlers} style={${dynamic ? "({ pressed }) => { shown.pressed = pressed; return { width: 100, height: 60 }; }" : '{ width: 100, height: 60 }'}}><Text>a</Text></Pressable>; }
flushSync(() => createRoot(box.firstElementChild).render(<App/>)); globalThis.ready = true;`;
const SOURCES = {
  div: null,
  'React Pressable': ['react', react(false)],
  'React Pressable, style function': ['react', react(true)],
  'Octane Pressable, style function': ['octane', `import { createRoot, flushSync, useState } from 'octane'; import { Pressable, Text } from '@bake-native/octane';
${shared}
function App() @{ const [mode, set] = useState('on'); act.set = (m) => flushSync(() => set(m));
  @if (mode !== 'gone') { <Pressable testID="b" disabled={mode === 'off'} ${handlers} style={({ pressed }) => { shown.pressed = pressed; return { width: 100, height: 60 }; }}><Text>{'a'}</Text></Pressable> } }
flushSync(() => createRoot(box.firstElementChild).render(App, {})); globalThis.ready = true;`],
};
const codes = Object.fromEntries(await Promise.all(Object.entries(SOURCES).map(async ([n, s]) => [n, s && (await bundle(...s, {}))])));
const html = `<!doctype html><style>body{margin:0}#scroll{width:300px;height:300px;overflow:auto}#fill{height:2000px}</style>
<div id="scroll"><div></div><div id="fill"></div></div><script>
globalThis.log = []; globalThis.shown = {};
globalThis.watch = () => { const b = document.querySelector('[data-b]');
  for (const t of ['pointerdown','pointerup','pointercancel','pointerleave','pointerenter','click']) b.addEventListener(t, (e) => log.push(t));
  for (const t of ['pointerup','pointercancel']) window.addEventListener(t, (e) => { if (!b.contains(e.target)) log.push('[' + t + ' elsewhere]'); }, true); };
</script>`;
const inside = [50, 30], near = [53, 32], far = [200, 200];
const move = (p, to) => p.mouse.move(...to, { steps: 5 });
// The mouse is over the button and the log empty when a step begins.
const MOUSE = {
  'press and release inside': async (p) => { await p.mouse.down(); await p.mouse.up(); },
  'press inside, release outside': async (p) => { await p.mouse.down(); await move(p, far); await p.mouse.up(); },
  'press inside, out, back, release inside': async (p) => { await p.mouse.down(); await move(p, far); await move(p, near); await p.mouse.up(); },
  'press inside, move 30 px, release inside': async (p) => { await p.mouse.down(); await move(p, [80, 30]); await p.mouse.up(); },
  'removed during the press, then released': async (p) => { await p.mouse.down(); await p.evaluate(() => act.set('gone')); await p.mouse.up(); },
  'disabled during the press, then released': async (p) => { await p.mouse.down(); await p.evaluate(() => act.set('off')); await p.mouse.up(); },
};
const touch = (cdp, type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
const TOUCH = {
  'touch tap': async (p) => p.touchscreen.tap(...inside),
  'touch that becomes a scroll': async (p, cdp) => {
    if (!cdp) return 'NOT RUN: Playwright has no touch drag in WebKit';
    await touch(cdp, 'touchStart', [[50, 50]]);
    for (let y = 46; y >= 2; y -= 4) { await touch(cdp, 'touchMove', [[50, y]]); await p.waitForTimeout(16); }
    await touch(cdp, 'touchEnd', []);
  },
};
const rows = [];
await Promise.all(Object.entries({ Chromium: chromium, WebKit: webkit }).map(async ([engine, type]) => {
  const browser = await type.launch();
  for (const [surface, code] of Object.entries(codes))
    for (const [steps, hasTouch] of [[MOUSE, false], [TOUCH, true]])
      for (const [name, step] of Object.entries(steps)) {
        const context = await browser.newContext({ viewport: { width: 400, height: 400 }, hasTouch });
        const page = await context.newPage();
        const errors = []; page.on('pageerror', (e) => errors.push(e.message));
        await page.setContent(html);
        if (code) { await page.addScriptTag({ type: 'module', content: code }); await page.waitForFunction(() => globalThis.ready); }
        await page.evaluate((plain) => {
          const host = document.querySelector('#scroll').firstElementChild;
          if (plain) { host.innerHTML = '<div style="width:100px;height:60px">a</div>'; globalThis.act = { set: (m) => { if (m === 'gone') host.replaceChildren(); else return 'no'; } }; }
          host.firstElementChild.dataset.b = ''; watch();
        }, !code);
        if (!hasTouch) await page.mouse.move(...inside);
        await page.waitForTimeout(30);
        await page.evaluate(() => { log.length = 0; });
        const cdp = hasTouch && engine === 'Chromium' ? await context.newCDPSession(page) : null;
        let events = surface === 'div' && name.startsWith('disabled') ? 'a div cannot be disabled' : await step(page, cdp);
        await page.waitForTimeout(150);
        const end = await page.evaluate(() => ({ log, pressed: shown.pressed, scrolled: document.querySelector('#scroll').scrollTop }));
        rows.push({ engine, name, surface, events: events ?? end.log.join(' '), pressed: end.pressed, scrolled: end.scrolled, errors });
        await context.close();
      }
  rows.push({ engine, name: 'version', surface: '', events: browser.version() });
  await browser.close();
}));
for (const engine of ['Chromium', 'WebKit']) {
  console.log('\n## ' + engine);
  for (const name of [...new Set(rows.map((r) => r.name))]) {
    console.log('\n' + name);
    for (const r of rows.filter((r) => r.engine === engine && r.name === name))
      console.log('  ' + r.surface.padEnd(34) + r.events + (r.scrolled ? '  {scrolled ' + r.scrolled + '}' : '') + (r.pressed === undefined ? '' : '  {pressed ' + r.pressed + '}') + (r.errors?.length ? '  ERRORS ' + r.errors : ''));
  }
}
writeFileSync(new URL('result.json', import.meta.url), JSON.stringify(rows, null, 1));
