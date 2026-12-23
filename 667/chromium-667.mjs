// Writes the table of expected strings: the page's own module, run in Chromium.
import { readFileSync, writeFileSync } from 'node:fs'; import { createRequire, stripTypeScriptTypes } from 'node:module';
const W='CHECKOUT/', P='CHECKOUT/';
const { chromium } = createRequire(P+'tests/e2e/package.json')('playwright');
const src=stripTypeScriptTypes(readFileSync(W+'tests/intl-format/react/src/number-options.ts','utf8')).replace(/^export /m,'')
 +'\nconst visible='+readFileSync(W+'tests/intl-format/react/src/languages.ts','utf8').match(/export const visible = \(text: string\) =>([\s\S]*?\);\n)/)[1].replace(/^/,'(text)=>')
 +'\nreturn Object.fromEntries(Object.entries(NUMBER_OPTIONS).map(([g,rows])=>[g,Object.fromEntries(rows.map(([id,f])=>{let v;try{v=visible(f())}catch(e){v="error: "+e.message}return[id,v]}))]))';
const b=await chromium.launch();const p=await b.newPage();const t=await p.evaluate(s=>new Function(s)(),src);const v=b.version();await b.close();
const major=v.split('.')[0];
writeFileSync(W+'tests/e2e/support/intl-number-options.ts',`// What Chromium ${major} shows for each row of tests/intl-format/react/src/number-options.ts. The web target
// is Chromium, so this table is checked there too. "<00A0>" is that character: the screen spells out
// spaces and marks that accessibility text would drop or merge.
export const CHROMIUM_NUMBER_OPTIONS: Record<string, Record<string, string>> = ${JSON.stringify(t,null,2)};
`);
console.log(v,Object.keys(t).length,'groups',Object.values(t).reduce((n,g)=>n+Object.keys(g).length,0),'rows; errors',JSON.stringify(t).split('error:').length-1);
for(const g of ['ko-sign-styles','en-accounting','ko-compact-styles','en-exponent','en-units'])console.log(g,t[g]);
