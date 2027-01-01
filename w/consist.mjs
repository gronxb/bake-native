// node consist.mjs <rows json> <core folder> [side=head]: does a value fit the core's own boxes (own rect - corner of the holder - its border)?
import{readFileSync as r}from'fs';const J=f=>JSON.parse(r(f)),[,,R,O,S='head']=process.argv,P={},K={};
for(const f of 'author dir rnd page span mini aim'.split(' ')){try{for(const c of J(f+'.json'))P[c.id]=[f,c]}catch{}}
const core=f=>K[f]??=(()=>{const o={};for(const l of r(`${O}/core-${f}-${S}.tsv`,'utf8').trim().split('\n')){const[c,n,p,...v]=l.split('\t');(o[c]??={})[n]={p,v:v.map(Number)}}return o})();
const bw=(s,i)=>{const m=/border-width:([\d.]+)px ([\d.]+)px ([\d.]+)px ([\d.]+)px/.exec(s??'');return m?+m[i?1:4]:0};
const sum={};for(const b of J(R)){if(/\|window/.test(b.g)||!/offset(Left|Top)/.test(b.m))continue;const[f,c]=P[b.id],X=core(f)[b.id],i=b.m==='offsetTop'?1:0,by=new Map(c.nodes.map(n=>[n.n,n]));
 const moved=c.scroll?.length||/transform:(?!none)|sticky/.test(JSON.stringify(c.nodes)+c.page);let at=0,bo=0;
 if(b.q==='-')at=0;else if(['html','body','#root'].includes(b.q)){at=X.$.v[({html:0,body:1,'#root':2})[b.q]*4+i];if(b.q==='#root')bo=bw(/#root\{margin[^}]*\}/.exec(c.page)?.[0]??'',i)}else{at=X[b.q].v[i];bo=bw(by.get(b.q).s,i)}
 const own=b.rH[i]-at-bo,fit=v=>Math.abs(v-own)<=1;b.fitH=fit(b.H);b.fitP=fit(b.P);const k=`${b.k??''} | head fits own boxes ${b.fitH}, parent ${b.fitP}${moved?' (page with scroll/transform/sticky)':''}`;(sum[k]??=[]).push(`${b.id} ${b.n} ${b.m} C${b.C} P${b.P} H${b.H} own ${own}`)}
for(const[k,v]of Object.entries(sum).sort())console.log(v.length,k,'\n     ',v.slice(0,+(process.env.N??4)).join('\n      '));
