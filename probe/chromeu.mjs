// chrome.mjs <answers.jsonl> [port] [Chromium program] [part, as 0/4]: the answer of Chromium for each text of pages.jsonl.gz.
// Each visible letter with its colour and size, whether the element is on the screen, and the number of lines.
// `past`: a page that goes from a block to an inline box, changed in the browser instead of opened new. Only where the two differ.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
const [out, port = '9222', chromium = 'chromium', part = '0/1'] = process.argv.slice(2), here = new URL('.', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'pages-'));
const chrome = spawn(chromium, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
let list; for (let i = 0; i < 100 && !list; i++) { await new Promise((f) => setTimeout(f, 200)); list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null); }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((f) => (ws.onopen = f));
let id = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)(d); wait.delete(d.id); } };
const cdp = (method, params = {}) => new Promise((f) => { wait.set(++id, f); ws.send(JSON.stringify({ id, method, params })); });
const answers = () => [...document.querySelectorAll('[id^=n]')].map((e) => { const s = getComputedStyle(e), r = []; for (let k = 0; k < (window.rules ?? 400); k++) if (s.getPropertyValue('--m' + k).trim() === '1') r.push(k); const box = s.containerType === 'normal' ? undefined : [s.display, s.position, s.width, e.getBoundingClientRect().width, parseFloat(s.width) - (s.boxSizing === 'border-box' ? ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((a, k) => a + parseFloat(s[k]), 0) : 0)]; return { i: +e.id.slice(1), r, box }; });
const read = (ids) => ids.map((id) => {
  const e = document.getElementById('n' + id), letters = [], mid = []; if (!e) return { id, missing: true };
  const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const t = walk.currentNode, r = document.createRange(); r.selectNodeContents(t); const rects = [...r.getClientRects()].filter((x) => x.width > 0); if (!rects.length) continue;
    const c = getComputedStyle(t.parentElement), text = c.textTransform === 'uppercase' ? t.data.toUpperCase() : c.textTransform === 'lowercase' ? t.data.toLowerCase() : c.textTransform === 'capitalize' ? t.data.replace(/(^|[\s])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t.data, dim = (() => { let o = c.visibility === 'visible' ? 1 : 0; for (let p = t.parentElement; p && p !== e; p = p.parentElement) o *= +getComputedStyle(p).opacity; return o; })(), [, R, G, B, al] = c.color.match(/(\d+), (\d+), (\d+)(?:, ([\d.]+))?/);
    const hex = [Math.round((al === undefined ? 1 : +al) * dim * 255), R, G, B].map((v) => (+v).toString(16).padStart(2, '0')).join('');
    for (const ch of text.replace(/\s/g, '')) letters.push(ch + hex + '/' + parseFloat(c.fontSize)); rects.forEach((x) => mid.push(x.bottom)); }
  mid.sort((a, b) => a - b); let lines = 0, last = -99; for (const m of mid) { if (m - last > 11) lines++; last = m; }
  return { id, on: letters.length > 0, lines, letters: letters.join(' '), high: e.getBoundingClientRect().height };
});
const gz = (f) => gunzipSync(readFileSync(here + f)).toString().split('\n').filter(Boolean), rows = [];
const names = new Map(readFileSync(here + 'pages.txt', 'utf8').split('\n').filter(Boolean).map((l) => [+l.slice(0, 7), l.slice(8)]));
await cdp('Page.enable');
const [nth, of] = part.split('/').map(Number);
const old = process.env.OLD_STATES === '1', marks = { set: 0, pages: 0, nowhere: 0 };
const states = (p) => p.state ? `(${(s) => ['hover', 'active', 'focus'].forEach((k, i) => { for (let e = document.getElementById('n' + s[i]); e && e !== document.body; e = i < 2 ? e.parentElement : null) e.classList.add('st-' + k); })})(${JSON.stringify(p.state)})` : '';
const mark = (css) => { let k = 0; return css.map((s) => { let o = '', rest = s, i; while ((i = rest.indexOf('@container')) >= 0) { const a = rest.indexOf('{', rest.indexOf('{', i) + 1); o += rest.slice(0, a + 1) + ` --m${k++}: 1;`; rest = rest.slice(a + 1); } return o + rest; }); };
for (const [at, line] of gz('pages.jsonl.gz').entries()) {
  if (at % of !== nth) continue;
  const page = JSON.parse(line), { seed, ids } = page; if (old) { if (!page.rawState || page.rawState.join() === page.state.join()) continue; page.state = page.rawState; }
  await cdp('Emulation.setDeviceMetricsOverride', { width: page.w, height: page.h, deviceScaleFactor: 1, mobile: false });
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: page.dark ? 'dark' : 'light' }] });
  const html = `<!doctype html><html lang="${page.locale ?? 'en'}"${page.rtl ? ' dir="rtl"' : ''}><meta charset=utf-8><style>html{font-size:${16 * (page.scale ?? 1)}px}body{margin:0 8px;font:16px/1.2 "Liberation Mono","Courier New"}div{display:flex;flex-direction:column;box-sizing:border-box}span{display:inline;box-sizing:border-box}div>span,body>span{display:block}</style>${mark(page.css.map((x) => x.replace(/env\(safe-area-inset-(top|bottom)\)/g, `${page.insets ?? 0}px`).replace(/:(hover|active|focus)(?![-\w])/g, '.st-$1'))).map((c) => `<style>${c.replaceAll('20px "Liberation Mono"', '20px "Liberation Mono", "Courier New"').replace(/font-family: (Thin|Mono|Own)(, Mono)?/g, 'font-family: "Liberation Mono", "Courier New"')}</style>`).join('')}<style>${Array.from({ length: 120 }, (_, k) => `@property --m${k} { syntax: "*"; inherits: false; }`).join(' ')}</style><style>*,*::before,*::after{transition:none!important;animation-duration:0s!important}</style><body>${page.html}</body>`;
  const r = await cdp('Runtime.evaluate', { returnByValue: true, expression: `document.open();document.write(${JSON.stringify(html)});document.close();${states(page)};({ t: (${read})(${JSON.stringify(ids)}), a: (() => { window.rules = 120; return (${answers})(); })(), st: ['hover', 'active', 'focus'].map((k) => [...document.querySelectorAll('.st-' + k)].map((e) => +e.id.slice(1))) })` });
  const from = /^inline: (block|inline-block) to inline /.exec(names.get(seed))?.[1]; let past = null;
  if (from) { const old = html.replace('class="i q"', `class="i q ${from === 'block' ? 'k' : 'j'}"`); if (old === html) throw new Error('no class to change in ' + seed);
    const q = await cdp('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async () => { document.open();document.write(${JSON.stringify(old)});document.close(); document.body.offsetWidth; const f = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); await f(); document.querySelector('.q').className = 'i q'; document.body.offsetWidth; await f(); await f(); return (${read})(${JSON.stringify(ids)}); })()` }); past = new Map(q.result.result.value.map((x) => [x.id, x])); }
  if (rows.length === 0) { const q = await cdp('Runtime.evaluate', { returnByValue: true, expression: `document.body.innerHTML='<div><span><span></span></span></div>';[...document.querySelectorAll('div, span')].map((e) => getComputedStyle(e).display).join() + ' ' + getComputedStyle(document.body).margin` }); if (q.result.result.value !== 'flex,block,inline 0px 8px' && !page.css.join('').includes('body { margin: 0')) throw new Error('the page has not the rules of the core: ' + q.result.result.value); }
  const { t: now, a, st } = r.result.result.value;
  // The browser says which elements have each state: the one that the core names and what is around it, and for the focus only that one.
  if (page.state?.some((i) => i >= 0)) { marks.pages++; st.forEach((has, k) => { const want = page.state[k]; if (want < 0) { if (has.length) throw new Error(`a state that nobody set in ${seed}`); return; } if (has.at(-1) === want && (k < 2 || has.length === 1)) marks.set++; else if (has.length === 0) { marks.nowhere++; if (!old) console.log('STATE NOWHERE', seed, k, want); } else throw new Error(`state ${k} of ${seed} is on ${has}, not on ${want}`); }); }
  const before = past && [...past.values()];
  rows.push(JSON.stringify({ seed, texts: now, answers: a, ...(before && JSON.stringify(before) !== JSON.stringify(now) && { past: before }) }));
}
writeFileSync(out, rows.join('\n') + '\n'); console.log(rows.length, 'pages'); console.log('STATES', old ? 'old tool' : 'new tool', JSON.stringify(marks)); ws.close(); chrome.kill(); process.exit();
