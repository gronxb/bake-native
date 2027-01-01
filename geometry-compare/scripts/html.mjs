import fs from 'fs';const [,,inp,out]=process.argv;const F=fs.readFileSync(new URL('font.ttf',import.meta.url)).toString('base64');
fs.writeFileSync(out,`<!doctype html><style id=page></style><style>@font-face{font-family:F;src:url(data:font/ttf;base64,${F})}
#root{display:flex;flex-direction:column;box-sizing:border-box}
.v,.l,.r,.m{display:flex;flex-direction:column;box-sizing:border-box}.l{overflow:auto;position:relative}
.t{display:block;box-sizing:border-box;font:10px/12px F;white-space:pre-wrap}
.i{display:block;box-sizing:border-box;object-fit:cover}.n{box-sizing:border-box;margin:0;padding:0;border:none}
.m{border:none;margin:0;padding:0;background:none;color:inherit;overflow:visible;max-width:none;max-height:none}
</style><body><div id=root></div><pre id=o></pre><script>
const T=${fs.readFileSync(inp)};const root=document.getElementById('root'),o=document.getElementById('o');
const PX='data:image/gif;base64,R0lGODlhAQABAAAAACw=';
document.fonts.load('10px F').then(()=>{const res=T.map(t=>{o.textContent='';root.textContent='';page.textContent='body{'+t.body+'}';
 const els=[],shows=[],scrolls=[];
 function mount(n,into,inText){ if(n.k==='#'){into.append(n.text);return}
  const e=document.createElement(n.k==='t'?'span':n.k==='i'?'img':n.k==='n'?'input':'div');
  e.className=n.k==='t'&&inText?'':n.k; if(n.k==='i')e.src=PX; e.style.cssText=n.s; els[n.id]=e;
  for(const c of n.c)mount(c,e,inText||n.k==='t'); into.append(e);
  if(n.k==='m')shows.push(e); if(n.scroll)scrolls.push([e,n.scroll]);}
 for(const c of t.c)mount(c,root,false);
 // parents first, as an app opens them
 shows.sort((a,b)=>a.contains(b)?-1:b.contains(a)?1:0);for(const e of shows){e.popover='manual';e.showPopover()}
 for(const [e,s] of scrolls)e.scrollTo(s[0],s[1]);
 for(const id of t.removed)els[id].remove();
 const ids=new Map(els.map((e,i)=>[e,i]));ids.set(document.body,'root');ids.set(root,'#root');
 return els.map(e=>[e.offsetLeft,e.offsetTop,e.offsetWidth,e.offsetHeight,e.clientLeft,e.clientTop,e.clientWidth,e.clientHeight,e.offsetParent?ids.get(e.offsetParent)??'?':'-',...(r=>[r.x,r.y,r.width,r.height])(e.getBoundingClientRect())])});
 root.textContent='';o.textContent='@@'+JSON.stringify(res)+'@@'},e=>o.textContent='ERR '+e);
</script>`);
