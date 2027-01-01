import {execFileSync,spawnSync} from 'node:child_process';import {relative,resolve} from 'node:path';import {readFileSync} from 'node:fs';
const root=process.cwd(),tsc=root+'/node_modules/typescript/bin/tsc';
const tracked=execFileSync('git',['ls-files'],{encoding:'utf8',maxBuffer:1<<28}).trim().split('\n');
const pk=tracked.filter(f=>/(^|\/)package\.json$/.test(f)&&f!=='package.json'&&JSON.parse(readFileSync(f,'utf8')).scripts?.typecheck).map(f=>f.slice(0,-13));
const seen=new Set(),json=new Set();
for(const d of ['.',...pk]){const r=spawnSync('node',[tsc,'--noEmit','--listFilesOnly'],{cwd:resolve(root,d),encoding:'utf8',maxBuffer:1<<28});
 const l=r.stdout.split('\n').filter(x=>/^(\/|[A-Z]:)/.test(x)).map(x=>relative(root,x)).filter(x=>!x.startsWith('..')&&!x.includes('node_modules/'));
 for(const f of l){seen.add(f);if(/\.json$/.test(f))json.add(d+' <- '+f)}
 console.log('project',d,'exit',r.status,'own files',l.length,'untracked:',l.filter(f=>!tracked.includes(f)).slice(0,6).join(' '))}
const ts=tracked.filter(f=>/\.[cm]?tsx?$/.test(f)),un=ts.filter(f=>!seen.has(f));
console.log('tracked .ts/.tsx',ts.length,'read',ts.length-un.length,'not read',un.length);
const n={};for(const f of un){const k=f.split('/').slice(0,f.startsWith('packages')?2:1).join('/')+(/\.test\.tsx?$/.test(f)?' tests':/\.e2e\.ts$/.test(f)?' e2e':'');n[k]=(n[k]??0)+1}
console.log(Object.entries(n).sort((a,b)=>b[1]-a[1]).map(([k,v])=>v+' '+k).join('\n'));
const js=tracked.filter(f=>/\.[cm]?jsx?$/.test(f));console.log('tracked .js',js.length,'read',js.filter(f=>seen.has(f)).length);
console.log('JSON files read:\n'+[...json].join('\n'));
