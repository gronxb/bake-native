// Smallest pages of each group, each with control pages: with a child, with pixels, with a given width.
const G = 'display:grid;', A = 'overflow:auto;', P = 'position:absolute;', B = 'display:block;', D = 'width:0;height:0;', W = 'flex-direction:row;flex-wrap:wrap;';
export const table = (vw) => { const o = [], p = (id, ...k) => o.push({ id, vw, vh: 160, steps: [], kids: k.map(([a, s]) => [a, s, {}]) });
  for (const [n, k] of [['none', []], ['dot', [D]], ['full', ['']]]) { const c = (i) => k.map((s) => [i, s]);
    p(`A page x ${n}`, [-1, `${G}grid-template-columns:200px 200px;grid-template-rows:30px 90px;`], ...c(0));
    p(`A own x no rows ${n}`, [-1, `${G}grid-template-columns:100px;width:66px;${A}`], ...c(0)); p(`A own x rows ${n}`, [-1, `${G}grid-template-columns:100px;grid-template-rows:20px;width:66px;${A}`], ...c(0));
    p(`A own y width 0 ${n}`, [-1, `${G}grid-template-rows:18px 22px;max-height:33px;width:0;${A}`], ...c(0)); p(`A in scroller y ${n}`, [-1, 'height:60px;' + A], [0, `${G}grid-template-rows:200px;height:20px;flex-shrink:0;`], ...c(1));
    for (const l of ['max-height:13px;padding:8px 11px;', 'max-height:13px;', 'max-height:13px;min-height:16px;']) for (const b of ['', B]) p(`F ${b}${l} ${n}`, [-1, P + b], [0, `${G}grid-template-rows:40px;${l}`], ...c(1));
    p(`F sibling ${n}`, [-1, P], [0, 'flex:1;'], [0, `${G}grid-template-rows:40px;max-height:13px;`], ...c(2));
    p(`F sibling after ${n}`, [-1, P], [0, `${G}grid-template-rows:40px;max-height:13px;`], [0, 'flex-grow:1;'], ...c(1));
    p(`F limit of parent, min 30% ${n}`, [-1, 'max-height:90px;'], [0, `${G}grid-template-rows:20px 9px;min-height:30%;`], [0, ''], [2, 'height:77px;'], ...c(1));
    p(`E rows two boxes ${n}`, [-1, P], [0, `${G}grid-template-rows:18px 22px;`], [0, `${G}aspect-ratio:2;`], ...c(2), ...c(1));
    p(`E placed ${n}`, [-1, P], [0, `${G}grid-template-rows:40px;aspect-ratio:3/4;align-self:flex-start;`], ...c(1));
    p(`E max-height ${n}`, [-1, B + 'width:max-content;'], [0, `${G}grid-template-columns:100px;max-height:13px;aspect-ratio:1;`], [0, 'width:50px;'], ...c(1));
    p(`Z min 40% ${n}`, [-1, `${G}justify-items:start;`], [0, W], [1, `${G}grid-template-columns:220px 1fr;`], [1, `${G}min-width:40%;`], ...c(2)); }
  for (const l of ['max-height:13px;padding:8px 11px;', 'max-height:13px;', 'max-height:13px;min-height:16px;']) p(`F plain block of 40 ${l}`, [-1, P], [0, l], [1, 'height:40px;flex-shrink:0;']);
  for (const m of ['minmax(10%,1fr)', 'minmax(0,1fr)', '1fr', 'minmax(28px,1fr)']) for (const [n, s, k] of [['page', P, 'width:333px;'], ['zero', P + 'left:0;max-width:60px;', 'width:100px;']]) { p(`B ${m} ${n}`, [-1, `${G}grid-template-columns:${m};${s}`], [0, k]); p(`B ${m} ${n} fit-content`, [-1, `${G}grid-template-columns:${m};width:fit-content;`], [0, k]); p(`B ${m} ${n} in 0`, [-1, 'width:0;position:relative;'], [0, `${G}grid-template-columns:${m};${s}`], [1, 'width:14px;']); }
  for (const r of ['aspect-ratio:3;', 'height:50px;', 'min-height:50px;', '']) for (const m of ['margin-bottom:12px;', 'margin-bottom:-14px;', 'margin-top:12px;', B + 'margin-bottom:12px;', 'height:20px;margin-bottom:12px;']) { p(`C ${r} ${m}`, [-1, ''], [0, B], [1, B + r], [2, m]); p(`C placed 100 ${r} ${m}`, [-1, B + P + 'width:100px;'], [0, B + r], [1, m]); }
  for (const c of ['minmax(0,1fr) minmax(0,1fr)', 'repeat(3,1fr)', 'minmax(120px,1fr) minmax(90px,2fr)']) for (const w of ['width:max-content;', 'width:fit-content;', 'justify-self:start;']) for (const q of ['align-items:flex-start;', B + 'width:max-content;']) { p(`D ${c} ${w} in ${q}`, [-1, ''], [0, q], [1, `${G}grid-template-columns:${c};${w}`], [2, W], [3, 'width:90px;height:12px;flex-shrink:0;'], [3, 'width:95px;height:12px;flex-shrink:0;']); }
  p('D one item 470', [-1, P + 'flex-direction:row;'], [0, B + 'width:max-content;'], [1, `${G}grid-template-columns:repeat(3,1fr);justify-self:start;`], [2, 'width:470px;flex-shrink:0;']);
  for (const h of ['height:26px;', 'height:1px;', 'min-height:26px;']) for (const m of ['margin-top:-3%;', 'margin-top:12%;', 'margin-top:-9px;', 'margin-top:36px;']) for (const k of ['height:77px;', 'height:15px;']) p(`X ${h} ${m} ${k}`, [-1, P + 'width:140px;'], [0, B], [1, B + h], [2, k + m]), p(`X auto ${h} ${m} ${k}`, [-1, P], [0, B], [1, B + h], [2, k + m + 'width:60px;']);
  p('Y ratio wins', [-1, `${B}height:9px;aspect-ratio:3;`], [0, `${G}grid-template-columns:100px;${A}`]); p('Y percent rows ratio', [-1, `${G}grid-template-rows:30% 15px;${P}min-width:30px;aspect-ratio:2;`], [0, P]);
  p('Y ratio column', [-1, P], [0, P], [1, `${G}grid-template-columns:auto minmax(0,1fr);`], [2, 'aspect-ratio:0.5;'], [2, 'width:3px;height:6px;']);
  for (const q of ['min-width:0;', '']) p(`Z auto 1fr auto ${q}`, [-1, 'position:fixed;'], [0, P], [1, `${G}grid-template-columns:auto 1fr auto;`], [2, ''], [2, q + 'padding:2px 11px;']);
  for (const n of ['', '1']) p(`Z 220 1fr border ${n}`, [-1, 'width:210px;'], [0, `${G}grid-template-columns:220px 1fr;align-self:flex-start;`], [1, ''], [1, 'border:2px solid;' + (n ? '' : 'overflow:hidden;')]);
  p('Z height over max-height', [-1, 'position:fixed;'], [0, B + 'height:26px;max-height:0;'], [1, 'margin-top:5px;'], [0, `${G}grid-template-rows:26px 26px;`]);
  p('Z auto-fit placed', [-1, `${G}grid-template-columns:repeat(auto-fit,minmax(60px,1fr));${P}`], [0, 'width:140px;']);
  return o; };
