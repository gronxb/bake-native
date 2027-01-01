// node list55.mjs <nowin|win>: each value that was right at the parent commit and is wrong now.
import fs from 'fs';const w=process.argv[2];const R=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url)));
const M=['offsetLeft','offsetTop','offsetWidth','offsetHeight','clientLeft','clientTop','clientWidth','clientHeight','offsetParent'];
const near=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<.6);const rows=[];let n=0,parentDiff=0,sameBox=0;const why={};
for(const [g,d,s] of [['g1','',1],['g2','',1],['g3','2',2],['g4','2.625',2.625]]){
 const T=R(`../data/${g}.json`),C=R(`../data/${g}.chrome${d}.json`),B=R(`../native/${g}.base.${w}.json`),N=R(`../native/${g}.mine.${w}.json`);
 T.forEach((t,i)=>{const nodes=[];(function f(x,p){if(x.k==='#')return;x.p=p;nodes[x.id]=x;x.c.forEach(y=>f(y,x))})({k:'root',c:t.c,id:-1},null);
  const name=id=>typeof id==='number'?nodes[id].k+id:String(id);
  const box=id=>{const r=B[i].old[id].raw.slice(0,4),c=C[i][id].slice(9);return {ok:near(c,r)||w==='win'&&near(c,[r[0]-13,r[1]-29,r[2],r[3]]),t:`native ${r.map(v=>+v.toFixed(3))} / chromium ${c.map(v=>+v.toFixed(3))}`}};
  for(const x of nodes){const ch=C[i][x.id].map(v=>v==='#root'?'root':v),o=B[i].old[x.id].m,now=N[i].now[x.id].m;
   if(String(o)!==String(N[i].old[x.id].m))parentDiff++;
   M.forEach((m,j)=>{n++;if(String(ch[j])!==String(o[j])||String(ch[j])===String(now[j]))return;
    const off=[];if(!box(x.id).ok)off.push(['element',x.id]);
    for(const id of new Set([now[8],ch[8]]))if(typeof id==='number'&&!box(id).ok)off.push(['offsetParent',id]);
    if(!off.length)sameBox++;const k=off.map(a=>a[0]).join('+');why[k]=(why[k]||0)+1;
    const v=q=>j===8?name(q):q;
    rows.push([g,s,i,name(x.id),m,v(o[j]),v(now[j]),v(ch[j]),off.map(([a,id])=>`${a} ${name(id)}: ${box(id).t}`).join(' ; '),(function h(y){return y.p?h(y.p)+' > '+y.k+y.id+'{'+y.s+'}':'root'})(x)])})}})}
console.log(['set','scale','tree','element','member','parent','now','chromium','boxes not at Chromium\'s place [x,y,w,h]','path'].join('\t'));for(const r of rows)console.log(r.join('\t'));
console.error(w,rows.length,'rows of',n,'values; on the same box',sameBox,'; elements where the parent commit and the old path differ',parentDiff,why);
