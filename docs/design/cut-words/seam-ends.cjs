// Which boxes and styles end the kerning between "A" and "V" in two texts. Run: PW=<path of playwright> node seam-ends.cjs
const {chromium}=require(process.env.PW ?? 'playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({deviceScaleFactor:3});console.log(b.version());
await p.setContent('<style>.p{position:absolute;white-space:nowrap;font:44px/76px Arial}</style>');
console.table(await p.evaluate(()=>{const w=h=>{const d=document.createElement('div');d.className='p';d.innerHTML=h;document.body.append(d);const x=d.getBoundingClientRect().width;d.remove();return +x.toFixed(3)};
const o={whole:w('AV'),none:w('<span style="font-kerning:none">AV</span>')};
for(const c of ['color:red','vertical-align:super','vertical-align:sub','vertical-align:middle','vertical-align:top','vertical-align:2px','vertical-align:0px','position:relative','position:relative;left:3px','opacity:.5','text-decoration:underline','background:#eee','padding-top:4px','margin-left:4px;padding-left:0','margin-left:-4px;padding-left:4px','margin-right:4px','border-top:2px solid','line-height:90px','font-style:italic','white-space:pre','text-transform:uppercase','direction:rtl','unicode-bidi:isolate'])o[c]=w('A<span style="'+c+'">V</span>');
o['first in sup']=w('<span style="vertical-align:super">A</span>V');o['first margin-right']=w('<span style="margin-right:4px">A</span>V');o['empty padded between']=w('A<span style="padding-left:4px"></span>V');o['empty span between']=w('A<span></span>V');o['both in one sup']=w('<span style="vertical-align:super">A<span style="color:red">V</span></span>');
return o}));await b.close()})();
