// Pages of my own seeds, and the rows of the author's tables as pages.
import { readFileSync, writeFileSync } from 'node:fs';
const src=readFileSync('../tree/native/rust/crates/bake-jsi/tests/native_doc_tests.rs','utf8');
const str=n=>src.match(new RegExp(`const ${n}: &str = "\\\\?\\n?([\\s\\S]*?)";`))[1].replace(/^\\\n/,'');
const scrolled=JSON.parse(src.match(/const SCROLLED: &str = r#"(.*?)"#/)[1]);
const BASE='#root{display:flex;flex-direction:column;box-sizing:border-box}';
const author=[],expect={};
const table=(id,page,text)=>{const rows=text.split('\n').map(l=>l.split(' | '));const nodes=rows.map(r=>{const tag=(/^(modal|list|text)/.exec(r[0])??['view'])[0],t=/;?--text:(.*)/.exec(r[2]);return{n:r[0],p:r[1],s:t?r[2].replace(t[0],''):r[2],tag,t:t?.[1]}});
 for(const[w,scroll]of[['before',[]],['after',[...(rows.some(r=>r[0]==='tall')?[['root',0,50]]:[]),...scrolled.filter(s=>rows.some(r=>r[0]===s[0]))]]]){author.push({id:`${id}-${w}`,page,nodes,scroll,author:1});expect[`${id}-${w}`]=Object.fromEntries(rows.map(r=>[r[0],w==='after'&&r[4]?r[4]:r[3]]))}};
table('A-boxes','body{margin:0} .list{position:relative}',str('OFFSET_BOXES'));table('A-page',str('OFFSET_PAGE')+' .list{position:relative}',str('OFFSET_BOXES_IN_PAGE'));
const pages=[...src.match(/const OFFSET_PAGES[^=]*= &\[\n([\s\S]*?)\n\];/)[1].matchAll(/\(\["(.*?)", "(.*?)", "(.*?)"\], "(.*?)"\)/g)],bx=[...src.match(/const BOXES_IN_PAGES[^=]*= &\[\n([\s\S]*?)\n\];/)[1].matchAll(/\("(.*?)", "(.*?)"\)/g)];
pages.forEach((m,i)=>{const[,h,b,r,pl]=m,root=r==='display:contents'?r:`border:4px solid red;padding:1px;margin:2px 0 0 5px;${r}`;table('A-kind'+i,`html{${h}} body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;${b}} #root{${root}}`,pl.split(', ').map((p,k)=>{const at=p.slice(0,p.lastIndexOf(' ')),par=p.slice(p.lastIndexOf(' ')+1);return`${bx[k][1]} | ${at} ${bx[k][2]} ${par}`}).join('\n'))});
writeFileSync('author.json',JSON.stringify(author));writeFileSync('expect.json',JSON.stringify(expect));
// ---- pages by hand
const PLAIN=`html,body,#root{height:100%} body{margin:0} ${BASE}`;const dir=[];
const V=(n,p,s,tag='view',o={})=>({n,p,s:s+(tag==='run'?'':';box-sizing:border-box;flex-shrink:0'),tag,...o});
const around={turned:'transform:translate(5px,7px)',blur:'backdrop-filter:blur(4px)',filter:'filter:blur(4px)',plain:'padding:9px',rel:'position:relative;left:3px;padding:4px',turnedPad:'transform:translate(5px,7px);padding:9px;border:2px solid red',abs:'position:absolute;left:11px;top:13px;transform:scale(1)'};
const inside={fixed:'position:fixed;left:6px;top:8px',fixedAuto:'position:fixed',fixedLeft:'position:fixed;left:6px',fixedTop:'position:fixed;top:8px',fixedEnd:'position:fixed;right:6px;bottom:8px',fixedFill:'position:fixed;inset:10px;width:auto;height:auto',fixedMargin:'position:fixed;margin:5px 0 0 4px',abs:'position:absolute;left:6px;top:25px',absAuto:'position:absolute',rel:'position:relative;left:2px;top:3px',flow:''};
const LIST=(n,p,pos,s='')=>V(n,p,`position:${pos};overflow:auto;width:220px;height:130px;${s}`,'list',{rows:3,ih:40});
for(const[a,as]of Object.entries(around))for(const place of['root','row1','row2','static1','static2','nested'])for(const modal of['full','part','static']){
 const nodes=[V('above','root','height:17px;width:30px')];let at='root';
 if(place!=='root'){nodes.push(LIST('l','root',place.startsWith('static')?'static':'relative','margin:7px 0 0 9px;border:solid red;border-width:2px 3px 5px 7px;'));for(const r of['r1','r2','r3'])nodes.push(V(r,'l','height:40px'));at=place.endsWith('1')?'r1':'r2';
  if(place==='nested'){nodes.push(LIST('l2','r2','static','height:38px;'));for(const r of['q1','q2'])nodes.push(V(r,'l2','height:40px'));at='q2'}}
 nodes.push(V('a',at,`width:100px;height:36px;${as}`),V('m','a',modal==='full'?'position:fixed;inset:0;width:100%;height:100%':modal==='part'?'position:fixed;left:21px;top:34px;width:215px;height:232px;padding:5px;border:3px solid red':'position:static;inset:0;width:100%;height:100%;margin:12px 0 0 17px','modal'),V('before','m','width:20px;height:11px'),V('mid','m','margin:4px;width:150px;height:120px'));
 for(const[k,s]of Object.entries(inside))nodes.push(V('i_'+k,'mid',`width:10px;height:10px;${s}`)),nodes.push(V('j_'+k,'m',`width:10px;height:10px;${s}`));
 nodes.push(V('k_fixed','i_fixed','position:fixed;left:3px;top:4px;width:5px;height:5px'),V('k_flow','i_fixedAuto','margin:1px;width:5px;height:5px'));
 for(const[k,s]of Object.entries(inside))if(place!=='nested')nodes.push(V('o_'+k,'a',`width:10px;height:10px;${s}`));
 dir.push({id:`D-${a}-${place}-${modal}`,page:PLAIN,nodes,scroll:[],kind:a});}
writeFileSync('dir.json',JSON.stringify(dir));
// ---- random pages
const make=(name,S,count,mode)=>{let seed=S;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32},P=p=>rnd()<p,pick=a=>a[Math.floor(rnd()*a.length)],int=(a,b)=>a+Math.floor(rnd()*(b-a+1));const out=[],kinds={};
for(let k=0;k<count;k++){const frac=P(.12),num=(a,b)=>frac?int(a*10,b*10)/10:int(a,b),nodes=[],scroll=[];let left=int(6,18),id=0;
 const put=(tag,p,s,o={})=>{const n=(tag==='run'?'#':tag[0])+id++;nodes.push(V(n,p,s,tag,o));kinds[tag]=(kinds[tag]??0)+1;left--;return n};
 const four=(a,b)=>[0,0,0,0].map(()=>num(a,b)+'px').join(' ');
 const deco=(q=1)=>(P(.35*q)?`border:solid red;border-width:${four(0,7)};`:'')+(P(.3*q)?`padding:${four(0,9)};`:'')+(P(.3*q)?`margin:${four(-4,14)};`:'');
 const at=()=>{const r=rnd();return r<.55?`left:${num(-10,40)}px;top:${num(-10,40)}px;`:r<.65?`left:${num(0,40)}px;`:r<.75?`top:${num(0,40)}px;`:r<.85?`right:${num(0,40)}px;bottom:${num(0,40)}px;`:''};
 const pos=()=>{const r=rnd();return r<.45?'':r<.63?'position:relative;'+at():r<.76?'position:absolute;'+at():r<.92?'position:fixed;'+at():'position:sticky;'+pick(['top:5px;','top:0;','left:4px;'])};
 const fx=(q=.14)=>P(q)?pick(['transform:translate(5px,7px);','transform:scale(1.5);','transform:rotate(90deg);','backdrop-filter:blur(3px);','backdrop-filter:blur(3px);','transform:translate(-3px,2px);']):'';
 function view(p,d){let s=`width:${num(10,200)}px;height:${num(8,150)}px;`+deco()+pos()+fx();let sc;if(P(.22)){const rtl=P(.3),rev=P(.15);s+='overflow:'+pick(['auto','auto','hidden'])+';'+(rtl?'direction:rtl;':'')+(rev?'flex-direction:column-reverse;':'');if(P(.75))sc=[(rtl?-1:1)*int(0,60),(rev?-1:1)*int(0,60)]}else if(P(.1))s+='direction:rtl;';
  if(P(.03))s+='display:none;';else if(P(.12))s+='display:contents;';if(P(.15))s+='flex-direction:row;';const n=put('view',p,s);if(sc)scroll.push([n,...sc]);kids(n,d+1)}
 function modal(p,d){const r=rnd();const n=put('modal',p,(r<.4?'position:fixed;inset:0;width:100%;height:100%;':r<.85?`position:fixed;left:${num(0,40)}px;top:${num(0,40)}px;width:${num(50,300)}px;height:${num(50,300)}px;`:`position:absolute;inset:0;width:${num(50,300)}px;height:${num(50,300)}px;`)+deco()+(P(.15)?'overflow:auto;':'')+(P(.1)?'direction:rtl;':'')+fx(.08));kids(n,d+1,1)}
 function list(p,d){const hor=P(.15),inv=!hor&&P(.08),c=int(2,4);const n=put('list',p,`position:${P(.4)?'static':'relative'};overflow:auto;width:${num(50,220)}px;height:${num(40,120)}px;`+(P(.3)?`border:solid red;border-width:${four(0,7)};`:'')+(P(.3)?`margin:${four(-4,20)};`:'')+fx(.08),{rows:c,ih:40,...(hor?{hor:1}:{}),...(inv?{flags:8}:{})});
  const rs=[];for(let i=0;i<c;i++)rs.push(put('view',n,(hor?'width:40px;':'height:40px;')+(P(.15)?'position:relative;':'')+(P(.15)?'padding:3px 5px;':'')+(P(.1)?'border:2px solid red;':'')+fx(.05)));left+=c-1;if(P(.5))scroll.push(hor?[n,int(1,80),0]:[n,0,int(1,80)]);for(const r of rs)if(P(.6))kids(r,d+2,1)}
 const word=()=>'abcdefgh'.slice(0,int(1,8)),words=()=>Array.from({length:pick([1,1,2,3,5])},word).join(' ');
 function inl(p,d){const r=rnd();
  if(r<.07){put(pick(['img','input']),p,`display:inline-block;width:${int(5,40)}px;height:${int(5,20)}px;margin:0;padding:0;border:${P(.3)?'2px solid red':'0'};`);return}
  if(r<.12){const n=put('view',p,`width:${int(10,60)}px;height:${int(8,30)}px;`+deco(.7)+(P(.4)?'position:absolute;'+at():''));if(d<3&&P(.5))kids(n,d+2,1);return}
  const disp=pick(['','','','','inline','inline-block','inline-block','inline-flex','inline-flex','block','contents']);let s=disp?`display:${disp};`:'';if(disp&&P(.5))s+=`width:${int(20,70)}px;`+(P(.5)?`height:${pick([12,24,30])}px;`:'');s+=deco(.5);if(P(.25))s+=pick(['position:relative;','position:relative;left:4px;top:3px;','position:absolute;left:5px;top:7px;','position:absolute;','position:fixed;left:9px;top:8px;','position:fixed;']);
  const m=d<4&&left>0?int(0,3):0;if(!m){put('text',p,s,{t:words()});return}
  const n=put('text',p,s);if(P(.7))put('run',n,'',{t:words()+' '});for(let i=0;i<m;i++){inl(n,d+1);if(P(.5))put('run',n,'',{t:' '+words()+(i<m-1?' ':'')})}}
 function para(p,d){const n=put('text',p,`display:block;font-size:10px;line-height:${pick([12,12,20])}px;width:${num(40,300)}px;`+(P(.2)?`height:${num(20,80)}px;`:'')+deco()+pos()+(P(.12)?'direction:rtl;':'')+(P(.15)?'text-align:'+pick(['center','right'])+';':''));if(P(.8))put('run',n,'',{t:words()+' '});for(let i=int(1,4);i--;){inl(n,1);if(i&&P(.5))put('run',n,'',{t:' '+words()+' '})}}
 function kids(p,d,min=0){if(d>6)return;for(let i=int(min,3);i--&&left>0;){const r=rnd();if(mode==='span')r<.15?view(p,d):r<.2?modal(p,d):r<.25?list(p,d):para(p,d);else r<.45?view(p,d):r<.63?modal(p,d):r<.8?list(p,d):para(p,d)}}
 while(left>0)kids('root',0,1);
 let page=PLAIN,kind='plain';
 if(mode==='page'){const box=(q)=>(P(q)?`margin:${four(0,14)};`:'margin:0;')+(P(q)?`border:solid red;border-width:${four(0,6)};`:'')+(P(q)?`padding:${four(0,9)};`:'');
  const where=q=>P(q)?pick(['position:relative;','position:relative;left:4px;top:3px;','position:relative;','position:absolute;left:9px;top:8px;','position:absolute;','position:fixed;left:3px;top:5px;','position:sticky;top:0;']):'';
  const size=()=>{const r=rnd();return r<.35?'':r<.6?'height:100%;':r<.75?'min-height:100%;':r<.9?`height:${int(100,700)}px;`:`width:${int(150,310)}px;`};
  const tf=q=>P(q)?pick(['transform:translate(1px,2px);','transform:scale(1.2);','backdrop-filter:blur(2px);','backdrop-filter:blur(2px);','transform:translate(-4px,3px);']):'';
  const h=box(.3)+size()+(P(.15)?'position:relative;':'')+tf(.05),b=box(.6)+size()+where(.45)+tf(.25)+(P(.05)?'display:contents;':P(.15)?'display:flex;':''),r=box(.6)+size()+where(.45)+tf(.25)+(P(.07)?'display:contents;':P(.1)?'display:block;':'');
  page=`html,body,#root{box-sizing:border-box} #root{display:flex;flex-direction:column} html{${h}} body{${b}} #root{${r}}`;
  kind=/transform|filter/.test(h)?'html transform':/contents/.test(b)?'body contents':/contents/.test(r)&&/position/.test(r)?'#root contents, positioned':'page';if(P(.5))scroll.push(['root',0,int(1,80)])}
 out.push({id:`${name}-${k}`,page,kind,nodes,scroll,dpr:P(.75)?1:pick([2,2.625,3]),...(P(.5)?{inlineText:1}:{})});}
writeFileSync(name+'.json',JSON.stringify(out));console.log(name,out.length,out.reduce((a,c)=>a+c.nodes.filter(n=>n.tag!=='run').length,0),JSON.stringify(kinds));};
make('rnd',17330101,2500,'plain');make('page',17330102,3000,'page');make('span',17330103,2000,'span');console.log('author',author.length,'dir',dir.length,dir.reduce((a,c)=>a+c.nodes.length,0));
