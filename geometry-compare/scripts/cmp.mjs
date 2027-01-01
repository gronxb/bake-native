// node cmp.mjs <name> <bin> [dpr]: what Chromium says against what the core says before (`old`) and now.
import fs from 'fs';const [,,name,bin,dpr='']=process.argv;const R=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url)));
const T=R('../data/'+name+'.json'),C=R(`../data/${name}.chrome${dpr}.json`),N=R(`../native/${name}.${bin}.json`);
const M=['offsetLeft','offsetTop','offsetWidth','offsetHeight','clientLeft','clientTop','clientWidth','clientHeight','offsetParent'];
const ag={rr:0,wr:0,ww:0,rw:0};const near=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<.6);
const c={rr:0,wr:0,ww:0,rw:0},by={},bad=[],wrong={};let rawDiff=0,els=0;
T.forEach((t,i)=>{const nodes=[];(function w(n,p){if(n.k==='#')return;n.p=p;nodes[n.id]=n;n.c.forEach(x=>w(x,n))})({k:'root',c:t.c,id:-1},null);
 for(const n of nodes){els++;const ch=C[i][n.id].map(v=>v==='#root'?'root':v),o=N[i].old[n.id],w=N[i].now?.[n.id]??o;
  if(JSON.stringify(o.raw)!==JSON.stringify(w.raw))rawDiff++;
  const same=id=>{const r=N[i].old[id].raw.slice(0,4);return near(C[i][id].slice(9),r)||bin.endsWith('.win')&&near(C[i][id].slice(9),[r[0]-13,r[1]-29,r[2],r[3]])}; let agree=same(n.id)&&!(typeof w.m[8]==='number'&&!same(w.m[8]))&&!(typeof ch[8]==='number'&&!same(ch[8]));
  M.forEach((m,j)=>{const a=String(ch[j])===String(o.m[j]),b=String(ch[j])===String(w.m[j]);const k=(a?'r':'w')+(b?'r':'w');c[k]++;if(agree)ag[k]++;(by[m]??={rr:0,wr:0,ww:0,rw:0})[k]++;
   if(a&&!b)bad.push({agree,i,id:n.id,m,ch:ch[j],was:o.m[j],is:w.m[j],s:n.s,k:n.k,chain:(function f(x){return x.p?f(x.p)+' > '+x.k+x.id+'{'+x.s+'}':'root'})(n)});
   if(!a&&!b&&agree){let kind=n.kind??(()=>{const anc=[];for(let x=n;x;x=x.p)anc.push(x);const inText=anc.slice(1).some(x=>x.k==='t');return (n.k==='t'&&inText?'span':n.k)+(inText?' in text':'')})();const sizeOff=Math.abs(ch[2]-w.m[2])+Math.abs(ch[3]-w.m[3])>0;const key=`${m} ${kind}${sizeOff?' (size differs too)':''}`;wrong[key]??={n:0,ex:[]};wrong[key].n++;if(wrong[key].ex.length<2)wrong[key].ex.push({i,id:n.id,ch:ch[j],is:w.m[j]})}})}});
console.log(`${T.length} trees, ${els} elements, ${els*9} values; rect/scroll values that differ: ${rawDiff} elements`);
console.log(`right before, right now ${c.rr} | wrong, right ${c.wr} | wrong, wrong ${c.ww} | RIGHT, WRONG ${c.rw}`);
console.log(`only boxes (and offsetParents) whose rectangle is Chromium's: ${ag.rr} | ${ag.wr} | ${ag.ww} | RIGHT, WRONG ${ag.rw}`);
if(process.env.BY)console.table(by);
bad.sort((a,b)=>b.agree-a.agree);for(const b of bad.slice(0,+process.env.BAD||6))console.log(b.agree?'SAME BOX':'other box',b.i,b.id,b.m,'chromium',b.ch,'before',b.was,'now',b.is,'\n   ',b.chain);
if(process.env.WW)for(const [k,v] of Object.entries(wrong).sort((a,b)=>b[1].n-a[1].n).slice(0,+process.env.WW))console.log(v.n,k,JSON.stringify(v.ex));
