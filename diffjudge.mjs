import {readFileSync as R,readdirSync as D,existsSync as E} from 'node:fs';import {pathToFileURL as U} from 'node:url';
const [a,b,...roots]=process.argv.slice(2);const L=(r,f)=>import(U(r+'/tests/e2e/parity5/'+f));
const A=await L(a,'compare.ts'),B=await L(b,'compare.ts'),{variantOf,paintTree}=await L(b,'cell.ts');const rd=f=>JSON.parse(R(f,'utf8'));
for(const root of roots){let n=0,oa=0,ob=0;const l=[];for(const c of D(root)){const d=root+'/'+c+'/';if(!E(d+'report.json'))continue;const r=rd(d+'report.json');if(!E(d+r.platform+'.json')||!E(d+'chromium.json'))continue;
 const nat=paintTree(rd(d+r.platform+'.json').tree,r.scale),web=rd(d+'chromium.json'),o={scale:r.scale,fonts:variantOf(r.variant)?.fonts,platform:r.platform};
 const x=A.compareTrees(structuredClone(nat),structuredClone(web),o),y=B.compareTrees(nat,web,o);n++;oa+=!x.different;ob+=!y.different;
 if(x.different!==y.different)l.push((x.different?'FAIL -> PASS ':'PASS -> FAIL ')+c+' '+B.describe(y).slice(0,2).join(' ; '));}
 console.log(root,{cells:n,passMain:oa,passNew:ob},l)}
