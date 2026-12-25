// Per update (100 texts): Chromium, and "breaks above exactly 280 px" with the effect of a line less or more near the edge.
import {createRequire} from 'node:module';import {readFileSync,writeFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const texts=Array.from({length:60},(_,u)=>Array.from({length:100},(_,r)=>updatedText(u+1,r))).flat();const b=await chromium.launch({headless:true});const p=await(await b.newContext({deviceScaleFactor:2.625})).newPage();
await p.setContent(`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}body{font:15px/20px R}#t{width:280px}#s{white-space:pre;font-size:1500px}</style><div id=t></div><span id=s></span>`);
await p.evaluate(()=>document.fonts.load('15px R'));
const r=await p.evaluate(texts=>{const m=new Map(),w=x=>{let v=m.get(x);if(v===undefined){s.textContent=x;v=s.getBoundingClientRect().width/100;m.set(x,v)}return v};
const g=(x,box)=>{let line='',k=1;for(const q of x.split(' ')){const c=line?line+' '+q:q;if(line&&w(c)>box){k++;line=q}else line=c}return k};
return texts.map(x=>{t.textContent=x;const o=[Math.round(t.getBoundingClientRect().height/20)];for(const box of [280,279.5,279.9,279.95,279.98,280.02001,280.03,280.049,280.06,280.1,280.5,283])o.push(g(x,box));return o})},texts);
writeFileSync('sums.json',JSON.stringify(r));await b.close();console.log('ok',r.length);
