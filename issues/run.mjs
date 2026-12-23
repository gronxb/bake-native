import { spawn } from 'node:child_process'; import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
const B='NOTES/', P='CHECKOUT', NM=B+'pk/node_modules/';
// plain/: the packages as published. patched/: the same, with only line 416 of @formatjs/intl changed.
for (const v of ['plain','patched']) { const d=B+'lib/'+v+'/node_modules/'; if(existsSync(d)) continue; mkdirSync(d,{recursive:true}); for (const p of ['@formatjs','intl-messageformat','dayjs','react-intl']) cpSync(NM+p,d+p,{recursive:true}); }
const f=B+'lib/patched/node_modules/@formatjs/intl/index.js'; const lines=readFileSync(f,'utf8').split('\n');
if (lines[415]==='const now = Date.now();') { lines[415]='const now = 0;'; writeFileSync(f,lines.join('\n')); }
if (lines[415]!=='const now = 0;') throw Error(lines[415]);
const react=(imp,call)=>['tsx',`import { Text, View } from '@bake-native/react';\n${imp}\n\nexport default function App() {\n  return (\n    <View onClick={() => console.log(${call})}>\n      <Text>Hi</Text>\n    </View>\n  );\n}\n`];
const octane=(imp,call)=>['tsrx',`${imp}\n\nexport function App() @{\n  <view onClick={() => console.log(${call})}>\n    <text>Hi</text>\n  </view>\n}\n`];
const D=["import dayjs from 'dayjs';","dayjs(0).format('YYYY')"], I=["import { createIntl } from '@formatjs/intl';","createIntl({ locale: 'ko' }).formatNumber(1)"], R=["import { createIntl } from 'react-intl';","createIntl({ locale: 'ko' }).formatNumber(1)"], O=["const now = Date.now();","now"];
const A=[['plain','dayjs-react',react(...D)],['plain','dayjs-octane',octane(...D)],['plain','reactintl-react',react(...R),1],['patched','reactintl-react',react(...R),1],['plain','formatjs-react',react(...I),1],['plain','formatjs-octane',octane(...I),1],['patched','formatjs-octane',octane(...I),1],['plain','own-now-react',react(...O),1]];
const body=(imp,call)=>['tsrx',`import { useState } from 'octane';\n${imp}\n\nexport function App() @{\n  const [on, setOn] = useState(false);\n  <view onClick={() => setOn(true)}>\n    <text>{on ? String(${call}) : 'Hi'}</text>\n  </view>\n}\n`];
A.push(['plain','own-now-octane',octane(...O),1],['plain','own-now-octane-render',body(...O),1],['plain','formatjs-octane-render',body(...I),1],['patched','formatjs-octane-render',body(...I),1]);
const so=(top,e)=>['tsrx',`${top}\nexport function App() @{\n  <view>\n    <text>{String(${e})}</text>\n  </view>\n}\n`], sr=(top,e)=>['tsx',`import { Text, View } from '@bake-native/react';\n${top}\nexport default function App() {\n  return (\n    <View>\n      <Text>{String(${e})}</Text>\n    </View>\n  );\n}\n`];
A.push(['plain','show-inline-octane',so('','Date.now()'),1],['plain','show-top-octane',so('const now = Date.now();\n','now'),1],['plain','show-top-react',sr('const now = Date.now();\n','now'),1]);
const pick=process.argv.slice(2); const env={...process.env};
const jobs=A.filter(a=>!pick.length||pick.includes(a[0]+'/'+a[1]));
async function one([v,n,[ext,src],loc]){const d=`${B}lib/${v}/apps/${n}`;mkdirSync(d+'/src',{recursive:true});if(!existsSync(d+'/node_modules'))symlinkSync(P+'/node_modules',d+'/node_modules','junction');
 const r=ext==='tsx'?'react':'octane';writeFileSync(d+'/package.json',JSON.stringify({name:'app',private:true,type:'module',dependencies:{['@bake-native/'+r]:'*',[r]:'*',vite:'*'}}));writeFileSync(d+'/bake.config.ts',`export default { targets: ['android', 'web']${loc?", locales: ['ko']":''} };\n`);writeFileSync(`${d}/src/App.${ext}`,src);
 const out=await new Promise(ok=>{let s='';const c=spawn(process.execPath,[P+'/packages/cli/dist/bake.js','check','--target','android,web','--root',d,'--json'],{cwd:P,env});c.stdout.on('data',x=>s+=x);c.stderr.resume();c.on('close',()=>ok(s))});
 let t;try{t=JSON.parse(out).targets}catch{console.log('??',v,n,out.slice(0,600));return}
 for(const k of Object.keys(t)){console.log(`${v}/${n} ${k}: ${t[k].ok?'builds':'stops'}`);for(const e of (t[k].errors??[]).slice(0,2))console.log('   ',e.id,(e.file??'').replace(/.*node_modules/,'node_modules')+':'+e.line,'|',e.message.slice(0,900));if(!t[k].ok&&!t[k].errors?.length)console.log('   ',(t[k].diagnostics??[]).join(' ').slice(0,400))}}
const q=[...jobs];await Promise.all([1,2].map(async()=>{while(q.length)await one(q.shift())}));
