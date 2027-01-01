// Random pages with a blur, my own generator. SEED, N, PART=k/n, TIME (s).
import { copyFileSync, writeFileSync } from 'node:fs';
import * as cx from './compare.ctl.ts';
import { ch, cp, done, drop, judge, mix, noted, PNG, read, snap, wh, wp } from './rlib.ts';
let s = Number(process.env.SEED) >>> 0;
const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; let x = s; x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; return (x >>> 0) / 2 ** 32; };
const one = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)], int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), chance = (p: number) => rnd() < p;
const WORDS = 'glass river quick jumping panel note Order 1,204 total shipped yellow fig next seven Hello Bake type wide'.split(' ');
const words = (n: number) => Array.from({ length: n }, () => one(WORDS)).join(' ');
function page() {
  const head: string[] = [], radius = one([1, 1.5, 2, 2, 2, 3, 4, 6, 10]); let n = 0, texts = 0;
  const blur = () => `backdrop-filter:${one(['', '', '', 'saturate(1.6) ', 'brightness(.95) '])}blur(${radius}px)`;
  const bg = () => one(['', '', 'background:#fff6', 'background:#0001', 'background:#ffffffb8', 'background:#2468ac30', 'background:#1118']);
  const text = (): string => {
    const size = one([12, 14, 16, 18, 18, 24, 32]), many = chance(0.25), k = texts++;
    const css = `margin:0;position:absolute;left:${int(0, 300)}px;top:${int(0, 86)}px;color:${one(['#1d1d1f', '#1d1d1f', '#000', '#c22', '#0a58ca', '#666', '#fff'])};text-rendering:geometricPrecision;font:${one(['', '', 'bold '])}${size}px/${Math.round(size * one([1, 1.2, 1.45, 2]))}px B;${many ? `width:${int(90, 300)}px` : 'white-space:nowrap'}`;
    const w = words(many ? int(8, 16) : int(1, 7));
    return `<p class="t t${k}" style="${css}${chance(0.15) ? one([';height:0', ';width:0', ';text-indent:-20px', ';line-height:3px']) : ''}">${chance(0.12) ? w.replace(' ', ' <b>bold</b> ') : w}</p>`;
  };
  const box = (d: number): string => {
    const i = n++, kind = one(['inline', 'inline', 'inline!', 'id', 'id!', 'layer', 'layer!', 'before', 'after', 'none', 'none']);
    const full = chance(0.4), geo = full ? 'inset:0' : `left:${int(-20, 400)}px;top:${int(-10, 80)}px;width:${int(30, 420)}px;height:${int(14, 90)}px`;
    let css = `position:absolute;${geo};${bg()};${one(['', '', '', '', 'border-radius:12px', 'border:1px solid #0003', 'opacity:.8', 'overflow:hidden', 'z-index:1', 'pointer-events:none', 'transform:translate(3px,2px)'])}`;
    const b = blur();
    if (kind.startsWith('inline')) css += `;${b}${kind.endsWith('!') ? ' !important' : ''}`;
    if (kind.startsWith('id')) head.push(`#g${i}{${b}${kind.endsWith('!') ? '!important' : ''}}`);
    if (kind.startsWith('layer')) head.push(`@layer ${one(['base', 'ui'])}{#g${i}{${b}${kind.endsWith('!') ? '!important' : ''}}}`);
    if (kind === 'before' || kind === 'after') head.push(`#g${i}::${kind}{content:"${one(['', '', 'gen'])}";position:absolute;inset:${one(['0', '-10px', '0 50% 0 0'])};font:14px/20px B;${b}${chance(0.3) ? '!important' : ''}}`);
    const kids = d > 1 ? '' : Array.from({ length: int(0, 2) }, () => (chance(0.6) ? text() : box(d + 1))).join('');
    return `<div id="g${i}" style="${css}">${kids}</div>`;
  };
  let html = chance(0.12) ? '<div style="position:absolute;inset:0;background:linear-gradient(90deg,#fff,#cde)"></div>' : '';
  html += text(); for (let i = int(0, 2); i--; ) html += text();
  for (let i = int(1, 3); i--; ) html += chance(0.75) ? box(0) : text();
  if (chance(0.3)) html += `<div style="position:absolute;z-index:2;${one(['left:0;top:0;height:110px;width:' + int(20, 300) + 'px', 'left:0;right:0;top:0;height:' + int(14, 60) + 'px'])};${bg()};${blur()}"></div>`;
  if (chance(0.2)) { const d = chance(0.5); head.push(`.top::backdrop{background:#000${one(['0', '1', '4'])};${chance(0.7) ? blur() : ''}}`);
    html += `<${d ? 'dialog' : 'div popover="manual"'} class="top" style="position:fixed;inset:${int(20, 60)}px auto auto ${int(100, 400)}px;margin:0;border:0;padding:0;width:160px;height:40px;background:#fff">${text()}</${d ? 'dialog' : 'div'}><script>document.currentScript.previousElementSibling.${d ? 'showModal' : 'showPopover'}()</script>`; }
  // Families that the first 1,000 pages hardly reached. FAMILY=0..5 fixes one; 3 is the free page above.
  const fam = process.env.FAMILY ? Number(process.env.FAMILY) : chance(0.6) ? one([0, 1, 2, 4, 4, 5, 5]) : 3;
  if (fam !== 3) {
    head.length = 0; texts = 0;
    const tx = (w: string, css: string, c = '') => `<p class="t t${texts++} ${c}" style="margin:0;position:absolute;white-space:nowrap;text-rendering:geometricPrecision;color:${one(['#1d1d1f', '#000', '#0a58ca'])};${css}">${w}</p>`;
    const size = one([14, 16, 18, 24]), f = `font:${size}px/${Math.round(size * 1.45)}px B`, x = int(0, 60), y = int(10, 50), r2 = one([2, 2, 3, 4, 8]), bl = `backdrop-filter:blur(${r2}px)${chance(0.3) ? '!important' : ''}`;
    const far = tx(words(5), `left:${x + int(0, 30)}px;top:${y + int(-6, 6)}px;${f}`), card = (inner: string) => `<div style="position:absolute;inset:0;background:${one(['#fff6', '#fff3', '#ffffff90'])};${bl}">${inner}</div>`;
    if (fam === 0) html = far + card(tx(chance(0.5) ? words(5) : `${words(3)}<br>${words(3)}`, `left:${x}px;top:${y}px;${f}`)) + `<div style="position:absolute;${one([`inset:0 auto 0 0;width:${x + int(20, 70)}px`, `inset:0 0 auto;height:${y + int(6, 18)}px`])};backdrop-filter:blur(${r2}px)"></div>`;
    if (fam === 1) html = far + card(tx(words(6), `left:${x}px;top:${y}px;${f};${one(['opacity:0', 'opacity:0', 'visibility:hidden', 'clip-path:inset(50%)', 'opacity:0;-webkit-text-fill-color:#c22'])}`));
    const bar = () => chance(0.5) ? `<div style="position:absolute;${one([`inset:0 auto 0 0;width:${x + int(20, 90)}px`, `inset:0 0 auto;height:${y + int(6, 18)}px`])};backdrop-filter:blur(${r2}px)"></div>` : '';
    const title = () => tx(one([words(1), words(4), `${words(3)}<br>${words(2)}`]), `left:${one([x, x + 9, 0])}px;${chance(0.5) ? 'right:0;text-align:' + one(['right', 'center', 'left']) + ';' : ''}top:${y + int(-8, 12)}px;${f}`);
    const fld = (k: string) => { const at = `position:absolute;left:${x}px;top:${y}px;width:${one([420, 420, 60])}px;height:${one([Math.round(size * 1.45), 0, 44])}px;padding:0;margin:0;border:0;background:none;color:${one(['#1d1d1f', '#0a58ca', '#fff;-webkit-text-fill-color:#1d1d1f'])};text-rendering:geometricPrecision;${f}`, w = words(5);
      return ({ input: `<input value="${w}" style="${at}">`, hint: `<input placeholder="${w}" style="${at}">`, area: `<textarea style="${at}">${w}</textarea>`, areahint: `<textarea placeholder="${w}" style="${at}"></textarea>`, select: `<select style="${at};appearance:none"><option>${w}</option></select>`, before: `<style>.b${n}::before{content:"${w}"}</style><div class="b${n++}" style="${at}"></div>`, after: `<style>.b${n}::after{content:"${w}";position:absolute;left:${int(-30, 60)}px;top:${int(-20, 30)}px}</style><div class="b${n++}" style="${at}"></div>` } as any)[k]; };
    const KF = ['input', 'hint', 'area', 'areahint', 'select', 'before', 'after'];
    if (fam === 4) { // fields and generated text behind the card, and sometimes on it, with a title over them
      html = fld(one(KF)) + (chance(0.3) ? far : '') + card((chance(0.35) ? fld(one(KF)) : '') + title() + (chance(0.3) ? title() : '')) + bar();
      if (chance(0.4)) { head.push('.g::before{content:"gen "}.g::after{content:" made"}'); html = html.replaceAll('class="t t', 'class="g t t'); } }
    if (fam === 5) { // letters that leave the box of their element, behind, on and beside the card
      const out = () => one(['height:0', 'width:0', 'width:0;height:0', 'width:0;direction:rtl;margin-left:0', 'width:30px', 'text-indent:-24px', 'text-indent:60px;width:20px', 'line-height:4px', 'width:120px;height:6px;white-space:normal', 'height:0;transform:translate(5px,3px)', 'width:60px;overflow:hidden']);
      const loose = (css: string) => tx(words(int(2, 6)), `left:${x + int(0, 60)}px;top:${y + int(-8, 8)}px;${f};${css}`);
      const half = chance(0.4) ? 'left:0;right:45%;top:0;bottom:0' : 'inset:0';
      html = loose(out()) + (chance(0.5) ? loose(out()) : '') + card(loose(one(['', out()])) + (chance(0.5) ? loose(out()) : '')).replace('inset:0', half) + bar(); }
    if (fam === 2) html = `<input value="${words(5)}" style="position:absolute;left:${x}px;top:${y}px;width:420px;height:${Math.round(size * 1.45)}px;padding:0;border:0;background:transparent;color:#1d1d1f;text-rendering:geometricPrecision;${f}">` + card(tx(one(['.', words(1)]), `left:0;right:0;text-align:right;top:${y + int(-4, 4)}px;${f}`));
  }
  return { html, fam, head: `<style>@layer base,ui;${head.join('')}</style>`, texts };
}
const off = (h: string) => h.replace(/blur\([\d.]+px\)/g, 'blur(0px)');
const N = Number(process.env.N ?? 200), [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number), end = Date.now() + 1000 * Number(process.env.TIME ?? 1e6);
const jobs: any[] = []; while (jobs.length < N) { const p = page(); if (/blur\(/.test(p.head + p.html)) jobs.push({ i: jobs.length, ...p }); }
console.log('families', [0, 1, 2, 3, 4, 5].map((f) => jobs.filter((j) => j.fam === f).length).join()); console.log('distinct', new Set(jobs.map((j) => j.head + j.html)).size);
const r: Record<string, number> = { pages: 0, errors: 0, noted: 0, dumpDiffers: 0, equalRW: 0, noLettersWR: 0, movedFarWR: 0, colourWR: 0, missingVisible: 0, missingPassParent: 0, missingPassHead: 0, missingWR: 0, mixPassParent: 0, mixRW: 0, mixNeeds: 0, soloTexts: 0, soloPassParent: 0, soloRW: 0, soloNeeds: 0, partTexts: 0, partPassParent: 0, partNeeds: 0, partRW: 0, controlMixRW: 0, controlSoloRW: 0 };
const fams = [0, 0, 0, 0, 0, 0]; const queue = jobs.filter((j) => j.i % parts === part);
const clean = (d: any) => JSON.stringify({ ...d, nodes: d.nodes.map(({ blurred: _, letters: __, lettersRect: _a, otherLetters: _b, ...n }: any) => n) });
const eqPx = (a: any, b: any, i: number) => a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2];
async function work() {
  for (let j = queue.shift(); j && Date.now() < end; j = queue.shift()) {
    const scale = [1, 1.25, 2, 3][j.i % 4], platform = ['windows', 'ios', 'mac', 'android'][(j.i >> 2) % 4], scrolled = (j.i >> 4) % 3 === 1, inWindow = (j.i >> 4) % 3 === 2;
    const o: any = { scale, ...(j.i % 2 ? { target: platform } : {}), ...(scrolled ? { innerScroll: { root: [0, 260] } } : {}), ...(inWindow ? { rootInWindow: { window: [660, 240], root: [20, 60, 600, 110] } } : {}) };
    const sp = scrolled ? '<div style="height:260px"></div>' : '', wrap = (h: string) => `${sp}<div style="position:relative;height:110px;overflow:hidden">${h}</div>${sp}`;
    const html = wrap(j.html), note = (k: string, x = '') => console.log('CASE', k, x, JSON.stringify({ fam: j.fam, i: j.i, scale, platform, scrolled, inWindow, head: j.head, html: j.html }));
    const mv = (sel: string, css: string) => j.head + `<style>${sel}{${css}}</style>`, q = 0.25 / scale;
    try {
      const h: any = await snap(wh, html, { ...o, head: j.head }), b: any = await snap(wp, html, { ...o, head: j.head });
      r.pages++; fams[j.fam]++; if (h.dump.nodes.some((n: any) => n.blurred)) r.noted++;
      if (clean(h.dump) !== JSON.stringify(b.dump) || !read(h.png).data.equals(read(b.png).data) || !read(h.no).data.equals(read(b.no).data)) { r.dumpDiffers++; note('dumpDiffers'); }
      const P = (f: string) => judge(cp, f, h, b.dump, platform), H = (f: string) => judge(ch, f, h, h.dump, platform), X = (f: string) => judge(cx, f, h, h.dump, platform), N0 = (f: string) => judge(ch, f, h, h.dump, platform, false);
      if (P(h.png).ok && !H(h.png).ok) { r.equalRW++; note('equalRW'); }
      if (!P(h.no).ok && H(h.no).ok) { r.noLettersWR++; note('noLettersWR'); }
      if (j.i % 3 === 0) for (const [k, css] of [['movedFarWR', `translate:${one([1, 2, 5])}px 0`], ['colourWR', 'color:#0a0!important']]) { const m = await snap(wp, html, { ...o, head: mv('.t', css), noText: false }); if (!P(m.png).ok && H(m.png).ok) { r[k]++; note(k); } drop(m); }
      const m = await snap(wp, off(html), { ...o, head: off(j.head), noText: false }), mp = P(m.png).ok, mh = H(m.png).ok;
      if (!mp && mh) { r.missingWR++; note('missingWR'); }
      const n0 = N0(m.png);
      if (!n0.ok) { r.missingVisible++; if (mp) r.missingPassParent++; if (mh) { r.missingPassHead++; note('missingPassHead', `px ${n0.px}`); } }
      // Every letter a quarter of a device px aside, only where the blur changes no pixel.
      const a = await snap(wp, html, { ...o, head: mv('.t', `margin-left:${q}px!important`), noText: false });
      const [wi, mi] = [read(h.png), read(m.png)], f = mix(h.site + '-m.png', a.png, h.png, (x, y) => eqPx(wi, mi, (y * wi.width + x) * 4));
      if (P(f).ok) { r.mixPassParent++; if (!N0(f).ok) r.mixNeeds++; const v = H(f); if (!v.ok) { r.mixRW++; note('mixRW', `px ${v.px}`); } if (!X(f).ok) r.controlMixRW++; }
      // One text that no blur changes at all (drawn alone), moved as a whole with every blur in place.
      if (j.texts && (j.fam === 0 || j.fam > 3 || j.i % 3 === 1)) { const k = j.fam === 0 ? 1 : int(0, j.texts - 1), only = `<style>*,*::before,*::after{-webkit-text-fill-color:transparent!important}.t${k},.t${k} *{-webkit-text-fill-color:currentcolor!important}</style>`;
        const no = '<style>*,*::before,*::after{-webkit-text-fill-color:transparent!important}</style>';
        const im = await Promise.all([[j.head + only, html], [off(j.head) + only, off(html)], [j.head + no, html], [off(j.head) + no, off(html)]].map(([hd, ht]) => snap(wp, ht, { ...o, head: hd, noText: false })));
        const [on, of, bo, bf] = im.map((x) => read(x.png)); let touched = false, drawn = false; const hit = new Uint8Array(on.width * on.height);
        for (let i = 0; i < on.data.length; i += 4) { if (!eqPx(on, bo, i)) drawn = true; for (let c = 0; c < 3; c++) if (Math.abs(on.data[i + c] - of.data[i + c]) > Math.abs(bo.data[i + c] - bf.data[i + c]) + 1) { touched = true; hit[i >> 2] = 1; } }
        if (drawn && !touched) { r.soloTexts++; const t = await snap(wp, html, { ...o, head: mv(`.t${k}`, `margin-left:${q}px!important`), noText: false });
          if (P(t.png).ok) { r.soloPassParent++; if (!N0(t.png).ok) r.soloNeeds++; const v = H(t.png); if (!v.ok) { r.soloRW++; note('soloRW', `t${k} px ${v.px}`); } if (!X(t.png).ok) r.controlSoloRW++; } drop(t); }
        // A text that a blur reaches in part: only its letters where no blur changes IT (drawn alone, 2 px of room) are moved.
        if (drawn && touched) { const t = await snap(wp, html, { ...o, head: mv(`.t${k}`, `margin-left:${q}px!important`), noText: false }), g = h.site + '-m.png';
          const near = (x: number, y: number) => { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (hit[(y + dy) * on.width + x + dx]) return true; return false; };
          mix(g, t.png, h.png, (x, y) => !near(x, y)); r.partTexts++;
          if (P(g).ok) { r.partPassParent++; if (!N0(g).ok) r.partNeeds++; const v = H(g); if (!v.ok) { r.partRW++; note('partRW', `t${k} px ${v.px}`); } } drop(t); }
        drop(...im); }
      drop(h, b, m, a);
    } catch (e: any) { r.errors++; note('error', String(e).slice(0, 300)); }
  }
}
await Promise.all(Array.from({ length: Number(process.env.J ?? 3) }, work));
console.log('FAMPAGES', fams.join()); console.log('RESULT', JSON.stringify(r)); await done();
