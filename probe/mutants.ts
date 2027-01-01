import {readFileSync,writeFileSync} from 'node:fs';import {execFileSync,spawnSync} from 'node:child_process';
const P='tools/check-plan.ts',C='tools/check.ts',J='tools/ci-tests.ts',Y='.github/workflows/parity.yml';
const R=String.raw`files: /\.[cm]?[jt]sx?$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$/,`;
const re=(x:string)=>`files: ${x},`;
const line="    id: 'typecheck',\n";
const rootStep=/    step\('types of tools[\s\S]*?\]\),\n/,pkgStep=/    step\('types of each package[^\n]*\n/;
const M:[string,[string,string|RegExp,string][]][]=[
['pattern without .js',[[P,R,re(String.raw`/\.[cm]?tsx?$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$/`)]]],
['pattern without .tsx',[[P,R,re(String.raw`/\.[cm]?[jt]s$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$/`)]]],
['pattern without .mts/.cts',[[P,R,re(String.raw`/\.[jt]sx?$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$/`)]]],
['pattern without tsconfig',[[P,R,re(String.raw`/\.[cm]?[jt]sx?$|(?:^|\/)package\.json$/`)]]],
['pattern without tsconfig.*.json',[[P,R,re(String.raw`/\.[cm]?[jt]sx?$|(?:^|\/)(?:tsconfig|package)\.json$/`)]]],
['pattern without package.json',[[P,R,re(String.raw`/\.[cm]?[jt]sx?$|(?:^|\/)tsconfig[^/]*\.json$/`)]]],
['pattern only in packages and tools',[[P,R,re(String.raw`/^(?:packages|tools)\/.*(?:\.[cm]?[jt]sx?|\.json)$/`)]]],
['lockfile no longer a full run',[[P,'pnpm-lock\\.yaml|','']]],
['does not wait for js-build',[[P,/(id: 'typecheck',[\s\S]*?)    needs: \['js-build'\],\n/,'$1']]],
['left out of --quick',[[P,line,line+'    slow: true,\n']]],
['report only: a failure is ignored',[[P,line,line+'    reportOnly: true,\n']]],
['files of a stage are ignored by plan()',[[P," && !files.some((f) => s.files?.test(f.path))",'']]],
['root step removed',[[C,rootStep,'']]],
['package step removed',[[C,pkgStep,'']]],
['root step prints the version only',[[C,"'node_modules/typescript/bin/tsc'),\n      '--noEmit',","'node_modules/typescript/bin/tsc'),\n      '--noEmit', '--version',"]]],
['package step with --no-bail',[[C,"['-r', '--if-present', 'typecheck']","['-r', '--no-bail', '--if-present', 'typecheck']"]]],
['docs skipped in the package step',[[C,"['-r', '--if-present', 'typecheck']","['-r', '--filter', '!@bake-native/docs', '--if-present', 'typecheck']"]]],
['stage out of ci-tests.ts only',[[J,"'typecheck', ",'']]],
['stage out of parity.yml only',[[Y,'names,typecheck,','names,']]],
['stage out of both',[[J,"'typecheck', ",''],[Y,'names,typecheck,','names,']]],
['project.json back to tsrs',[['project.json','tsc --noEmit','tsrs --noEmit']]],
['docs without a typecheck script',[['docs/package.json','    "typecheck": "tsrs --noEmit",\n','']]],
];
let red=0;for(const [name,ed] of M){for(const [f,a,b] of ed){const t=readFileSync(f,'utf8'),n=t.replace(a as any,b.includes('$1')?b:()=>b);if(n===t){console.log('NOT APPLIED',name);process.exitCode=1}writeFileSync(f,n)}
 const r=spawnSync('pnpm',['exec','vitest','run','tools/check-plan.test.ts','tools/ci-tests.test.ts','tools/ci-gate.test.ts'],{encoding:'utf8'});
 if(r.status)red++;const f=[...new Set([...r.stdout.matchAll(/FAIL\s+(.*)/g),...r.stderr.matchAll(/FAIL\s+(.*)/g)].map(m=>m[1].slice(0,110)))];
 console.log(r.status?'RED  ':'GREEN',name,'|',f.slice(0,2).join(' ; '));execFileSync('git',['reset','-q','--hard','HEAD'])}
console.log('mutants',M.length,'red',red);
