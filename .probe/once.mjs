// Every app of the repository: what a run prints as errors, before and after the change, and on main.
import {spawn,execSync} from 'node:child_process';import {join} from 'node:path';
const [N,P]=process.argv.slice(2);
const apps=execSync("git ls-files '*.tsrx' '*.tsx'",{cwd:N,encoding:'utf8'}).split('\n').filter(f=>/src\/App\.tsr?x$/.test(f)).map(f=>[f.replace(/\/src\/App\.tsr?x$/,''),f.endsWith('x')&&f.endsWith('tsrx')?'octane':'react']);
const own={};const run=async(repo,dist,a)=>{const r=await once(repo,dist,a,own[a]??'web,ios');const d=/\(declared: ([^)]*)\)/.exec(r.err??'');if(!d||own[a])return r;own[a]=d[1].replaceAll(' ','');return once(repo,dist,a,own[a])};
const once=(repo,dist,a,targets)=>new Promise(r=>{let o='',x='';const p=spawn(process.execPath,[join(repo,'packages/cli',dist,'bake.js'),'check','--root',join(repo,a),'-t',targets,'--json'],{cwd:repo,timeout:120000});p.stdout.on('data',d=>o+=String(d).replaceAll(repo,'$R'));p.stderr.on('data',d=>x+=d);p.on('close',c=>{let j;try{j=JSON.parse(o)}catch{return r({c,err:(x||o).slice(-200)})}
 const t=Object.values(j.targets).map(t=>t.diagnostics??[]);r({c,t,top:j.diagnostics??[],by:Object.fromEntries(Object.entries(j.targets).map(([k,v])=>[k,v.diagnostics??[]]))})})});
const place=l=>{const m=/^(?:.*\/)?([^/:]*):(\d+):(\d+): error/.exec(l)||/^()\s*:?(\d+):(\d+): error/.exec(l);return m?`${m[1]}:${m[2]}:${m[3]}`:l.split('\n')[0].slice(0,120)};
const bare=p=>p.replace(/^[^:]*/,'');
let i=0;const S={apps:apps.length,pass:0,refused:0,octane:0,noJson:0};const dup={old:[0,0],now:[0,0],main:[0,0]};const notes=[],names=[];
await Promise.all([1,2,3,4,5].map(async()=>{while(i<apps.length){const [a,rd]=apps[i++];const n=await run(N,'dist',a);
 if(n.c===0){S.pass++;const o=rd==='octane'?await run(N,'dist-old',a):n;if(o.c!==0||JSON.stringify(o.top)!==JSON.stringify(n.top))notes.push([a,'passes now, before',o.c,o.top]);continue}
 S.refused++;if(rd==='octane')S.octane++;const [o,p]=await Promise.all([run(N,'dist-old',a),run(P,'dist',a)]);
 if(n.err||o.err){S.noJson++;if((n.err||'')!==(o.err||''))notes.push([a,'no JSON',o.err,n.err]);continue}
 const d=r=>{if(!r.t)return 0;const s=new Set(r.t.flat().flatMap(l=>[place(l),bare(place(l))]));return r.top.filter(l=>s.has(place(l))||s.has(bare(place(l)))).length};
 for(const [k,r] of [['old',o],['now',n],['main',p]]){const x=d(r);if(x&&k==='now')notes.push([a,'SAID TWICE',r.top.map(l=>l.slice(0,200)),r.t.flat().map(l=>l.slice(0,200))]);if(x){dup[k][0]++;dup[k][1]+=x;if(k==='main')names.push(own[a]?`${a} (${own[a]})`:a)}}
 const all=r=>new Set([...r.t.flat(),...r.top].map(place).map(bare));const lost=[...all(o)].filter(x=>!all(n).has(x));if(lost.length)notes.push([a,'LOST against the old code',lost]);
 if(JSON.stringify(o.t)!==JSON.stringify(n.t))notes.push([a,'targets differ']);
 if(p.t){const words=r=>[...r.t.flat(),...r.top].map(l=>l.replaceAll('$R/'+a+'/','').replace(/^.*Failed to load PostCSS config \(searchPath: [^)]*\)/,'PostCSS config')),key=l=>{const m=/:(\d+)(?::\d+)?: error: (?:\S+:\d+: )?([\s\S]*)/.exec(l);return m?m[1]+' '+m[2].split('\n')[0]:l.split('\n')[0]};
 const now=new Set(words(n).map(key)),gone=words(p).filter(l=>!now.has(key(l)));if(gone.length){S.lostOnMain=(S.lostOnMain??0)+1;notes.push([a,'LOST against main',gone.map(l=>l.slice(0,160))])}
 const l=[...all(p)].filter(x=>!all(n).has(x));if(l.length)notes.push([a,gone.length?'place differs':'another column only',l.slice(0,4)]);
 if(p.c===0)notes.push([a,'main passes',words(n).map(l=>l.slice(0,160))]);Object.keys(p.by).forEach(t=>{if(!p.by[t].length&&n.by[t]?.length&&p.c!==0)notes.push([a,'target passes on main',t,n.by[t].map(l=>l.slice(0,160))])})}else notes.push([a,'main: no JSON',p.err]);
 if(n.top.length)notes.push([a,'beside the targets',n.top.map(x=>x.slice(0,160))]);}}));
console.log(JSON.stringify(S),'apps and lines said twice:',JSON.stringify(dup));for(const x of notes)console.log(JSON.stringify(x).slice(0,500));

console.log('targets of their own',JSON.stringify(own));console.log('said twice on main:',names.sort().join(' '));
