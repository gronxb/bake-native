// node tab-probe.mjs <label> <folder of a built page, or "dialog">: where Tab and Escape go with each handler of the app.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
const [label, dir] = process.argv.slice(2);
const DIALOG = `<!doctype html><button id=open onclick="d.showModal()">Open</button>
<dialog id=d onclose="globalThis.askedToClose=true" onkeydown="heard?.('modal',event)"><button id=a>A</button><button id=b>B</button><button id=c>C</button></dialog>`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((q, s) => {
  const path = new URL(q.url, 'http://x').pathname;
  try {
    const body = dir === 'dialog' ? (path === '/' ? DIALOG : null) : readFileSync(join(dir, path === '/' ? 'index.html' : path));
    if (!body) throw 0;
    s.writeHead(200, { 'content-type': types[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
  } catch { s.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
if (label === 'dialog') console.log('Chromium', browser.version());
// Counts from the first script of the page on.
const init = () => {
  const on = new Map(), add = EventTarget.prototype.addEventListener, del = EventTarget.prototype.removeEventListener;
  const name = (t) => (t === window ? 'window' : t === document ? 'document' : t?.id ? '#' + t.id : t?.localName ?? '?');
  const key = (t, f, o) => `${name(t)} ${(typeof o === 'object' ? o?.capture : o) ? 'capture' : 'bubble'}`;
  globalThis.listeners = on; globalThis.calls = 0;
  const wrapped = new WeakMap();
  EventTarget.prototype.addEventListener = function (type, f, o) {
    const t = this ?? window;
    if (type !== 'keydown' || typeof f !== 'function' || f.probe) return add.call(t, type, f, o);
    if (!wrapped.has(f)) wrapped.set(f, function (e) { globalThis.calls++; return f.call(this, e); });
    const k = key(t, f, o), list = on.get(k) ?? new Set(); list.add(f); on.set(k, list);
    (typeof o === 'object' ? o?.signal : null)?.addEventListener('abort', () => list.delete(f));
    return add.call(t, type, wrapped.get(f), o);
  };
  EventTarget.prototype.removeEventListener = function (type, f, o) {
    const t = this ?? window;
    if (type === 'keydown' && wrapped.has(f)) { on.get(key(t, f, o))?.delete(f); return del.call(t, type, wrapped.get(f), o); }
    return del.call(t, type, f, o);
  };
  globalThis.moves = []; globalThis.focusCalls = 0; globalThis.said = [];
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...a) { globalThis.focusCalls++; return focus.apply(this, a); };
  const seen = (e) => globalThis.moves.push(e.target.id || e.target.localName); seen.probe = true;
  add.call(window, 'focusin', seen, true);
};
const at = (p) => p.evaluate(() => document.activeElement?.id || document.activeElement?.localName);
async function scene(name, start, keys, handler, where = 'modal') {
  const p = await browser.newPage({ viewport: { width: 400, height: 700 } });
  await p.addInitScript(init);
  await p.goto(`http://127.0.0.1:${server.address().port}`);
  await p.locator('#open').click(); await p.locator('#b').waitFor();
  await p.evaluate(([source, where, start]) => {
    document.getElementById(start).focus();
    const act = (0, eval)(source);
    const run = (at, e) => { if (['Tab', 'Escape'].includes(e.key) && at === where) { said.push(`${e.key} at ${document.activeElement.id || document.activeElement.localName}${e.defaultPrevented ? ', already prevented' : ''}`); act(e); } };
    globalThis.heard = run;
    if (where !== 'modal') { const f = (e) => run(where, e); f.probe = true; (where === 'document' ? document : document.getElementById(where)).addEventListener('keydown', f); }
    moves.length = 0; focusCalls = 0; calls = 0; said.length = 0;
  }, [handler, where, start]);
  const steps = [];
  for (const k of keys) { await p.keyboard.press(k); steps.push(await at(p)); }
  const r = await p.evaluate(() => ({ app: said.join('; '), focusin: moves.join(' '), focusCalls, calls, closed: !!globalThis.askedToClose, listeners: [...listeners].filter(([, s]) => s.size).map(([k, s]) => `${k} ${s.size}`).join(', ') }));
  console.log(`${label} | ${name} | ${start} -> ${steps.join(' -> ')} | app: ${r.app || '-'} | focusin: ${r.focusin || '-'} | keydown listeners: ${r.listeners || '-'} | listener calls ${r.calls}, focus() ${r.focusCalls}${r.closed ? ' | CLOSED' : ''}`);
  await p.close();
}
const nothing = '(e)=>{}', prevent = '(e)=>e.preventDefault()', stop = '(e)=>e.stopPropagation()';
await scene('1 no handler acts, Tab x4', 'a', ['Tab', 'Tab', 'Tab', 'Tab'], nothing);
await scene('2 no handler acts, Shift+Tab x2', 'b', ['Shift+Tab', 'Shift+Tab'], nothing);
await scene('3 one Tab', 'a', ['Tab'], nothing);
await scene('4 handler prevents', 'a', ['Tab'], prevent);
await scene('5 handler prevents and goes to c itself', 'a', ['Tab'], "(e)=>{e.preventDefault();document.getElementById('c').focus()}");
await scene('6 handler goes to b, no prevent', 'a', ['Tab'], "(e)=>document.getElementById('b').focus()");
await scene('7 handler stops propagation', 'a', ['Tab', 'Tab', 'Tab', 'Tab'], stop);
await scene('8 listener on the button prevents', 'a', ['Tab'], prevent, 'a');
await scene('9 listener on the button stops', 'a', ['Tab'], stop, 'a');
await scene('10 listener on document loops at c (the example)', 'b', ['Tab'], "(e)=>{if(document.activeElement.id==='c'){e.preventDefault();document.getElementById('a').focus()}}", 'document');
await scene('11 Escape, no handler acts', 'a', ['Escape'], nothing);
await scene('12 Escape, handler prevents', 'a', ['Escape'], prevent);
await browser.close(); server.close();
