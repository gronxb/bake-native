// gen.mjs <out dir>: own pages. A page is a few stacks: list? > boxes around > modal? > box inside, with the same probes at each level.
import { writeFileSync as w } from 'node:fs';
const O=process.argv[2];
const rng=s=>()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/2**32};
const PLAIN='html,body,#root{height:100%} body{margin:0} #root{display:flex;flex-direction:column;box-sizing:border-box}';
const FIX=';box-sizing:border-box;flex-shrink:0';
function kit(seed){const r=rng(seed),P=p=>r()<p,pick=a=>a[Math.floor(r()*a.length)],int=(a,b)=>a+Math.floor(r()*(b-a+1));
 const four=(a,b)=>`${int(a,b)}px ${int(a,b)}px ${int(a,b)}px ${int(a,b)}px`;
 const deco=q=>(P(q)?`border:solid red;border-width:${four(0,6)};`:'')+(P(q)?`padding:${four(0,8)};`:'')+(P(q)?`margin:${four(0,11)};`:'');
 return{r,P,pick,int,four,deco}}
const AROUND=[['turned',()=>'transform:translate(5px,7px);'],['turned2',()=>'rotate:0deg;'],['blur',()=>'backdrop-filter:blur(4px);'],['filter',()=>'filter:blur(4px);'],['padded',()=>'padding:9px;'],['relative',()=>'position:relative;left:3px;'],['sticky',()=>'position:sticky;top:2px;'],['contents',()=>'display:contents;'],['contentsRel',()=>'display:contents;position:relative;'],['absolute',()=>'position:absolute;left:13px;top:9px;'],['plain',()=>'']];
function page(k,id,mode){const{P,pick,int,deco}=k,nodes=[],scroll=[];let c=0;const tagsOf=[];
 const put=(tag,p,s,o={})=>{const n=(tag==='run'?'#':tag[0])+c++;nodes.push({n,p,tag,s:tag==='run'?'':s+FIX,...o});return n};
 const size=()=>`width:${int(30,140)}px;height:${int(14,60)}px;`;
 const inset=()=>pick(['',`left:${int(0,20)}px;top:${int(0,20)}px;`,`left:${int(0,20)}px;`,`top:${int(0,20)}px;`,`right:${int(0,20)}px;bottom:${int(0,20)}px;`]);
 const word=()=>'abcdefgh'.slice(0,int(1,8)),words=n=>Array.from({length:int(1,n)},word).join(' ');
 const probes=(p,how)=>{for(const pos of['fixed','absolute','','relative'])if(P(how))put('view',p,`width:${int(4,12)}px;height:${int(4,12)}px;`+(pos?`position:${pos};`:'')+(pos?inset():'')+(P(.2)?'margin:3px 0 0 4px;':''))};
 const around=p=>{const[name,f]=pick(AROUND);tagsOf.push(name);return put('view',p,(name.startsWith('contents')?'':size())+f()+(name==='padded'?'':deco(.25)))};
 const list=(p,small)=>{const pos=pick(['static','relative']);tagsOf.push('list-'+pos);const l=put('list',p,`position:${pos};overflow:auto;width:${int(90,200)}px;height:${small?36:int(60,130)}px;`+deco(.35).replace(/padding:[^;]*;/,''),{rows:3});
  const rows=[0,1,2].map(()=>put('view',l,'height:40px;'+(P(.15)?'position:relative;':'')+(P(.15)?'padding:2px 3px;':'')));if(P(.35))scroll.push([l,0,int(1,30)]);return rows};
 const modal=p=>{const how=pick(['full','part','static','full']);tagsOf.push('modal-'+how);return put('modal',p,(how==='full'?'position:fixed;inset:0;width:100%;height:100%;':how==='part'?`position:fixed;left:${int(0,30)}px;top:${int(0,30)}px;width:${int(100,280)}px;height:${int(90,300)}px;`:'position:static;inset:0;width:100%;height:100%;')+deco(.25))};
 const span=(p,d)=>{const disp=pick(['','','inline','inline-block','inline-block','inline-flex','inline-flex','block','contents']);tagsOf.push('span-'+(disp||'none'));let s=(disp?`display:${disp};`:'')+(/block|flex/.test(disp)?'vertical-align:top;'+(P(.5)?`width:${int(30,80)}px;`:''):'')+(P(.2)?'padding:0 5px;':'')+(P(.15)?pick(['position:relative;','position:absolute;','position:fixed;','position:absolute;left:4px;top:3px;','position:fixed;left:4px;top:3px;']):'');
  if(d<2&&P(.45)){const n=put('text',p,s);if(P(.6))put('run',n,'',{t:words(2)+' '});for(let i=int(1,2);i--;)span(n,d+1)}else put('text',p,s,{t:words(3)})};
 const para=p=>{const n=put('text',p,`display:block;font-size:10px;line-height:${pick([10,12,20])}px;width:${int(60,220)}px;`+(P(.4)?'position:relative;':'')+deco(.15));if(P(.7))put('run',n,'',{t:words(3)+' '});for(let i=int(1,4);i--;){span(n,0);if(i&&P(.4))put('run',n,'',{t:' '+words(2)+' '})}};
 if(P(.7))put('view','root',`width:20px;height:${int(3,30)}px;`+deco(.2));
 for(let st=mode==='text'?2:int(1,2);st--;){let at='root';
  if(P(.55)){let rows=list(at);if(P(.25))rows=list(pick(rows),1);at=pick(rows)}
  for(let i=int(mode==='modal'?1:0,2);i--;){at=around(at);probes(at,.3)}
  if(mode==='modal'||P(.3)){at=modal(at);probes(at,mode==='modal'?.6:.35);if(P(.6)){at=around(at);probes(at,.5)}if(P(.15)){at=modal(at);probes(at,.5)}}
  if(mode==='text'||P(.2))for(let i=int(1,2);i--;)para(at);
  if(mode==='page')probes('root',.6)}
 let css=PLAIN;
 if(mode==='page'){const hold=()=>P(.4)?'':pick(['position:relative;','position:relative;','position:absolute;left:5px;top:4px;','transform:translate(1px,2px);','translate:1px 2px;','rotate:0deg;','scale:1;','backdrop-filter:blur(2px);']);const b=x=>{const h=hold();if(h)tagsOf.push(x+':'+h.split(':')[0]+(h[0]==='p'?h.slice(8,17):''));return h};
  css=`#root{display:flex;flex-direction:column;box-sizing:border-box} html{${P(.4)?k.deco(.6):''}${P(.3)?b('html'):''}} body{margin:0;${k.deco(.6)}${b('body')}} #root{${k.deco(.6)}${P(.06)?(tagsOf.push('#root:contents'),'display:contents;'):b('#root')}}`;
  if(P(.3)){put('view','root','width:10px;height:600px;');scroll.push(['root',0,int(1,60)])}}
 return{id,page:css,nodes,scroll,dpr:P(.8)?1:pick([2,3]),has:[...new Set(tagsOf)]}}
for(const[name,mode,seed,n]of[['modal','modal',61180471,2400],['text','text',61180472,1800],['page','page',61180473,2400]]){const k=kit(seed);const a=[];for(let i=0;i<n;i++)a.push(page(k,`${name}-${i}`,mode));w(`${O}/${name}.json`,JSON.stringify(a));console.log(name,a.length,a.reduce((s,c)=>s+c.nodes.filter(x=>x.tag!=='run').length,0))}
// by hand: the shape of the issue, and each kind of holder around a modal in the first and later row
{const a=[],V=(n,p,s,tag='view',o={})=>({n,p,tag,s:s+FIX,...o});
 for(const[hn,h]of[['transform','transform:translate(5px,7px);'],['backdrop-filter','backdrop-filter:blur(4px);'],['filter','filter:blur(4px);'],['padded','padding:9px;']])for(const pos of['relative','static'])for(const row of[-1,0,1,2])for(const nested of row<0?[0]:[0,1]){
  const nodes=[];let at='root';if(row>=0){nodes.push(V('l','root',`position:${pos};overflow:auto;width:200px;height:130px;`,'list',{rows:3}));for(let i=0;i<3;i++)nodes.push(V('r'+i,'l','height:40px;'));at='r'+row;if(nested){nodes.push(V('q','r'+row,`position:${pos};overflow:auto;width:150px;height:38px;`,'list',{rows:2}),V('q0','q','height:40px;'),V('q1','q','height:40px;'));at='q1'}}
  nodes.push(V('a',at,'width:60px;height:30px;'+h),V('m','a','position:fixed;inset:0;width:100%;height:100%;','modal'),V('fixed','m','position:fixed;left:6px;top:8px;width:10px;height:10px;'),V('abs','m','position:absolute;left:6px;top:8px;width:10px;height:10px;'),V('flow','m','margin:3px;width:10px;height:10px;'),V('oFixed','a','position:fixed;left:6px;top:8px;width:10px;height:10px;'),V('oAbs','a','position:absolute;left:6px;top:8px;width:10px;height:10px;'));
  a.push({id:`hand-${hn}-${pos}-row${row}-${nested?'nested':'flat'}`,page:PLAIN,nodes,scroll:[],dpr:1,has:[hn,'list-'+pos]})}
 for(const d of['','display:inline;','display:inline-block;','display:inline-flex;','display:block;'])for(const o of['','display:inline;','display:inline-block;','display:inline-flex;','display:block;'])for(const where of['root','list','modal']){const nodes=[];let at='root';if(where==='list'){nodes.push(V('l','root','position:static;overflow:auto;width:200px;height:130px;','list',{rows:2}),V('r0','l','height:40px;'),V('r1','l','height:40px;'));at='r1'}if(where==='modal'){nodes.push(V('m','root','position:fixed;inset:0;width:100%;height:100%;padding:5px;','modal'));at='m'}
  nodes.push(V('p',at,'display:block;font-size:10px;line-height:12px;width:150px;','text'),V('s0','p','','text',{t:'abc '}),V('o','p',o+(o.includes('inline-')?'vertical-align:top;':''),'text'),V('i','o',d+(d.includes('inline-')?'vertical-align:top;':''),'text',{t:'abcde'}),V('i2','o',d+(d.includes('inline-')?'vertical-align:top;':''),'text',{t:'ab'}));a.push({id:`hand-span-${o.slice(8,-1)||'none'}-${d.slice(8,-1)||'none'}-${where}`,page:PLAIN,nodes,scroll:[],dpr:1,has:['hand-span']})}
 w(`${O}/hand.json`,JSON.stringify(a));console.log('hand',a.length)}
// limits that the closing comment names
{const V=(n,p,s,tag='view',o={})=>({n,p,tag,s:s+FIX,...o}),B='margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;',R='#root{display:flex;flex-direction:column;box-sizing:border-box;border:4px solid red;padding:1px;margin:2px 0 0 5px;',a=[];
 const P=(id,h,b,r)=>a.push({id,page:`html{margin:4px 0 0 6px;${h}} body{${B}${b}} ${R}${r}}`,nodes:[V('abs','root','position:absolute;left:5px;top:3px;width:9px;height:9px;'),V('fixed','root','position:fixed;left:5px;top:3px;width:9px;height:9px;'),V('absAuto','root','position:absolute;width:9px;height:9px;'),V('fixedAuto','root','position:fixed;width:9px;height:9px;'),V('flow','root','width:9px;height:9px;')],scroll:[],dpr:1,has:['limit']});
 P('limit-none','','','');for(const h of['backdrop-filter:blur(2px);','transform:translate(1px,2px);'])P('limit-html-'+h.split(':')[0],h,'','');P('limit-body-contents','','display:contents;','');for(const x of['perspective:100px;','filter:blur(1px);','will-change:transform;','contain:layout;','backdrop-filter:blur(0px);'])P('limit-body-'+x.split(':')[0]+(x.includes('0px)')?'0':''),'',x,''),P('limit-root-'+x.split(':')[0]+(x.includes('0px)')?'0':''),'','',x);
 w(`${O}/limit.json`,JSON.stringify(a))}
// pages that change
{const k=kit(61180474),{P,pick,int}=k,out=[];for(let i=0;i<160;i++){const first=page(k,'step-'+i,'text');first.scroll=[];first.w=320;let cur=structuredClone(first),n=0;const steps=[];for(let s=0;s<8;s++){const ops=[];for(let q=int(1,3);q--;){const texts=cur.nodes.filter(x=>x.tag==='text'),leaf=texts.filter(x=>x.t),kind=pick(['text','text','style','style','parent','sheet','width','remove','add']);
  if(kind==='text'&&leaf.length){const x=pick(leaf);x.t=Array.from({length:int(1,4)},()=>'abcdefgh'.slice(0,int(1,8))).join(' ');ops.push({op:'text',n:x.n,t:x.t})}
  else if(kind==='style'&&leaf.length){const x=pick(leaf);x.s=pick(['','display:inline-block;width:50px;','display:none;','padding-left:14px;','font-size:20px;','display:inline-flex;','position:relative;left:3px;','letter-spacing:2px;','display:block;'])+FIX;ops.push({op:'style',n:x.n,s:x.s})}
  else if(kind==='parent'){const x=pick(texts.filter(x=>/display:block;font-size/.test(x.s))??[]);if(x){x.s=x.s.replace(/width:\d+px/,`width:${int(40,240)}px`);ops.push({op:'style',n:x.n,s:x.s})}}
  else if(kind==='sheet'){cur.page=PLAIN+pick(['',' body{margin:3px 0 0 5px;position:relative}',' bake-text bake-text:nth-child(2n){padding-left:7px}',' #root{border:2px solid red;transform:translate(1px,1px)}']);ops.push({op:'sheet',s:cur.page})}
  else if(kind==='width'){cur.w=pick([320,240,400]);ops.push({op:'width'})}
  else if(kind==='remove'&&leaf.length>1){const x=pick(leaf);cur.nodes=cur.nodes.filter(y=>y!==x);ops.push({op:'remove',n:x.n,p:x.p})}
  else if(kind==='add'){const hold=texts.filter(x=>!x.t);if(hold.length){const node={n:'new'+n++,p:pick(hold).n,tag:'text',s:FIX.slice(1),t:'abcd '+'ef'.repeat(int(0,4))};cur.nodes.push(node);ops.push({op:'add',node:{...node}})}}}
  steps.push({ops,like:structuredClone(cur)})}out.push({id:first.id,first,steps})}w(`${O}/steps.json`,JSON.stringify(out));console.log('steps',out.length)}
