// Bundles small uses with unused code removed, then asks the new rule. No CLI, no renderer.
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const vite = createRequire('CHECKOUT/package.json').resolve('vite');
const { build, parseAst } = await import(pathToFileURL(vite).href);
const { intlReport } = await import('file:///CHECKOUT/packages/compiler/src/intl-uses.ts');
const A = { 'luxon: one date': "import {DateTime} from 'luxon';console.log(DateTime.now().toLocaleString())", 'luxon: ISO only': "import {DateTime} from 'luxon';console.log(DateTime.now().toISO())",
 'react-intl: one number': "import {IntlProvider,FormattedNumber} from 'react-intl';console.log(IntlProvider,FormattedNumber)", 'react-intl: createIntl': "import {createIntl} from 'react-intl';console.log(createIntl({locale:'ko'}).formatNumber(1))",
 i18next: "import i from 'i18next';console.log(i.t('x'))", 'date-fns': "import {format,intlFormat} from 'date-fns';console.log(format(0,'P'),intlFormat(0))", 'dayjs/esm': "import d from 'dayjs/esm/index.js';console.log(d())" };
await Promise.all(Object.entries(A).map(async ([n, code]) => {
  const r = await build({ configFile: false, logLevel: 'silent', root: 'NOTES/pk', plugins: [{ name: 'm', resolveId: (i) => (i === 'main' ? 'NOTES/pk/main.js' : null), load: (i) => (i.endsWith('/pk/main.js') ? code : null) }], build: { write: false, minify: false, rollupOptions: { input: 'main', external: ['react', 'react/jsx-runtime'] } } });
  const c = r.output[0].code, p = intlReport(parseAst(c));
  console.log(n, '| unknown', p.unknown.length, '| ranges', p.ranges.length, '| hiddenRanges', p.hiddenRanges.map((h) => c.slice(0, h.start).split('\n').at(-1).trim() + c.slice(h.start).split('\n')[0]));
}));
