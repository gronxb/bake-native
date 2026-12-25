import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const line='R1928 magakava kebakaven kavagezans',l2='R1088 madavepa kezavapen kasavasans';
const html=`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}body{font:15px/20px R}#t{width:280px}#s{white-space:pre}</style><div id=t></div><span id=s></span>`;
const open=async(d,emu,args=[])=>{const b=await chromium.launch({headless:true,args:emu?args:[`--force-device-scale-factor=${d}`,...args]});const p=await(await b.newContext(emu?{deviceScaleFactor:d}:{viewport:null})).newPage();await p.setContent(html);await p.evaluate(()=>document.fonts.load('15px R'));return [b,p]};
const jobs=[[1],[2],[2.5],[2.625],[2.75],[3],[3.5],[2.625,1]].map(async([d,e])=>{const [b,p]=await open(d,e);const r=await p.evaluate(ls=>ls.map(x=>{s.style.fontSize='15px';s.textContent=x;const a=s.getBoundingClientRect().width;s.style.fontSize='1500px';return a.toFixed(4)+' (exact '+(s.getBoundingClientRect().width/100).toFixed(4)+')'}).join(' | '),[line,l2]);await b.close();return `${d}${e?' emulated':''}: ${r}`});
for(const j of await Promise.all(jobs))console.log(j);
// The same device size as a CSS size at scale 1.
const [b,p]=await open(1);console.log('scale 1, width / size * 15:',await p.evaluate(x=>[30,37.5,39,39.25,39.375,39.4,39.5,40,41.25,45].map(z=>{s.style.fontSize=z+'px';s.textContent=x;return z+':'+(s.getBoundingClientRect().width/z*15).toFixed(4)}).join(' '),line));
console.log('geometricPrecision 39.375:',await p.evaluate(x=>{s.style.textRendering='geometricPrecision';s.style.fontSize='39.375px';s.textContent=x;return s.getBoundingClientRect().width/39.375*15},line));await b.close();
