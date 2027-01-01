import { ch, cp, done, drop, judge, mix, noted, snap, wh, wp } from './rlib.ts';
const P = (t: string, css = '', cls = 't') => `<p class="${cls}" style="margin:0;position:absolute;left:10px;top:20px;color:#1d1d1f;white-space:nowrap;text-rendering:geometricPrecision;font:18px/26px B;${css}">${t}</p>`;
const W = (x: string) => `<div style="position:relative;height:110px;overflow:hidden">${x}</div>`;
const S = 'A paragraph that is as wide as the page and has no blur in its middle part';
const B = 'backdrop-filter:blur(2px)', no = (h: string) => h.replace(/blur\([\d.]+px\)/g, 'blur(0px)');
const bx = (css: string, inner = '') => `<div style="position:absolute;${css}">${inner}</div>`;
const Q = '<style>.t{margin-left:.25px!important}</style>';
const Q3 = '<style>.on{margin-left:.25px!important}</style>';
const rows: any[] = [];
// region: [x0,y0,x1,y1] where the moved letters are taken; null: the blur is left out
async function moved(name: string, html: string, r: number[], scale = 1, o: any = {}) {
  const q = scale === 1 ? Q : `<style>.t{margin-left:${0.25 / scale}px!important}</style>`;
  const h: any = await snap(wh, W(html), { scale, ...o }), b: any = await snap(wp, W(html), { scale, ...o }), m = await snap(wp, W(html) + q, { scale, noText: false, ...o });
  const f = mix(h.site + '-m.png', m.png, h.png, (x, y) => x >= r[0] * scale && y >= r[1] * scale && x < r[2] * scale && y < r[3] * scale);
  rows.push([name, 'moved: head must PASS', { parent: judge(cp, f, h, b.dump).ok, head: judge(ch, f, h, h.dump).ok, without: judge(ch, f, h, h.dump, 'windows', false).ok, equal: judge(ch, h.png, h, h.dump).ok }]); drop(h, b, m);
}
async function missing(name: string, html: string, o: any = {}, off = no(html), head = o.head) {
  const h: any = await snap(wh, W(html), o), b: any = await snap(wp, W(html), o), m = await snap(wp, W(off), { ...o, head: head && no(head), noText: false });
  rows.push([name, 'missing: head must FAIL', { parent: judge(cp, m.png, h, b.dump).ok, head: judge(ch, m.png, h, h.dump).ok, without: judge(ch, m.png, h, h.dump, 'windows', false).ok, equal: judge(ch, h.png, h, h.dump).ok, noted: h.dump.nodes.map((n: any) => (n.blurred ? 'B' + noted(n).size : n.letters ? 'L' : '-')).join() }]); drop(h, b, m);
}
/** Only the elements of class `on` are moved, with the blur in place. */
async function onMoved(name: string, html: string, o: any = {}) {
  const h: any = await snap(wh, W(html), o), b: any = await snap(wp, W(html), o), m = await snap(wp, W(html) + Q3.replace('.25px', `${0.25 / (o.scale ?? 1)}px`), { ...o, noText: false });
  rows.push([name, 'letters on the box moved: head should PASS if the parent does', { parent: judge(cp, m.png, h, b.dump).ok, head: judge(ch, m.png, h, h.dump).ok, without: judge(ch, m.png, h, h.dump, 'windows', false).ok, noted: h.dump.nodes.map((n: any) => (n.blurred ? 'B' + noted(n).size : n.letters ? 'L' : '-')).join() }]); drop(h, b, m);
}
const ends = bx(`left:0;top:10px;width:50px;height:46px;${B}`) + bx(`left:560px;top:10px;width:50px;height:46px;${B}`), tint = bx('inset:0;background:#fff6');
for (const s of [1, 1.25, 2, 3]) { await moved(`A badges ${s}x`, P(S) + ends, [90, 0, 510, 110], s); await moved(`A tintBetween ${s}x`, P(S) + tint + ends, [90, 0, 510, 110], s); }
const para = P(`${S}. `.repeat(4), 'top:0;white-space:normal;width:580px');
for (const s of [1, 2]) await moved(`A multiline ${s}x`, para + bx(`left:0;top:0;width:60px;height:22px;${B}`) + bx(`left:300px;top:84px;width:60px;height:20px;${B}`), [0, 30, 600, 75], s);
await missing('A badges', P(S) + ends); await missing('A tintBetween', P(S) + tint + ends);
await missing('A multiline', para + bx(`left:0;top:0;width:60px;height:22px;${B}`) + bx(`left:300px;top:84px;width:60px;height:20px;${B}`));
const panel = (x: string, css = B) => bx(`inset:0;background:#fff6;${css}`, x);
for (const scale of [1, 1.25, 2, 3]) {
  await missing(`B gapInTitle ${scale}x`, P('Text behind it', 'left:120px') + panel(P('Total' + ' '.repeat(64) + '1,204', 'white-space:pre')), { scale });
  await missing(`B betweenLines ${scale}x`, P('Text behind it', 'top:38px') + panel(P('One line<br>and two', 'top:0;line-height:52px')), { scale });
}
const two = (a: string, b: string) => P('First words behind', 'top:4px') + P('Second words behind', 'top:70px') + bx(`inset:0 0 60px;background:#fff6;${a}`) + bx(`inset:60px 0 0;background:#fff6;${b}`);
await missing('C only the later one', two(B, B), {}, two(B, '')); await missing('C only the first one', two(B, B), {}, two('', B));
await missing('C same line, later', P('First words', '') + P('Second words', 'left:300px') + bx(`inset:0 50% 0 0;${B}`) + bx(`inset:0 0 0 50%;${B}`), {}, P('First words', '') + P('Second words', 'left:300px') + bx(`inset:0 50% 0 0;${B}`) + bx(`inset:0 0 0 50%`));
await missing('D inline', P(S) + bx(`inset:0;background:#fff6;${B} !important`));
for (const [n, css] of [['id', `#g{${B}!important}`], ['layer', `@layer a{#g{${B}!important}}`], ['two layers', `@layer z,a;@layer a{#g{${B}!important}}@layer z{#g{${B}!important}}`], ['before', `#g::before{content:"";position:absolute;inset:0;${B}!important}`], ['after in layer', `@layer a{#g::after{content:"";position:absolute;inset:0;${B}!important}}`]] as const)
  for (const where of ['head', 'body'])
    await missing(`D ${n} (${where})`, (where === 'body' ? `<style>${css}</style>` : '') + P(S) + '<div id="g" style="position:absolute;inset:0;background:#fff6"></div>', { head: where === 'head' ? `<style>${css}</style>` : '' });
await missing('D inline over none!important', `<style>#g{backdrop-filter:none!important}</style>` + P(S) + `<div id="g" style="position:absolute;inset:0;${B}!important"></div>`);
await missing('D variable', `<style>:root{--b:blur(2px)}</style>` + P(S) + `<div style="position:absolute;inset:0;backdrop-filter:var(--b)!important"></div>`);
await missing('D limit svg text', `<svg style="position:absolute;inset:0" width="600" height="110"><text x="10" y="40" font-family="B" font-size="18">${S}</text></svg>` + panel(''));
await missing('D limit shadow', P(S) + `<div id="h"></div><script>h.attachShadow({mode:'open'}).innerHTML='<div style="position:absolute;inset:0;${B}"></div>'</script>`);
for (const r of [0.2, 0.3, 0.4, 0.5, 0.75, 1]) await missing(`D radius ${r}`, P(S) + bx(`inset:0;backdrop-filter:blur(${r}px)`));
await missing('D letters right over', P(S) + panel(P('Some other words on it, over the letters')));
// My own suspicions.
const back = P('Words far behind that the card blurs', 'left:30px;top:24px');
for (const [n, t] of [['two levels: title partly below a header', 'A title on the card that is long enough to be seen here'], ['two levels: short', 'On the card itself, here']] as const) {
  const html = back + panel(P(t, 'top:22px', 't on')) + bx(`left:0;top:0;width:60px;height:110px;${B}`);
  await onMoved(n + ' (all its letters)', html);
  await moved(n + ' (only letters beside the header)', back.replace('class="t"', '') + panel(P(t, 'top:22px')) + bx(`left:0;top:0;width:60px;height:110px;${B}`), [80, 0, 600, 110]);
}
await moved('two levels: lines', P('Words far behind that the card blurs', 'left:30px;top:60px').replace('class="t"', '') + panel(P('First line of the card<br>second line of the card<br>third line of the card', 'top:4px')) + bx(`inset:0 0 80px;${B}`), [0, 40, 600, 110]);
const inp = (v: string) => `<input class="on" ${v} style="position:absolute;left:10px;top:16px;width:560px;height:34px;box-sizing:border-box;padding:0;border:0;background:transparent;color:#1d1d1f;font:18px/26px B">`;
await missing('placeholder behind a blur', inp('placeholder="A placeholder behind the panel"') + panel('')); await missing('value behind a blur', inp('value="A value behind the panel"') + panel(''));
await missing('placeholder on the panel, text behind its gap', P('Text behind it', 'left:300px') + panel(inp('placeholder="Search"')));
await missing('value on the panel, text behind its gap', P('Text behind it', 'left:300px') + panel(inp('value="Search"')));
await missing('textarea placeholder', `<textarea placeholder="A placeholder behind the panel" style="position:absolute;left:10px;top:16px;width:560px;height:60px;padding:0;border:0;background:transparent;font:18px/26px B"></textarea>` + panel(''));
await missing('fill color differs from color', P(S, 'color:#fff;-webkit-text-fill-color:#1d1d1f') + panel(''));
await missing('gradient text', P(S, 'background:linear-gradient(90deg,#c00,#00c);-webkit-background-clip:text;color:transparent') + panel(''));
await missing('text with a shadow', P(S, 'text-shadow:0 1px 2px #0008') + panel(''));
await missing('underlined', P(S, 'text-decoration:underline') + panel(''));
await missing('list marker', `<ul style="margin:0;position:absolute;left:30px;top:20px;font:18px/26px B"><li>${S}</li></ul>` + panel(''));
await missing('first-letter', `<style>.f::first-letter{font-size:30px;color:#c00}</style>` + P(S, '', 'f') + panel(''));
await missing('button, link', `<button style="position:absolute;left:10px;top:20px;border:0;background:none;padding:0;font:18px/26px B">${S}</button>` + panel(''));
await missing('scaled panel', `<div style="position:absolute;inset:0;transform:scale(2);transform-origin:0 0">${P('Words behind')}${panel('')}</div>`);
await missing('select', `<select style="position:absolute;left:10px;top:20px;border:0;appearance:none;background:none;font:18px/26px B"><option>${S}</option></select>` + panel(''));
await missing('light on dark', `<div style="position:absolute;inset:0;background:#111"></div>` + P(S, 'color:#eee') + bx(`inset:0;background:#0006;${B}`));
await missing('opacity', P(S, 'opacity:.5') + panel(''));
await missing('webkit prefix', P(S) + bx('inset:0;-webkit-backdrop-filter:blur(2px)'));
await missing('mixed filters', P(S) + bx('inset:0;backdrop-filter:blur(2px) saturate(1.8) brightness(1.05)'));
await missing('inside a window', P(S) + panel(''), { rootInWindow: { window: [700, 300], root: [40, 90, 600, 110] } });
await missing('border behind', P(S, 'border:1px solid #888') + panel(''));
let bad = 0;
for (const [n, w, r] of rows) { const need = w.includes('FAIL') ? r.head === false : r.head === true || r.parent === false; if (!need) bad++; console.log(need ? 'ok ' : 'BAD', n, '|', w, '|', JSON.stringify(r)); }
console.log('rows', rows.length, 'bad', bad); await done();
