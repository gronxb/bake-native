// The width of two letters that a font joins into one sign, with a color between them and with `letter-spacing`.
// Run: PW=<path of playwright> node seam-ligatures.cjs
const {chromium}=require(process.env.PW ?? 'playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({deviceScaleFactor:3});console.log(b.version());
await p.setContent('<style>.p{position:absolute;white-space:nowrap;font-size:44px;line-height:76px}</style>');
console.table(await p.evaluate(()=>{const w=(h,f,c)=>{const d=document.createElement('div');d.className='p';d.style.cssText=`font-family:"${f}";${c}`;d.innerHTML=h;document.body.append(d);const x=d.getBoundingClientRect().width;d.remove();return +x.toFixed(2)};
const o=[];for(const f of ['Constantia','Calibri','Cambria','Arial'])for(const [a,c] of ['fi','ff','fl','ft','tt','ti'])for(const ls of [0,2]){const s=`letter-spacing:${ls}px`;
o.push({f,pair:a+'|'+c,ls,red:w(a+`<span style="color:red">${c}</span>`,f,s),whole:w(a+c,f,s),'without ligatures':w(a+c,f,s+';font-variant-ligatures:none'),'sum of letters':+(w(a,f,s)+w(c,f,s)).toFixed(2)})}
return o}));await b.close()})();
