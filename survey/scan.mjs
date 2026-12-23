import { readFileSync, readdirSync } from 'node:fs'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const req = createRequire('CHECKOUT/packages/cli/package.json');
const { parseAst } = await import(pathToFileURL(createRequire(createRequire('CHECKOUT/package.json').resolve('vite')).resolve('rolldown/parseAst')).href);
const { intlReport } = await import('file:///CHECKOUT/packages/compiler/src/intl-uses.ts');
const nm = 'NOTES/pk/node_modules/';
const own = new Set(['NumberFormat','DateTimeFormat','Collator','getCanonicalLocales']);
for (const n of ['i18next','react-i18next','react-intl','@formatjs/intl','intl-messageformat','@formatjs/icu-messageformat-parser','@formatjs/icu-skeleton-parser','date-fns','dayjs/esm','dayjs','luxon']) {
  let files = 0, bad = 0; const named = new Set(), unk = [], rng = [], raw = [];
  for (const f of readdirSync(nm + n, { recursive: true, encoding: 'utf8' })) {
    if (!/\.m?js$/.test(f) || /node_modules|\bcdn\b|\.min\.|umd|amd|global|cjs/.test(f) && n !== 'dayjs') continue;
    const s = readFileSync(nm + n + '/' + f, 'utf8'); files++;
    if (!/Intl|formatRange/.test(s)) continue;
    let p; try { p = parseAst(s); } catch { bad++; continue; }
    const r = intlReport(p), at = (x) => f.replaceAll('\\', '/') + ':' + s.slice(0, x.start).split('\n').length;
    for (const m of r.members) if (!own.has(m.name)) named.add(m.name);
    r.unknown.forEach((u) => unk.push(at(u))); r.ranges.forEach((u) => rng.push(at(u)));
    for (const m of s.matchAll(/\.formatRange(ToParts)?\b/g)) raw.push(at({ start: m.index }));
  }
  console.log(n, JSON.stringify({ files, bad, named: [...named], unk, rng, rangeText: raw.slice(0, 8), rangeTotal: raw.length }));
}
