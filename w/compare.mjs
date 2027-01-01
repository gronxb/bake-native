// node compare.mjs <out folder> [swap]: every member of every element, parent and head against Chromium
import { readFileSync as rd, writeFileSync } from 'node:fs';
import { installElementApi } from '../tree/packages/core/src/element-api.js';import { createGeometryReader } from '../tree/packages/core/src/signal/geometry.js';
const [,,OUT,swap]=process.argv,J=f=>JSON.parse(rd(f)),T=.51,M=['offsetLeft','offsetTop','offsetWidth','offsetHeight','clientLeft','clientTop','clientWidth','clientHeight','offsetParent'];
const read=(F,win,side)=>{const core={};for(const l of rd(`${OUT}/core-${F}${win}-${side}.tsv`,'utf8').trim().split('\n')){const[c,n,p,...v]=l.split('\t');(core[c]??={})[n]={p,v:v.map(Number)}}
 for(const ns of Object.values(core)){const names=Object.keys(ns).filter(n=>n!=='$'),nodes=new Map(),byKey=new Map();names.forEach((n,i)=>{const r={id:i,handle:{n},destroyed:false};nodes.set(i,r);byKey.set(i+1,r)});
  const g=createGeometryReader({bn:{elementGeometry:h=>{const{p,v}=ns[h.n];return[...v,0,0,0,0,p==='-'?0:names.indexOf(p)+1]}},nodes,byKey,rootRec:nodes.get(0)}),el=id=>Object.assign(Object.create(api.proto),{id}),api=installElementApi({__bakeElement:(o,id)=>g.readElementGeometry(id)},el);
  names.forEach((n,i)=>{const e=el(i),q=e.offsetParent;ns[n].m=M.map(k=>k==='offsetParent'?(q?names[q.id]:'-'):e[k]+0);ns[n].r=ns[n].v.slice(0,4)})}return core};
const near=(a,b,k=4)=>a.slice(0,k).every((x,i)=>Math.abs(x-b[i])<=T);const bad=[],tot={};let layoutDiff=0;
for(const F of(process.env.FILES??'author dir rnd page span mini aim').split(' '))for(const win of['','-win']){let H,P;try{H=read(F,win,swap?'parent':'head');P=read(F,win,swap?'head':'parent')}catch(e){console.log(F,win,String(e).slice(0,90));continue}const C=J(`chromium-${F}.json`);
 for(const c of J(F+'.json')){const g=`${F}${c.kind&&F!=='dir'?': '+c.kind:''}|${win?'window':'no window'}`,t=tot[g]??={pages:0,values:0,PH:0,pH:0,ph:0,clean:0,ownOnly:0,elsewhere:0,cleanPH:0,cleanpH:0,cleanph:0};t.pages++;
  const X=C[c.id],h=H[c.id],p=P[c.id],by=new Map(c.nodes.map(n=>[n.n,n])),I={html:0,body:1,'#root':2},box=i=>h.$.v.slice(i*4,i*4+4);
  const contents=n=>/display:contents/.test(by.get(n)?.s??'');
  for(const n of c.nodes){if(n.tag==='run')continue;const x=X[n.n],a=h[n.n],b=p[n.n],w=[...x.m,x.p];if(JSON.stringify([a.r,h.$.v])!==JSON.stringify([b.r,p.$.v]))layoutDiff++;
   const own=near(x.r,a.r);let par=true;if(x.p==='root')par=near(X.$.b[I[x.q]],box(I[x.q]),2);else if(x.p!=='-')par=near(X[x.p].r,h[x.p].r);if(a.m[8]!=='-'&&a.m[8]!=='root'&&a.m[8]!==x.p)par&&=near(X[a.m[8]].r,h[a.m[8]].r);
   let around=true,who=[];for(let q=n.p;q!=='root';q=by.get(q).p)if(!contents(q)&&!near(X[q].r,h[q].r)){around=false;who.push(q)}for(const i of[0,1,2])if(!(i&&X.$.b[i].every(v=>v===0))&&!near(X.$.b[i],box(i),3)){around=false;who.push(['html','body','#root'][i])}
   const clean=own&&par&&around;w.forEach((v,i)=>{t.values++;const P1=b.m[i]===v,H1=a.m[i]===v,k=(P1?'P':'p')+(H1?'H':'h');if(k!=='Ph'){t[k]++;if(clean)t['clean'+k]++}else{const s=clean?'clean':own?'ownOnly':'elsewhere';t[s]++;bad.push({s,own,par,around,who,g,id:c.id,n:n.n,tag:n.tag,m:M[i],C:v,P:b.m[i],H:a.m[i],q:x.q,rC:x.r,rH:a.r,size:c.nodes.length,page:c.page,dpr:c.dpr??1,path:(()=>{const o=[];for(let q=n;q;q=by.get(q.p))o.unshift(`${q.n}{${q.s.replace(';box-sizing:border-box;flex-shrink:0','')}}${q.t?'"'+q.t+'"':''}`);return o.join(' > ')})()})}})}}}
console.log('elements whose rectangle or page boxes differ between parent and head:',layoutDiff);console.table(tot);
const sum={};for(const t of Object.values(tot))for(const[k,v]of Object.entries(t))sum[k]=(sum[k]??0)+v;console.log('SUM',JSON.stringify(sum));
bad.sort((a,b)=>a.size-b.size);writeFileSync(`${swap?'swap-':''}bad.json`,JSON.stringify(bad,null,1));
const seen={};for(const b of bad){if(b.s==='elsewhere'&&!process.env.ALL)continue;const k=[b.s,b.g.replace(/\|.*/,''),b.m,b.par,b.around].join();seen[k]??=[0,b];seen[k][0]++}
if(!swap)for(const[k,[n,b]]of Object.entries(seen))console.log(n,k,'e.g.',b.id,b.n,'C',b.C,'P',b.P,'H',b.H,'holder',b.q,'rect C',b.rC.join(),'core',b.rH.join(),'off:',b.who.join(),'\n   page',b.page.slice(0,400),'\n   ',b.path.slice(0,700));
