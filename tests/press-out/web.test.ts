// How a press ends on the web, in Chromium: every onPressIn gets one onPressOut, whatever ends the press.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../style-order/bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const read = (path: string) => readFileSync(join(import.meta.dirname, '../../packages', path), 'utf8');

// The first screen, and one without the button.
const SCREEN = `p.gone ? <Text>Gone</Text> : <View><Pressable testID="button" disabled={p.off} style={{ width: 200, height: 80, touchAction: p.still ? "none" : undefined }}
    onPointerUp={(event) => { log('up'); if (p.stops) event.stopPropagation(); }}
    onPressIn={() => log('in')} onPressOut={(event) => { log('out'); if (p.throws) throw new Error('out'); p.seen?.(event); }}
    onPress={() => log('press')}>
    <Text>Press</Text>
  </Pressable>{p.plain && <Pressable style={{ width: 200, height: 80 }} onPress={() => log('press')} {...(p.starts ? { onPressIn: () => log('in') } : {})} {...(p.late ? { onPressOut: () => log('out') } : {})}><Text>Plain</Text></Pressable>}
  {p.pull && <ScrollView refreshing={false} onRefresh={() => log('refresh')} style={{ position: 'absolute', top: 200, width: 200, height: 200 }}>
    <Pressable style={{ width: 200, height: 80, flexShrink: 0 }} onPressIn={() => log('in')} onPressOut={() => log('out')} onPress={() => log('press')}><Text>Row</Text></Pressable>
    <View style={{ height: 600 }}/>
  </ScrollView>}<View style={{ height: 3000 }}/></View>`;
const LOG = 'const log = (name) => globalThis.log?.push(name);';
const SOURCES = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { Pressable, ScrollView, Text, View } from '@bake-native/react'; ${LOG}
const App = (p) => { return ${SCREEN}; };
globalThis.mount = (box, props) => { const root = createRoot(box); const render = (next) => flushSync(() => root.render(<App {...next}/>)); render(props); return render; };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { Pressable, ScrollView, Text, View } from '@bake-native/octane'; ${LOG}
function App(p) @{ @if (p.gone) { <Text>Gone</Text> } @else { ${SCREEN.slice(SCREEN.indexOf('<View>'))} } }
globalThis.mount = (box, props) => { const root = createRoot(box); const render = (next) => flushSync(() => root.render(App, next)); render(props); return render; };`,
};

let browser: any;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  describe(name, () => {
    let client: string;
    let page: any;
    let cdp: any;
    beforeAll(async () => {
      client = await bundle(name, SOURCES[name], { dev: true });
      page = await browser.newPage({ hasTouch: true, viewport: { width: 400, height: 600 } });
      cdp = await page.context().newCDPSession(page);
    });

    async function show(props = {}, script = client) {
      const css = read('core/src/controls.css') + read(name + '/src/primitives.css');
      // A new document each time: Chromium sends no pointerout for a button that setContent put under a resting mouse.
      await page.mouse.up();
      await page.goto('about:blank');
      await page.setContent(`<style>body { margin: 0 } ${css}</style><div id="box"></div>`);
      await page.evaluate(() => delete (globalThis as any).mount);
      await page.addScriptTag({ type: 'module', content: script });
      await page.waitForFunction(() => (globalThis as any).mount);
      await page.evaluate((props: object) => {
        const g = globalThis as any;
        g.log = [];
        // The listeners on the window that a press adds, and takes away with its signal.
        g.listeners = 0;
        const add = EventTarget.prototype.addEventListener;
        g.addEventListener = function (type: string, listener: any, options: any) {
          if (options?.signal) {
            g.listeners += 1;
            options.signal.addEventListener('abort', () => (g.listeners -= 1));
          }
          return add.call(this, type, listener, options);
        };
        g.heard = [];
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click'])
          addEventListener(type, (event: any) => g.heard.push(`${type}:${event.pointerId}:${event.isPrimary}`), true);
        g.render = g.mount(document.getElementById('box'), props);
      }, props);
    }
    const touch = (type: string, ...at: number[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.length ? [{ x: at[0], y: at[1] }] : [] });
    /** What the app heard. Prints what the browser sent too, for the table. */
    async function heard(what: string) {
      await page.waitForTimeout(100);
      const [log, sent] = await page.evaluate(() => [(globalThis as any).log, (globalThis as any).heard]);
      console.log(`${name} | ${what} | ${log.join(' ')} | ${sent.join(' ')}`);
      return log.filter((name: string) => name !== 'up').join(' ');
    }
    const raw = async () => {
      await page.waitForTimeout(100);
      return page.evaluate(() => (globalThis as any).log.join(' '));
    };
    const render = (props: object) => page.evaluate((next: object) => (globalThis as any).render(next), props);
    const disable = () => render({ off: true });

    test('a touch that becomes a scroll', async () => {
      await show();
      await touch('touchStart', 100, 60);
      for (let y = 50; y >= 0; y -= 10) await touch('touchMove', 100, y);
      await page.waitForFunction(() => scrollY > 0);
      const during = await heard('scroll, finger down');
      await touch('touchEnd');
      assert.equal(await heard('scroll, lifted'), 'in out');
      assert.equal(during, 'in out', 'the press ends when the scroll begins');
    });

    // The pull sends a `pointercancel` and stops what that finger does after it on the window.
    test('a touch that becomes a pull to refresh', async () => {
      // A production bundle: a development build refuses the two props until every platform has them.
      await show({ pull: true }, await bundle(name, SOURCES[name], {}));
      await touch('touchStart', 100, 240);
      for (let y = 260; y <= 400; y += 20) await touch('touchMove', 100, y);
      const during = await heard('pull, finger down');
      await touch('touchEnd');
      assert.equal(await heard('pull, lifted'), 'in out refresh');
      assert.equal(during, 'in out', 'the press ends when the pull begins');
      await page.touchscreen.tap(100, 240);
      assert.equal(await raw(), 'in out refresh in out press', 'the next press begins and ends');
    });

    test('a finger that lifts outside', async () => {
      const ends = [];
      // With touch-action: none the browser takes no touch for itself, so the lift arrives.
      for (const still of [false, true]) {
        await show({ still });
        await touch('touchStart', 100, 40);
        for (let x = 150; x <= 350; x += 50) await touch('touchMove', x, 40);
        await touch('touchEnd');
        ends.push(await heard('finger lifts outside' + (still ? ', touch-action none' : '')));
      }
      assert.deepEqual(ends, ['in out', 'in out']);
    });

    test('a mouse that lets go outside', async () => {
      await show();
      await page.mouse.move(100, 40);
      await page.mouse.down();
      await page.mouse.move(350, 40, { steps: 4 });
      await page.mouse.up();
      assert.equal(await heard('mouse lets go outside'), 'in out');
    });

    test('a button that is disabled while a finger or the mouse holds it', async () => {
      await show();
      await touch('touchStart', 100, 40);
      await disable();
      await touch('touchEnd');
      const finger = await heard('disabled, finger');
      await show();
      await page.mouse.move(100, 40);
      await page.mouse.down();
      await disable();
      await page.mouse.up();
      const mouse = await heard('disabled, mouse');
      assert.deepEqual([finger, mouse], ['in out', 'in out']);
    });

    const listeners = () => page.evaluate(() => (globalThis as any).listeners);

    test('a mouse that comes back with its button held begins no second press', async () => {
      await show();
      await page.mouse.move(100, 40);
      await page.mouse.down();
      await page.mouse.move(350, 40, { steps: 4 });
      assert.equal(await raw(), 'in out', 'it ends where the mouse leaves');
      await page.mouse.move(100, 40, { steps: 4 });
      await page.mouse.up();
      const all = (await raw()).split(' ');
      assert.deepEqual(
        [all.filter((e: string) => e === 'in').length, all.filter((e: string) => e === 'out').length],
        [1, 1],
      );
    });

    test('another button of the mouse and a second finger begin no press and end none', async () => {
      await show();
      await page.mouse.click(100, 40, { button: 'right' });
      await page.mouse.click(100, 40, { button: 'middle' });
      assert.equal(await heard('other mouse buttons'), '');
      const fingers = (type: string, ...points: number[][]) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
      await show({ still: true });
      await fingers('touchStart', [1, 60, 40]);
      await fingers('touchStart', [1, 60, 40], [2, 140, 40]);
      await fingers('touchMove', [1, 60, 40]);
      assert.equal(await heard('second finger lifts'), 'in');
      await fingers('touchEnd');
      assert.equal(await heard('first finger lifts'), 'in out');
    });

    test('the end comes after onPointerUp and before onPress, also where onPointerUp stops the event', async () => {
      for (const stops of [false, true]) {
        await show({ stops });
        await page.mouse.click(100, 40);
        assert.equal(await raw(), 'in up out press');
      }
    });

    test('an idle button listens to nothing on the window, and an end that throws leaves nothing there', async () => {
      await show({ throws: true });
      assert.equal(await listeners(), 0);
      await page.mouse.move(100, 40);
      await page.mouse.down();
      assert.notEqual(await listeners(), 0);
      await page.mouse.up();
      assert.equal(await heard('an end that throws'), 'in out press');
      assert.equal(await listeners(), 0);
    });

    test('a button without onPressOut adds no listener for a press', async () => {
      await show({ plain: true });
      await page.mouse.move(100, 120);
      await page.mouse.down();
      assert.equal(await listeners(), 0);
      await page.mouse.up();
      assert.equal(await heard('plain'), 'press');
    });

    test('an onPressOut that comes while the button is pressed', async () => {
      await show({ plain: true, starts: true });
      await page.mouse.move(100, 120);
      await page.mouse.down();
      await render({ plain: true, starts: true, late: true });
      await page.mouse.up();
      // A limit of React: a first `onPressOut` makes another button, and the pressed one is gone.
      assert.equal(await heard('late onPressOut'), name === 'react' ? 'in' : 'in out press');
      assert.equal(await listeners(), 0);
    });

    test('the main mouse button ends the press while another one stays down', async () => {
      await show();
      await page.mouse.move(100, 40);
      await page.mouse.down();
      await page.mouse.down({ button: 'right' });
      assert.equal(await raw(), 'in', 'the second button ends nothing');
      await page.mouse.up();
      const during = await raw();
      await page.mouse.up({ button: 'right' });
      assert.deepEqual([during, await heard('two mouse buttons')], ['in out press', 'in out press']);
      assert.equal(await listeners(), 0);
    });

    test('a lift that an earlier listener of the window hides still ends the press', async () => {
      await show();
      await page.evaluate(() => addEventListener('pointerup', (event) => event.stopImmediatePropagation(), true));
      await page.mouse.click(100, 40);
      await page.touchscreen.tap(100, 40);
      assert.equal(await heard('hidden lift'), 'in out press in out press');
      assert.equal(await listeners(), 0);
    });

    test('a button that goes while it is pressed hears no end', async () => {
      await show();
      await page.mouse.move(100, 40);
      await page.mouse.down();
      await render({ gone: true });
      await page.mouse.up();
      assert.equal(await heard('removed'), 'in');
      assert.equal(await listeners(), 0);
    });

    test('works in a shadow root and in a smaller frame', async () => {
      for (const place of ['shadow', 'frame']) {
        await show();
        await page.evaluate((place: string) => {
          const g = globalThis as any;
          const host = document.createElement(place === 'frame' ? 'iframe' : 'div');
          host.style.cssText = 'position: fixed; left: 50px; top: 200px; width: 300px; height: 200px; border: 0';
          document.body.append(host);
          const parent: any =
            place === 'frame' ? (host as HTMLIFrameElement).contentDocument!.body : host.attachShadow({ mode: 'open' });
          const box = host.ownerDocument.createElement('div');
          parent.append(box);
          g.mount(box, {});
        }, place);
        await page.mouse.move(120, 240);
        await page.mouse.down();
        await page.mouse.move(120, 500, { steps: 4 });
        await page.mouse.up();
        assert.equal(await heard(place), 'in out');
      }
    });

    test('a plain tap and a click', async () => {
      await show();
      await page.touchscreen.tap(100, 40);
      const finger = await heard('tap');
      await show();
      await page.mouse.click(100, 40);
      assert.deepEqual([finger, await heard('click')], ['in out press', 'in out press']);
    });
  });
}
