import { ch, cp, done, judge, mix, snap, wh, wp } from './rlib.ts';
const S = 'A paragraph that is as wide as the page and has no blur in its middle part';
const H = (m: number) => `<div style="position:relative;height:110px;overflow:hidden"><p style="margin:0;position:absolute;left:10px;top:20px;margin-left:${m}px;color:#1d1d1f;white-space:nowrap;text-rendering:geometricPrecision;font:18px/26px B">${S}</p>` + ['0', '560px'].map((l) => `<div style="position:absolute;left:${l};top:10px;width:50px;height:46px;backdrop-filter:blur(2px)"></div>`).join('') + '</div>';
await Promise.all([1.25, 1.5].map(async (scale) => { const h: any = await snap(wh, H(0), { scale }), b: any = await snap(wp, H(0), { scale });
  for (const d of [0.1, 0.2, 0.25, 0.3]) { const m = await snap(wp, H(d), { scale, noText: false }); const f = mix(h.site + `-m${d}.png`, m.png, h.png, (x) => x >= 90 * scale && x < 510 * scale); console.log(scale, d, JSON.stringify({ parent: judge(cp, f, h, b.dump), head: judge(ch, f, h, h.dump), without: judge(ch, f, h, h.dump, 'windows', false).ok })); } }));
await done();
