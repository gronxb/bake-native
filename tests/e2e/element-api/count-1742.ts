// Counts for #1742: the `keydown` listeners of the page, and what one Tab runs. Chromium, React and Octane.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';
const repo = resolve(import.meta.dirname, '../../..');
mkdirSync(join(repo, 'tests/e2e/.out'), { recursive: true });
const out = mkdtempSync(join(repo, 'tests/e2e/.out/count-'));
const app = (r: string) => {
  const b = (id: string) => `<Pressable nativeID="${id}"><Text>{'${id}'}</Text></Pressable>`;
  const body = `<View>${b('open')}
    <Modal visible={show === 'modal'} transparent={true}>${b('a')}${b('b')}${b('c')}</Modal>
    <Modal visible={show === 'free'} transparent={true} passThrough={true} trapFocus={false}>${b('x')}</Modal>
    <Modal visible={show === 'free'} transparent={true} passThrough={true} trapFocus={false}>${b('y')}</Modal></View>`;
  const state = `const [show, setShow] = useState(''); useEffect(() => { globalThis.setShow = setShow; }, []);`;
  return `import { Modal, Pressable, Text, View } from '@bake-native/${r}';
import { useEffect, useState } from '${r}';
export function App() ${r === 'react' ? `{\n${state}\nreturn (${body});\n}` : `@{\n${state}\n${body}\n}`}\n`;
};
const spy = () => {
  const live: any[] = [];
  const g = globalThis as any;
  g.calls = 0;
  g.focused = 0;
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
  const cap = (o: any) => (typeof o === 'object' && o ? !!o.capture : !!o);
  const find = (t: any, type: string, fn: any, o: any) =>
    live.find((l) => l.t === t && l.type === type && l.fn === fn && l.capture === cap(o));
  EventTarget.prototype.addEventListener = function (this: any, type: string, fn: any, o: any) {
    const t = this ?? window;
    if (type !== 'keydown' || !fn) return add.call(t, type, fn, o);
    if (find(t, type, fn, o)) return;
    const l: any = { t, type, fn, capture: cap(o) };
    l.run = function (this: any, e: any) {
      g.calls++;
      return typeof fn === 'function' ? fn.call(this, e) : fn.handleEvent(e);
    };
    live.push(l);
    o?.signal?.addEventListener('abort', () => live.includes(l) && live.splice(live.indexOf(l), 1));
    add.call(t, type, l.run, o);
  };
  EventTarget.prototype.removeEventListener = function (this: any, type: string, fn: any, o: any) {
    const t = this ?? window;
    const l = find(t, type, fn, o);
    if (!l) return remove.call(t, type, fn, o);
    live.splice(live.indexOf(l), 1);
    remove.call(t, type, l.run, o);
  };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (o) {
    g.focused++;
    return focus.call(this, o);
  };
  g.counts = () => ({ all: live.length, window: live.filter((l) => l.t === window).length });
};
const browser = await chromium.launch();
console.log('Chromium', browser.version());
try {
  for (const r of ['react', 'octane']) {
    const root = join(out, r);
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', r === 'react' ? 'App.tsx' : 'App.tsrx'), app(r));
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: `count-${r}`, private: true, type: 'module', dependencies: { [`@bake-native/${r}`]: 'workspace:*' } }),
    );
    const bake = join(repo, 'packages/cli/dist/bake.js');
    execFileSync(process.execPath, [bake, 'build', '--root', root, '--target', 'web', '--out', join(out, r + '-dist')], { cwd: repo });
    const server = await serve(join(out, r + '-dist/web'));
    const p = await browser.newPage();
    await p.addInitScript(spy);
    await p.goto(server.url);
    await p.waitForFunction(() => 'setShow' in globalThis);
    const counts = () => p.evaluate(() => (globalThis as any).counts());
    const show = async (what: string, wait: string, state: 'visible' | 'detached' = 'visible') => {
      await p.evaluate((w) => (globalThis as any).setShow(w), what);
      await p.locator(wait).waitFor({ state });
      return JSON.stringify(await counts());
    };
    console.log(r, 'nothing open      ', JSON.stringify(await counts()));
    console.log(r, 'two without a trap', await show('free', '#y'));
    console.log(r, 'closed again      ', await show('', '#y', 'detached'));
    console.log(r, 'one Modal         ', await show('modal', '#c'));
    for (const cancel of [false, true]) {
      await p.locator('#a').focus();
      if (cancel) await p.evaluate(() => (document.getElementById('a')!.onkeydown = (e) => e.preventDefault()));
      await p.evaluate(() => ((globalThis as any).calls = (globalThis as any).focused = 0));
      await p.keyboard.press('Tab');
      console.log(r, `one Tab${cancel ? ', canceled' : ''}:`, await p.evaluate(() => {
        const g = globalThis as any;
        return `listener calls ${g.calls}, focus() ${g.focused}, now on ${document.activeElement!.id}`;
      }));
    }
    console.log(r, 'closed again      ', await show('', '#c', 'detached'));
    await p.close();
    await server.close();
  }
} finally {
  await browser.close();
  rmSync(out, { recursive: true, force: true });
}
