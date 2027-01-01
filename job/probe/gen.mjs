// gen.mjs <count> <seed> <out>: random pages. The same page goes to Chromium (chrome.mjs) and to the engine (rv_pages.rs).
import fs from 'node:fs';
const [N, seed, out] = [+process.argv[2], +process.argv[3], process.argv[4]];
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const R = n => Math.floor(rnd() * n), pick = a => a[R(a.length)], p = x => rnd() < x;
export const LAYER = ['o', 'p9', 'blur', 'iso', 'tr', 'bd'];
const CLIP = ['hid', 'scr', 'clp', 'hx'];
const WRAP = ['rel', 'o', 'tr', 'iso', 'g', 'ho', 'ac', 'fo', 'va', 't', 'nh', 'fw', 'pe'];
const STATE = ['ho', 'ac', 'fo', 'nh', 'gc', 'pc', 'vb', 'hu', 'fw', 't'];
export const BASE = `body{margin:0}.n{display:block;flex-shrink:0}.f{display:flex;flex-direction:column;align-items:flex-start}.fr{display:flex;flex-direction:row;align-items:flex-start}
.o{opacity:.99}.p9{opacity:.98}.blur{filter:blur(0)}.iso{isolation:isolate}.tr{transform:translate(5px,-3px)}.bd{backdrop-filter:blur(1px)}
.rel{position:relative}.abs{position:absolute}.hid{overflow:hidden}.scr{overflow:auto}.clp{overflow:clip}.hx{overflow-x:clip}
.z1{z-index:1}.z2{z-index:2}.zm{z-index:-1}.pen{pointer-events:none}
.t{transition:opacity 100ms linear}
.ho:hover{opacity:.97}.ac:active{opacity:.97}.fo:focus{transform:translateX(0)}.nh:not(:hover){opacity:.98}.g:hover .gc{opacity:.98}
.pe:hover ~ .pc{filter:blur(0)}.va:hover{--o:.98}.vb{opacity:var(--o,1)}.hu:hover{opacity:1}.fw:focus-within{isolation:isolate}`;
const pages = [];
for (let id = 0; id < N; id++) {
  const zs = id % 5 === 4;                 // z-index on static boxes too
  const n = 3 + R(6), nodes = [], rules = [];
  const flex = [];
  for (let i = 0; i < n; i++) {
    // Chains are likely, so wrappers hold wrappers.
    const par = i === 0 ? -1 : p(.15) ? -1 : p(.6) ? i - 1 : R(i);
    const wrap = p(.5), cls = ['n'];
    const fl = p(.35) ? pick(['f', 'f', 'fr']) : '';
    if (fl) cls.push(fl);
    flex.push(!!fl);
    if (wrap) { if (p(.3)) cls.push(pick(WRAP)); if (p(.14)) cls.push(pick(CLIP)); }
    else { if (p(.55)) cls.push(pick(LAYER)); if (p(.2)) cls.push(pick(STATE)); }
    const pos = p(.14) ? pick(['rel', 'rel', 'abs']) : '';
    if (pos && !cls.includes(pos)) cls.push(pos);
    const inFlex = par >= 0 && flex[par];
    if ((pos || cls.includes('rel')) ? p(.4) : (zs && p(.3)) || (inFlex && p(.1))) cls.push(pick(['z1', 'z2', 'zm']));
    if (p(.03)) cls.push('pen');
    const w = 40 + R(100), h = wrap && p(.5) ? 0 : 20 + R(60);
    const mt = p(.6) ? -(10 + R(50)) : R(12), ml = R(40) - 8;
    let r = `width:${w}px;${h ? `height:${h}px;` : ''}margin-top:${i === 0 ? 20 : mt}px;margin-left:${ml}px`;
    if (pos === 'abs') r += `;left:${R(80)}px;top:${R(80)}px`;
    rules.push(`.n${i}{${r}}`);
    cls.push(`n${i}`);
    nodes.push({ p: par, c: cls.join(' '), s: p(.06) ? pick(['opacity:.99', 'transform:translate(2px,2px)', 'opacity:1']) : '', b: wrap && p(.5) ? 0 : 1 });
  }
  const steps = [];
  const cur = nodes.map(x => ({ c: x.c, s: x.s }));
  const toggle = (i, k) => { const a = cur[i].c.split(' '); const at = a.indexOf(k); at < 0 ? a.push(k) : a.splice(at, 1); cur[i].c = a.join(' '); return { k: 'class', n: i, v: cur[i].c }; };
  const act = () => {
    const i = R(n), x = rnd();
    if (x < .2) return toggle(i, pick(LAYER));
    if (x < .28) return toggle(i, pick([...CLIP, 'rel', 'f']));
    if (x < .36) return toggle(i, pick(['ho', 'ac', 'nh', 't', 'g', 'va', 'vb', 'gc']));
    if (x < .46) return { k: 'hover', n: i };
    if (x < .54) return { k: 'active', n: i };
    if (x < .6) return { k: 'focus', n: i };
    if (x < .68) { const v = pick(['', 'opacity:.99', 'opacity:1', 'transform:translate(-4px,4px)']); cur[i].s = v; return { k: 'style', n: i, v }; }
    if (x < .76) return { k: 'dop', n: i, v: pick([.99, .98, 1]) };
    if (x < .82) return { k: 'dtr', n: i, v: pick([3, -6, 9]) };
    if (x < .9) return { k: 'move', n: i, v: R(30) - 10 };
    if (x < .93) return { k: 'scroll', n: i, v: R(20) };
    if (x < .96) return { k: 'sheet', v: pick(['.n1{opacity:.98}', '.n2:hover{opacity:.98}', '.n0:active{opacity:.98}', '.n1{position:relative}']) };
    return { k: 'td', x: 10 + R(200) + .5, y: 10 + R(150) + .5 };
  };
  const ks = 2 + R(3);
  let down = false, over = false, press = false, foc = false;
  for (let j = 0; j < ks; j++) {
    const a = act();
    if (a.k === 'td') { if (press) continue; down = true; } if (a.k === 'hover') over = true; if (a.k === 'focus') foc = true;
    if (a.k === 'active') { if (down) continue; press = true; }
    steps.push(a);
    if (down && p(.5)) { steps.push({ k: p(.5) ? 'tu' : 'tc' }); down = false; }
  }
  if (down) steps.push({ k: 'tu' });
  if (over) steps.push({ k: 'hover', n: -1 });
  if (press) steps.push({ k: 'active', n: -1 });
  if (foc) steps.push({ k: 'focus', n: -1 });
  steps.push({ k: 'calm' });               // an ordinary commit: a class without rules on every box
  pages.push({ id, zs, css: rules.join(''), nodes, steps });
}
if (out) fs.writeFileSync(out, JSON.stringify({ base: BASE, pages }));
