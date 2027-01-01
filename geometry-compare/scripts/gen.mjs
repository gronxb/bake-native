// node gen.mjs <seed> <count> <out.json>: trees of boxes that both engines can mount.
import fs from 'fs';
const [seed0,count,out]=[+process.argv[2],+process.argv[3],process.argv[4]];
let s=seed0>>>0;const rnd=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296};
const p=x=>rnd()<x, int=(a,b)=>a+Math.floor(rnd()*(b-a+1)), pick=a=>a[int(0,a.length-1)];
let id=0,n=0;const calm=process.argv[5]==='calm';
const kinds=(o)=>Object.entries(o).filter(([k,v])=>v).map(([k])=>k);
function box(st){ // border, padding, margin
  if(p(.35)) st.push(`border:solid red;border-width:${int(0,7)}px ${int(0,7)}px ${int(0,7)}px ${int(0,7)}px`);
  if(p(.3)) st.push(`padding:${int(0,9)}px ${int(0,9)}px ${int(0,9)}px ${int(0,9)}px`);
  if(p(.3)) st.push(`margin:${int(0,20)}px ${int(0,9)}px ${int(0,9)}px ${int(0,20)}px`);
}
function pos(st,inScroll){
  const r=rnd();
  if(r<.5) return 'static';
  if(r<.68){st.push(`position:relative;left:${int(-5,12)}px;top:${int(-5,12)}px`);return 'relative'}
  if(r<.83){st.push(`position:absolute`+(p(.8)?`;left:${int(0,40)}px;top:${int(0,40)}px`:p(.5)?`;right:${int(0,20)}px;bottom:${int(0,20)}px`:''));return 'absolute'}
  if(r<.93){st.push(`position:fixed;left:${int(0,40)}px;top:${int(0,40)}px`);return 'fixed'}
  st.push(`position:sticky;top:${int(0,9)}px`);return 'sticky';
}
const word=()=>Array.from({length:int(1,8)},()=>'abcdefghij'[int(0,9)]).join('');
const text=()=>({k:'#',text:Array.from({length:int(1,4)},word).join(' ')});
const size=(st,small)=>{const m=small?30:160;
  const r=rnd(); if(r<.55) st.push(`width:${int(1,m)}px`); else if(r<.7) st.push(`width:${pick([25,50,100])}%`);
  const q=rnd(); if(q<.55) st.push(`height:${int(1,small?20:90)}px`); else if(q<.6) st.push(`height:${pick([25,50])}%`);};
function node(k,st,c,extra){n++;return{k,id:id++,s:st.join(';'),c:c||[],...extra}}
function span(d){ // an element inside a paragraph
  const st=[];const r=rnd();
  const disp=calm&&r>.55&&r<.97?(r<.75?'':'inline-flex'):r<.4?'':r<.55?'inline-block':r<.7?'inline-flex':r<.82?'block':r<.9?'inline':r<.95?'flex':'none';
  if(disp) st.push('display:'+disp);
  if(p(.25)) box(st);
  if(p(.5)) st.push(`width:${int(8,60)}px;height:${pick([12,12,20,30])}px`);
  if(p(.2)) st.push(pick(['position:absolute','position:absolute;left:5px;top:7px','position:relative','position:relative;left:4px;top:3px','position:fixed;left:9px;top:8px']));
  if(p(.1)) st.push('box-sizing:border-box');
  const c=[];if(p(.8)||d>2)c.push(text());
  while(d<3&&p(.4)){c.push(inline(d+1));if(p(.4))c.push(text())}
  return node('t',st,c);
}
function replaced(){const st=[`width:${int(5,40)}px`,`height:${int(5,30)}px`];if(p(.3))box(st);if(p(.1))st.push('position:absolute;left:3px;top:4px');return node(pick(['i','n']),st)}
function inline(d){const r=rnd();return r<.84?span(d):r<.94?replaced():view(Math.max(d+2,3),{})}
function paragraph(d){const st=[];box(st);if(p(.5))size(st);pos(st);if(p(.06))st.push('display:'+pick(['flex','inline-flex','block']));if(p(.2))st.push('direction:rtl');
  const c=[];if(p(.8))c.push(text());let m=int(0,3);while(m--){c.push(inline(1));if(p(.5))c.push(text())}
  return node('t',st,c)}
function modal(d){const st=['margin:0;padding:0'];if(p(.5)){st.pop();box(st)}
  st.push('display:flex;flex-direction:column;box-sizing:border-box;position:fixed;top:0;right:0;bottom:0;left:0;width:100vw;height:100dvh');
  return node('m',st,kidsOf(d+1,{}))}
function list(d){const st=[`width:${int(50,200)}px;height:${int(40,110)}px;flex-shrink:0`];if(p(.4))st.push('position:relative');if(p(.3))st.push(`border:${int(1,5)}px solid red`);if(p(.3))st.push(`margin:${int(1,30)}px`);
  const rows=int(1,5);const c=Array.from({length:rows},()=>node('r',['height:40px;flex-shrink:0'+(p(.2)?';position:relative':'')],p(.75)?[any(d+2)]:[]));
  return node('l',st,c,{rows,scroll:p(.4)?[0,int(1,80)]:null})}
function scroller(d){const st=[`overflow:auto;width:${int(40,160)}px;height:${int(30,100)}px;flex-shrink:0`];box(st);pos(st);const rtl=p(.3);if(rtl)st.push('direction:rtl');if(p(.15))st.push('flex-direction:column-reverse');
  const rev=st.at(-1)==='flex-direction:column-reverse';
  const big=node('v',[`width:${int(50,300)}px;height:${int(50,300)}px;flex-shrink:0`],kidsOf(d+1,{}));
  return node('v',st,[...(p(.4)?[view(d+2,{})]:[]),big,...(p(.3)?[view(d+2,{})]:[])],{scroll:p(.6)?[(rtl?-1:1)*int(0,60),(rev?-1:1)*int(0,60)]:null})}
function view(d,o){const st=[];box(st);size(st);pos(st);if(p(.5))st.push('flex-shrink:0');
  if(p(.15))st.push('flex-direction:row');if(p(.05))st.push('display:none');if(p(.06))st.push('display:block');if(p(.05))st.push('visibility:hidden');
  if(p(.1))st.push(pick(['transform:translate(7px,3px)','transform:scale(1.5)','backdrop-filter:blur(2px)']));if(p(.08))st.push('direction:rtl');
  if(p(.15))st.push('align-items:'+pick(['center','flex-start','flex-end']));if(p(.1))st.push('justify-content:center');
  return node('v',st,d<5?kidsOf(d+1,o):[])}
function kidsOf(d,o){const c=[];let m=d>5?0:int(0,3);while(m--)c.push(any(d,o));return c}
function any(d){const r=rnd();if(d>5)return view(9,{});return r<.5?view(d,{}):r<.72?paragraph(d):r<.8?scroller(d):r<.87?list(d):r<.94?modal(d):replaced()}
const trees=[];
for(let i=0;i<count;i++){id=0;const m=p(.3)?int(1,20):0;const pb=p(.1)?';padding:5px 0 0 7px':'';
  const c=Array.from({length:int(1,4)},()=>any(1));const removed=p(.15)&&id>1?[int(0,id-1)]:[];
  trees.push({body:`margin:${m}px${pb}`,c,removed,n:id})}
if(process.argv[6]==='frac'){const f=t=>{if(t.s)t.s=t.s.replace(/(\d+)px/g,(m,a)=>p(.5)?a+'.'+pick([25,3,5,6,75])+'px':m);(t.c||[]).forEach(f)};trees.forEach(f)}
fs.writeFileSync(out,JSON.stringify(trees));fs.writeFileSync(out+'.1',trees.map(t=>JSON.stringify(t)).join('\u0001'));console.log(count+' trees, '+n+' elements');
