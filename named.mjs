import {readFileSync as R,readdirSync as D,existsSync as E} from 'node:fs';import {pathToFileURL as U} from 'node:url';
const [b,...roots]=process.argv.slice(2);const L=(f)=>import(U(b+'/tests/e2e/parity5/'+f));
const B=await L('compare.ts'),{variantOf,paintTree}=await L('cell.ts');const rd=f=>JSON.parse(R(f,'utf8'));
for(const root of roots){let n=0,open=[],openPass=0,empty=[],hidden=[],missing=[];for(const c of D(root)){const d=root+'/'+c+'/';if(!E(d+'report.json'))continue;const r=rd(d+'report.json');if(!E(d+r.platform+'.json')||!E(d+'chromium.json'))continue;n++;
 const y=B.compareTrees(paintTree(rd(d+r.platform+'.json').tree,r.scale),rd(d+'chromium.json'),{scale:r.scale,fonts:variantOf(r.variant)?.fonts,platform:r.platform});
 if(y.openPlaces.length){open.push(c+': '+y.openPlaces.join('; '));openPass+=!y.different}if(y.emptyBoxes.length)empty.push(c);if(y.notShown.length)hidden.push(c);if(y.notOnNative?.length)missing.push(c+": "+y.notOnNative.map(x=>x.path+" "+x.tag).join("; "))}
 console.log(root,{cells:n,open:open.length,openPass,empty:empty.length,hidden:hidden.length,missing:missing.length});console.log(missing.join("\n"));console.log(open.slice(0,12).join('\n'))}
