// How many steps of 1/64 device px may a line be wider than its box? Fixed font size, a real device scale, and a box that is moved in whole steps.
import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const texts=Array.from({length:400},(_,i)=>updatedText(1+Math.floor(i/100),i%100).split(' ').slice(0,4));
const run=async d=>{const b=await chromium.launch({headless:true,args:[`--force-device-scale-factor=${d}`]});const p=await(await b.newContext({viewport:null})).newPage();
await p.setContent(`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}body{font:15px/20px R;margin:0}#s{white-space:pre;font-size:1500px}</style><div id=t></div><span id=s></span>`);
await p.evaluate(()=>document.fonts.load('15px R'));
const r=await p.evaluate(([texts,d])=>{const w=x=>{s.textContent=x;return s.getBoundingClientRect().width/100};const out={};
for(const q of texts)for(const last of [true,false]){const c=q.slice(0,3).join(' ');s.style.fontSize="15px";s.textContent=c;const v=Math.round(s.getBoundingClientRect().width*d*64);t.textContent=last?c:c+' '+q[3];const node=t.firstChild,g=document.createRange();g.setStart(node,c.length-1);g.setEnd(node,c.length);
 for(const k of [1,0,-1,-2]){const n=Math.floor(v)+k;t.style.width=(n+.25)/64/d+'px';const kept=g.getBoundingClientRect().top-t.getBoundingClientRect().top<15;const key="rounded up "+(v-n)+" over";const e=(out[last?'last line':'inner line']??={});(e[key]??=[0,0])[kept?0:1]++}}
return [devicePixelRatio,out]},[texts,d]);await b.close();return r};
const res=await Promise.all([1,2,2.625,3].map(run));
for(const [d,o] of res)for(const k in o)console.log('dpr',d,k,Object.entries(o[k]).sort((a,b)=>a[0]-b[0]).map(([s,[a,b]])=>`${s}:${a}/${b}`).join(' '));
