import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const { parseAst } = await import(pathToFileURL(createRequire(createRequire('CHECKOUT/package.json').resolve('vite')).resolve('rolldown/parseAst')).href);
const { intlReport } = await import('file:///CHECKOUT/packages/compiler/src/intl-uses.ts');
for (const s of ['const x={...Intl}','f(Intl)','Intl[k]','new Intl.NumberFormat("ko").formatRange(1,2)','const f=new Intl.DateTimeFormat("ko");if(f.formatRange)f.formatRange(1,2)']) { const r = intlReport(parseAst(s)); console.log(s, '| unknown', r.unknown.length, 'ranges', r.ranges.length); }
