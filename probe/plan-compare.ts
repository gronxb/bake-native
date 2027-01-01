import {execFileSync} from 'node:child_process';
const [,,repo,headDir,parDir,tip]=process.argv;
const H=await import(headDir+'/tools/check-plan.ts'),P=await import(parDir+'/tools/check-plan.ts');
const g=(...a)=>execFileSync('git',['-C',repo,...a],{encoding:'utf8',maxBuffer:1<<28});
const cs=g('rev-list','--first-parent','-n','200',tip).trim().split('\n');
const sum:any={commits:0,typecheckAdded:0,jsbuildAdded:0,otherAdded:0,lost:0,headNoTypecheck:0,noTypecheckWithJson:[] as string[],onlyJsBuildNew:[] as string[]};
for(const o of [{},{quick:true},{cargo:false}]){const t:any={lost:0,added:{}};for(const c of cs){let f;try{f=g('diff','--name-only','--no-renames',c+'^',c).trim().split('\n').filter(Boolean)}catch{continue}
 const h=new Set(H.plan(f,o).run),p=new Set(P.plan(f,o).run);for(const x of p)if(!h.has(x)){t.lost++;console.log('LOST',c,x)}
 for(const x of h)if(!p.has(x))t.added[x as string]=(t.added[x as string]??0)+1;
 if(!Object.keys(o).length){sum.commits++;if(!h.has('typecheck')){sum.headNoTypecheck++;const j=f.filter(x=>/\.json$/.test(x));if(j.length)sum.noTypecheckWithJson.push(c.slice(0,9)+' '+j.join(' '))}else if(!p.has('js-build'))sum.onlyJsBuildNew.push(c.slice(0,9)+' '+f.filter(x=>/\.[cm]?[jt]sx?$|json$/.test(x)).slice(0,3).join(' '))}}
 console.log(JSON.stringify(o),JSON.stringify(t))}
console.log(JSON.stringify(sum,null,1))
