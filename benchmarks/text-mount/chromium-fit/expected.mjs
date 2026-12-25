// The lines of the 60 updates by the rule "a line is kept up to `over` steps of 1/64 device px wider than its box", with
// the font's own widths (measured at 1500 px). 0 is a host without the step, 1 is Chromium's rule.
import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const texts=Array.from({length:60},(_,u)=>Array.from({length:100},(_,r)=>updatedText(u+1,r))).flat();
const b=await chromium.launch({headless:true,args:['--force-device-scale-factor=1']});const p=await(await b.newContext({viewport:null})).newPage();
await p.setContent(`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}#s{white-space:pre;font:1500px R}</style><span id=s></span>`);await p.evaluate(()=>document.fonts.load('15px R'));
const r=await p.evaluate(texts=>{const m=new Map(),w=x=>{let v=m.get(x);if(v===undefined){s.textContent=x;v=Math.round(s.getBoundingClientRect().width/1.5)/1000*15;m.set(x,v)}return v};
return [1,2,2.625,3].map(d=>{const box=280*d*64;const n=(x,over)=>{let line='',k=1;for(const q of x.split(' ')){const c=line?line+' '+q:q;if(line&&Math.ceil(w(c)*d*64-1e-6)>box+over){k++;line=q}else line=c}return k};
const a=texts.map(x=>n(x,0)),e=texts.map(x=>n(x,1));const sum=l=>l.reduce((i,j)=>i+j);const per=l=>Array.from({length:60},(_,u)=>sum(l.slice(u*100,u*100+100)));
return {d,without:sum(a),rule:sum(e),texts:texts.flatMap((x,i)=>a[i]!==e[i]?[`R${i+100} ${a[i]}->${e[i]}`]:[]),updates:[10,19,20,36].map(u=>`${u}:${per(a)[u-1]}->${per(e)[u-1]}`)}})},texts);
for(const x of r)console.log(JSON.stringify(x));await b.close();
