import { chromium } from 'playwright'; import { readFileSync, writeFileSync } from 'node:fs';
const D='/rv1733/',TTF=readFileSync('/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf').toString('base64'),PX='data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const br={};for(const F of process.argv.slice(2)){const cases=JSON.parse(readFileSync(`${D}${F}.json`,'utf8')),out={},pages={};
for(const c of cases){const d=c.dpr??1;if(!pages[d]){br[d]??=await chromium.launch({args:[`--force-device-scale-factor=${d}`]});pages[d]=await (await br[d].newContext({viewport:{width:320,height:480}})).newPage();console.log(F,'chromium',br[d].version(),d,await pages[d].evaluate(()=>devicePixelRatio))}const pg=pages[d];
 await pg.setContent('<!doctype html><html><body></body></html>');
 out[c.id]=await pg.evaluate(async([c,TTF,PX])=>{const st=document.createElement('style');
  st.textContent=`@font-face{font-family:F;src:url(data:font/ttf;base64,${TTF});ascent-override:80%;descent-override:20%;line-gap-override:0%} body{font-family:F} #root{display:flex;flex-direction:column;box-sizing:border-box} .view,.modal{display:flex;flex-direction:column;box-sizing:border-box} .text{display:block;box-sizing:border-box} .text .text{display:inline} .list{display:block;overflow:auto;box-sizing:border-box} dialog{margin:0;padding:0;border:0;max-width:none;max-height:none;inset:auto;overflow:visible;color:inherit;background:none} `+c.page;document.head.append(st);await document.fonts.load('10px F');
  const H=document.documentElement,root=document.createElement('div');root.id='root';document.body.append(root);
  const by={root},names=new Map([[root,'#root'],[document.body,'body'],[H,'html']]),modals=[];
  for(const n of c.nodes){ if(n.tag==='run'){by[n.p].append(n.t);continue;} const e=document.createElement(n.tag==='img'||n.tag==='input'?n.tag:n.tag==='modal'?'dialog':'div'); e.className=n.tag; e.style.cssText=n.s;if(n.tag==='img')e.src=PX;if(n.hor)e.style.cssText+=';display:flex;flex-direction:row';if(n.flags&8)e.style.cssText+=';display:flex;flex-direction:column-reverse'; if(n.t)e.textContent=n.t; by[n.p].append(e); by[n.n]=e;names.set(e,n.n); if(e.tagName==='DIALOG')modals.push(e);}
  for(const m of modals)m.showModal(); document.activeElement?.blur();
  for(const[n,x,y]of c.scroll)(n==='root'?window:by[n]).scrollTo(x,y);
  const o={};for(const[n,e]of Object.entries(by)){const r=e.getBoundingClientRect(),q=e.offsetParent?names.get(e.offsetParent):'-';o[n]={m:[e.offsetLeft,e.offsetTop,e.offsetWidth,e.offsetHeight,e.clientLeft,e.clientTop,e.clientWidth,e.clientHeight],r:[r.x,r.y,r.width,r.height],p:/^(#root|body|html)$/.test(q)?'root':q,q};}
  const y=scrollY;scrollTo(0,0);for(const e of[H,document.body,root]){if(getComputedStyle(e).transform!=='none')e.style.transform='translate(0px)'}
  o.$={y,b:[H,document.body,root].map(e=>{const r=e.getBoundingClientRect();return[r.x,r.y,r.width,r.height]})};return o;},[c,TTF,PX]);}
writeFileSync(`${D}chromium-${F}.json`,JSON.stringify(out)); console.log(F,'pages',Object.keys(out).length);} for(const b of Object.values(br))await b.close();
