// chrome.mjs <chrome> <font file> <texts.json> <out.json>: where the lines start in Chromium, with the same font file.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [chrome, font, texts, out] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-'));
fs.writeFileSync(path.join(dir, 'p.html'), `<!doctype html><meta charset=utf-8><style>@font-face{font-family:Flags;src:url(data:font/ttf;base64,${fs.readFileSync(font).toString('base64')})}body{margin:0}</style><body>`);
const ch = spawn(chrome, ['--headless=new', '--no-sandbox', '--remote-debugging-port=9379', `--user-data-dir=${path.join(dir, 'prof')}`, 'about:blank'], { stdio: 'ignore' });
let t; for (let i = 0; i < 100; i++) { try { t = (await (await fetch('http://127.0.0.1:9379/json')).json()).find(x => x.type == 'page'); if (t) break } catch {} await new Promise(r => setTimeout(r, 200)) }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); wait.get(m.id)?.(m) };
const cmd = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) });
await cmd('Page.navigate', { url: 'file:///' + path.join(dir, 'p.html').replaceAll('\\', '/') }); await new Promise(r => setTimeout(r, 2500));
const f = async texts => {
  const loaded = (await document.fonts.load('16px Flags', '🇰🇷')).length, rows = {};
  for (const [way, fam] of [['one', 'Flags'], ['second', '"Segoe UI",Flags']]) for (const [k, t] of texts.entries()) for (const [mode, css] of [['normal', ''], ['anywhere', 'overflow-wrap:anywhere'], ['break-word', 'overflow-wrap:break-word'], ['break-all', 'word-break:break-all']]) for (const w of ['min', 0, 0.5, 10, 17, 20, 24, 30, 36, 45, 56, 65, 97]) {
    const d = document.createElement('div'); d.style.cssText = `font:16px/40px ${fam};width:${w == 'min' ? 'min-content' : w + 'px'};${css}`; d.textContent = t; document.body.append(d);
    if (w == 'min') rows[[way, k, mode, w]] = String(d.getBoundingClientRect().width);
    else { const n = d.firstChild, s = []; let y = null; for (let i = 0; i < t.length;) { const z = t.codePointAt(i) > 65535 ? 2 : 1, r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + z); const q = [...r.getClientRects()].at(-1); if (q && (y === null || q.top > y + 20)) { s.push(i); y = q.top } i += z } rows[[way, k, mode, w]] = s.join(' ') }
    d.remove();
  }
  return { loaded, agent: navigator.userAgent, rows };
};
const r = await cmd('Runtime.evaluate', { expression: `(${f})(${fs.readFileSync(texts, 'utf8')})`, awaitPromise: true, returnByValue: true });
const v = r.result?.result?.value; if (!v) { console.log(JSON.stringify(r).slice(0, 800)); ch.kill(); process.exit(1) }
fs.writeFileSync(out, JSON.stringify(v)); console.log('CHROMIUM', v.agent, 'font loaded', v.loaded, 'rows', Object.keys(v.rows).length); ch.kill(); process.exit(0);
