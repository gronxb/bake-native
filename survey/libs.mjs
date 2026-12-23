import { readFileSync, writeFileSync } from 'node:fs'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const P='CHECKOUT/', W='CHECKOUT/', K='NOTES/pk/';
const { build } = await import(pathToFileURL(createRequire(P+'package.json').resolve('vite')).href);
const { chromium } = createRequire(P+'tests/e2e/package.json')('playwright');
writeFileSync(K+'libraries.ts', readFileSync(W+'tests/intl-format/react/src/libraries.ts','utf8'));
writeFileSync(K+'languages.ts', readFileSync(W+'tests/intl-format/react/src/languages.ts','utf8'));
writeFileSync(K+'entry.ts', "import { LIBRARIES } from './libraries.ts'; import { visible } from './languages.ts';\nglobalThis.out = Object.fromEntries(Object.entries(LIBRARIES).map(([g, make]) => { try { return [g, Object.fromEntries(make().map(([id, f]) => { let v; try { v = visible(String(f())); } catch (e) { v = 'error: ' + e.message; } return [id, v]; }))]; } catch (e) { return [g, { error: String(e) }]; } }));");
const r = await build({ configFile:false, logLevel:'warn', root:K, define:{'process.env.NODE_ENV':'"production"'}, build:{ write:false, minify:false, rollupOptions:{ input:K+'entry.ts', output:{ format:'iife' } } } });
const b = await chromium.launch(); const res={};
for (const tz of ['UTC','Asia/Seoul','America/New_York']) { const p = await (await b.newContext({ timezoneId: tz, locale:'en-US' })).newPage(); await p.addScriptTag({ content: r.output[0].code }); res[tz] = await p.evaluate(() => globalThis.out); }
const v=b.version().split('.')[0]; await b.close();
console.log('same in three time zones:', new Set(Object.values(res).map((x)=>JSON.stringify(x))).size===1); const t=res.UTC;
writeFileSync(W+'tests/e2e/support/intl-libraries.ts',`// What Chromium ${v} shows for each row of tests/intl-format/react/src/libraries.ts. The web target is\n// Chromium, so this table is checked there too. "<00A0>" is that character.\nexport const CHROMIUM_LIBRARIES: Record<string, Record<string, string>> = ${JSON.stringify(t,null,2)};\n`);
console.log(t);
