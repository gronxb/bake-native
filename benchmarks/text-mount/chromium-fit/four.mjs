import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const rows=[1088,3677,1928,2075];const texts=rows.map(r=>updatedText(Math.floor(r/100),r%100));console.log(texts.join('\n'));
for(const d of [1,2,2.625,3]){const b=await chromium.launch({headless:true,args:[`--force-device-scale-factor=${d}`]});const p=await(await b.newContext({viewport:null})).newPage();
await p.setContent(`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}body{font:15px/20px R}#t{width:280px}</style><div id=t></div>`);await p.evaluate(()=>document.fonts.load('15px R'));
console.log(d,await p.evaluate(ts=>[devicePixelRatio,...ts.map(x=>{t.textContent=x;const n=Math.round(t.getBoundingClientRect().height/20);t.style.width='279.98px';const m=Math.round(t.getBoundingClientRect().height/20);t.style.width='280px';return n+' (279.98 px: '+m+')'})].join(' | '),texts));await b.close()}
