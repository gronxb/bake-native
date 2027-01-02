import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2],'utf8')),S=(a,k)=>Math.round(a.reduce((x,c)=>x+(c[k]??0),0));
console.log('errors',r.filter(c=>c.error).map(c=>c.v+c.t+c.error).slice(0,5));
const line=(n,a)=>{const d={};for(const c of a){const k=c.shotsBase+'>'+c.shots;d[k]=(d[k]||0)+1}console.log(n,a.length,'cells captures',S(a,'shotsBase'),'>',S(a,'shots'),'ms',S(a,'msBase'),'>',S(a,'ms'),JSON.stringify(d))};
for(const t of ['ios','mac','android','windows'])line(t,r.filter(c=>c.t===t));
for(const v of new Set(r.map(c=>c.v)))line(v,r.filter(c=>c.v===v));
line('all',r);line('without app-backdrop-text',r.filter(c=>c.v!=='app-backdrop-text'));
