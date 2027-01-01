// Which kinds of text can lie behind a missing blur and still pass at the head? One line for each kind: visible / parent passes / head passes.
import { ch, cp, done, drop, judge, snap, wh, wp } from './rlib.ts';
const S = 'Wide words that are behind it', at = (f: string) => `position:absolute;left:10px;top:20px;margin:0;padding:0;border:0;white-space:nowrap;background:transparent;text-rendering:geometricPrecision;font:${f} B`;
const kinds: Record<string, (f: string) => string> = {
  text: (f) => `<p style="${at(f)};color:#1d1d1f">${S}</p>`,
  placeholder: (f) => `<input placeholder="${S}" style="${at(f)};width:560px;height:44px">`,
  'placeholder dark': (f) => `<style>.p::placeholder{color:#1d1d1f;opacity:1}</style><input class="p" placeholder="${S}" style="${at(f)};width:560px;height:44px">`,
  value: (f) => `<input value="${S}" style="${at(f)};color:#1d1d1f;width:560px;height:44px">`,
  'textarea value': (f) => `<textarea style="${at(f)};color:#1d1d1f;width:560px;height:60px">${S}</textarea>`,
  select: (f) => `<select style="${at(f)};color:#1d1d1f;appearance:none"><option>${S}</option></select>`,
  'fill not color': (f) => `<p style="${at(f)};color:#1d1d1f;-webkit-text-fill-color:#c22">${S}</p>`,
  'white color, dark fill': (f) => `<p style="${at(f)};color:#fff;-webkit-text-fill-color:#1d1d1f">${S}</p>`,
  stroke: (f) => `<p style="${at(f)};color:#1d1d1f;-webkit-text-stroke:1px #1d1d1f">${S}</p>`,
  'own text beside elements': (f) => `<p style="${at(f)};color:#1d1d1f">Wide words <b>that are</b> behind it</p>`,
  'list marker': (f) => `<ol style="${at(f)};left:40px;color:#1d1d1f"><li>${S}</li></ol>`,
  'content of ::before only': (f) => `<style>.c::before{content:"${S}"}</style><p class="c" style="${at(f)};color:#1d1d1f"></p>`,
  'visibility: child shown': (f) => `<div style="visibility:hidden"><p style="${at(f)};visibility:visible;color:#1d1d1f">${S}</p></div>`,
  rotated: (f) => `<p style="${at(f)};color:#1d1d1f;transform:rotate(2deg)">${S}</p>`,
  upright: (f) => `<p style="${at(f)};color:#1d1d1f;writing-mode:vertical-rl;top:0">Wide word</p>`,
};
const jobs = Object.entries(kinds).flatMap(([k, h]) => [1, 2, 3].flatMap((scale) => [['18px/26px', 2], ['bold 32px/40px', 4]].map(([f, r]) => ({ k, h, scale, f: f as string, r }))));
const out = new Map<string, number[]>();
await Promise.all(Array.from({ length: 5 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) { const html = (b: string) => `<div style="position:relative;height:110px;overflow:hidden">${j.h(j.f)}<div style="position:absolute;inset:0;background:#fff6;backdrop-filter:blur(${b})"></div></div>`, o = { scale: j.scale };
  const h: any = await snap(wh, html(j.r + 'px'), o), b: any = await snap(wp, html(j.r + 'px'), o), m = await snap(wp, html('0px'), { ...o, noText: false });
  const v = out.get(j.k) ?? [0, 0, 0, 0, 0]; v[0]++; if (!judge(ch, m.png, h, h.dump, 'windows', false).ok) v[1]++; if (judge(cp, m.png, h, b.dump).ok) v[2]++; if (judge(ch, m.png, h, h.dump).ok) { v[3]++; console.log('PASSES at head', j.k, j.f, j.scale); } if (h.dump.nodes.some((n: any) => n.blurred)) v[4]++; out.set(j.k, v); drop(h, b, m); } }));
for (const [k, v] of out) console.log(k, '| rows, visible, passes at parent, passes at head, noted:', v.join(' ')); await done();
