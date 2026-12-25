// The 84 locale rows of #1137, and two for a numbering system that does not count, on Windows, without an app: node windows-locales.mjs <native/hermes/artifacts/windows/x64> [--fixed]
//
// Bakes the rows with hermesc.exe and lets bakenative_hermes_smoke.exe of the same folder run them. That program prints
// what a script returns; its own checks fail afterwards ("SMOKE FAILED"), because the script is not its own.
// It runs twice, and both runs must agree. Only a folder for temporary files is written, and removed again.
//   without --fixed  only measures: exit 0 when all 86 rows were read twice with the same result
//   --fixed          also exit 1 when a name or a text is wrong
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function rows() {
  const run = (f) => {
    try {
      return f();
    } catch (e) {
      return `${e.name}: ${e.message}`;
    }
  };
  const at = Date.UTC(2026, 0, 5, 7, 5);
  const words = ['一', '丁', '阿', '八', '龜', '中', 'б', 'а', 'ђ', 'д', 'z', 'a'];
  const compact = { notation: 'compact' };
  const rowsOfLocales = [
    'zh-TW', 'zh-HK', 'zh-CN', 'sr-RS', 'sr-ME', 'uz-AF', 'zh-Hant-TW', 'zh-Hant-HK', 'zh-Hans-CN', 'sr-Cyrl-RS',
    'sr-Latn-RS', 'sr-Latn-ME', 'uz-Arab-AF', 'ko-KR',
  ].flatMap((l) =>
    [
      ['number', () => {
        const f = new Intl.NumberFormat(l, compact);
        return [f.resolvedOptions().locale, f.format(12345678), f.format(1234567890)];
      }],
      ['number long', () => new Intl.NumberFormat(l, { ...compact, compactDisplay: 'long' }).format(12345678)],
      ['date long', () => {
        const f = new Intl.DateTimeFormat(l, { dateStyle: 'full', timeZone: 'UTC' });
        return [f.resolvedOptions().locale, f.format(at)];
      }],
      ['date weekday', () =>
        new Intl.DateTimeFormat(l, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(at)],
      ['collator', () => {
        const c = new Intl.Collator(l);
        return [c.resolvedOptions().locale, words.toSorted(c.compare).join('')];
      }],
      ['supported', () =>
        [Intl.NumberFormat, Intl.DateTimeFormat, Intl.Collator].map((I) => I.supportedLocalesOf([l, 'xx-YY']).join())],
    ].map(([name, f]) => [`${l} ${name}`, run(f)]),
  );
  // "roman" is no numbering system of ECMA-402: the resolved name is the app's, without it, never ICU's name with a script.
  const rowsOfSystems = ['zh-TW-u-nu-roman', 'zh-HK-u-nu-roman'].map((l) => [
    `${l} number`,
    run(() => {
      const f = new Intl.NumberFormat(l);
      return [f.resolvedOptions().locale, f.format(1234567.5)];
    }),
  ]);
  return [...rowsOfLocales, ...rowsOfSystems];
}

// What Chromium 78.3's ICU data gives for the same rows (Node 24, ICU 78.3).
const CHROMIUM = [
  ["zh-TW number", ["zh-TW", "1235萬", "12億"]],
  ["zh-TW number long", "1235萬"],
  ["zh-TW date long", ["zh-TW", "2026年1月5日 星期一"]],
  ["zh-TW date weekday", "1月5日週一"],
  ["zh-TW collator", ["zh-TW", "一丁八中阿龜azабдђ"]],
  ["zh-TW supported", ["zh-TW", "zh-TW", "zh-TW"]],
  ["zh-HK number", ["zh-HK", "12M", "1.2B"]],
  ["zh-HK number long", "12M"],
  ["zh-HK date long", ["zh-HK", "2026年1月5日星期一"]],
  ["zh-HK date weekday", "1月5日週一"],
  ["zh-HK collator", ["zh-HK", "一丁八中阿龜azабдђ"]],
  ["zh-HK supported", ["zh-HK", "zh-HK", "zh-HK"]],
  ["zh-CN number", ["zh-CN", "1235万", "12亿"]],
  ["zh-CN number long", "1235万"],
  ["zh-CN date long", ["zh-CN", "2026年1月5日星期一"]],
  ["zh-CN date weekday", "1月5日周一"],
  ["zh-CN collator", ["zh-CN", "阿八丁龜一中azабдђ"]],
  ["zh-CN supported", ["zh-CN", "zh-CN", "zh-CN"]],
  ["sr-RS number", ["sr-RS", "12 мил.", "1,2 млрд."]],
  ["sr-RS number long", "12 милиона"],
  ["sr-RS date long", ["sr-RS", "понедељак, 5. јануар 2026."]],
  ["sr-RS date weekday", "пон 5. јан"],
  ["sr-RS collator", ["sr-RS", "абдђaz一丁中八阿龜"]],
  ["sr-RS supported", ["sr-RS", "sr-RS", "sr-RS"]],
  ["sr-ME number", ["sr-ME", "12 mil.", "1,2 mlrd."]],
  ["sr-ME number long", "12 miliona"],
  ["sr-ME date long", ["sr-ME", "ponedeljak, 5. januar 2026."]],
  ["sr-ME date weekday", "pon 5. jan"],
  ["sr-ME collator", ["sr-ME", "абдђaz一丁中八阿龜"]],
  ["sr-ME supported", ["sr-ME", "sr-ME", "sr-ME"]],
  ["uz-AF number", ["uz-AF", "۱۲M", "۱٫۲G"]],
  ["uz-AF number long", "۱۲M"],
  ["uz-AF date long", ["uz-AF", "AP ۱۴۰۴ Dey ۱۵, دوشنبه"]],
  ["uz-AF date weekday", "Dey ۱۵, د."],
  ["uz-AF collator", ["uz", "azабдђ一丁中八阿龜"]],
  ["uz-AF supported", ["uz-AF", "uz-AF", "uz-AF"]],
  ["zh-Hant-TW number", ["zh-Hant-TW", "1235萬", "12億"]],
  ["zh-Hant-TW number long", "1235萬"],
  ["zh-Hant-TW date long", ["zh-Hant-TW", "2026年1月5日 星期一"]],
  ["zh-Hant-TW date weekday", "1月5日週一"],
  ["zh-Hant-TW collator", ["zh-Hant-TW", "一丁八中阿龜azабдђ"]],
  ["zh-Hant-TW supported", ["zh-Hant-TW", "zh-Hant-TW", "zh-Hant-TW"]],
  ["zh-Hant-HK number", ["zh-Hant-HK", "12M", "1.2B"]],
  ["zh-Hant-HK number long", "12M"],
  ["zh-Hant-HK date long", ["zh-Hant-HK", "2026年1月5日星期一"]],
  ["zh-Hant-HK date weekday", "1月5日週一"],
  ["zh-Hant-HK collator", ["zh-Hant-HK", "一丁八中阿龜azабдђ"]],
  ["zh-Hant-HK supported", ["zh-Hant-HK", "zh-Hant-HK", "zh-Hant-HK"]],
  ["zh-Hans-CN number", ["zh-Hans-CN", "1235万", "12亿"]],
  ["zh-Hans-CN number long", "1235万"],
  ["zh-Hans-CN date long", ["zh-Hans-CN", "2026年1月5日星期一"]],
  ["zh-Hans-CN date weekday", "1月5日周一"],
  ["zh-Hans-CN collator", ["zh-Hans-CN", "阿八丁龜一中azабдђ"]],
  ["zh-Hans-CN supported", ["zh-Hans-CN", "zh-Hans-CN", "zh-Hans-CN"]],
  ["sr-Cyrl-RS number", ["sr-Cyrl-RS", "12 мил.", "1,2 млрд."]],
  ["sr-Cyrl-RS number long", "12 милиона"],
  ["sr-Cyrl-RS date long", ["sr-Cyrl-RS", "понедељак, 5. јануар 2026."]],
  ["sr-Cyrl-RS date weekday", "пон 5. јан"],
  ["sr-Cyrl-RS collator", ["sr-Cyrl-RS", "абдђaz一丁中八阿龜"]],
  ["sr-Cyrl-RS supported", ["sr-Cyrl-RS", "sr-Cyrl-RS", "sr-Cyrl-RS"]],
  ["sr-Latn-RS number", ["sr-Latn-RS", "12 mil.", "1,2 mlrd."]],
  ["sr-Latn-RS number long", "12 miliona"],
  ["sr-Latn-RS date long", ["sr-Latn-RS", "ponedeljak, 5. januar 2026."]],
  ["sr-Latn-RS date weekday", "pon 5. jan"],
  ["sr-Latn-RS collator", ["sr-Latn-RS", "azабдђ一丁中八阿龜"]],
  ["sr-Latn-RS supported", ["sr-Latn-RS", "sr-Latn-RS", "sr-Latn-RS"]],
  ["sr-Latn-ME number", ["sr-Latn-ME", "12 mil.", "1,2 mlrd."]],
  ["sr-Latn-ME number long", "12 miliona"],
  ["sr-Latn-ME date long", ["sr-Latn-ME", "ponedeljak, 5. januar 2026."]],
  ["sr-Latn-ME date weekday", "pon 5. jan"],
  ["sr-Latn-ME collator", ["sr-Latn", "azабдђ一丁中八阿龜"]],
  ["sr-Latn-ME supported", ["sr-Latn-ME", "sr-Latn-ME", "sr-Latn-ME"]],
  ["uz-Arab-AF number", ["uz-Arab-AF", "۱۲M", "۱٫۲G"]],
  ["uz-Arab-AF number long", "۱۲M"],
  ["uz-Arab-AF date long", ["uz-Arab-AF", "AP ۱۴۰۴ Dey ۱۵, دوشنبه"]],
  ["uz-Arab-AF date weekday", "Dey ۱۵, د."],
  ["uz-Arab-AF collator", ["uz", "azабдђ一丁中八阿龜"]],
  ["uz-Arab-AF supported", ["uz-Arab-AF", "uz-Arab-AF", "uz-Arab-AF"]],
  ["ko-KR number", ["ko-KR", "1235만", "12억"]],
  ["ko-KR number long", "1235만"],
  ["ko-KR date long", ["ko-KR", "2026년 1월 5일 월요일"]],
  ["ko-KR date weekday", "1월 5일 (월)"],
  ["ko-KR collator", ["ko", "龜阿一丁中八azабдђ"]],
  ["ko-KR supported", ["ko-KR", "ko-KR", "ko-KR"]],
  ["zh-TW-u-nu-roman number", ["zh-TW", "1,234,567.5"]],
  ["zh-HK-u-nu-roman number", ["zh-HK", "1,234,567.5"]],
];
const TWIN = {
  'zh-TW': 'zh-Hant-TW', 'zh-HK': 'zh-Hant-HK', 'zh-CN': 'zh-Hans-CN', 'sr-RS': 'sr-Cyrl-RS', 'sr-ME': 'sr-Latn-ME',
  'uz-AF': 'uz-Arab-AF',
};

// Sorted like Chromium on `main` and not after #1137. A row that passes is no proof for these.
const KNOWN = ['sr-ME collator'];

const fixed = process.argv.includes('--fixed');
const [folder] = process.argv.slice(2).filter((arg) => arg !== '--fixed');
if (!folder) {
  console.error('usage: node windows-locales.mjs <native/hermes/artifacts/windows/x64> [--fixed]');
  process.exit(2);
}
const exe = (name) => resolve(folder, name);
const temp = mkdtempSync(join(tmpdir(), 'bake-locales-'));
const measure = () => {
  const { stdout, error } = spawnSync(exe('bakenative_hermes_smoke.exe'), [join(temp, 'rows.hbc')], {
    encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60_000,
  });
  const line = /load -> ok=1 value=(\[.*\])\s*$/m.exec(stdout ?? '');
  if (!line) throw new Error(`no rows: ${error?.message ?? ''}\n${(stdout ?? '').slice(0, 2000)}`);
  return line[1];
};
let text;
try {
  // Only ASCII goes in and comes out, so that no code page changes a letter.
  const ascii = (s) => s.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const escape = `(s) => s.replace(/[\\u0080-\\uffff]/g, (c) => '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))`;
  writeFileSync(join(temp, 'rows.js'), ascii(`(${escape})(JSON.stringify((${rows.toString()})()));\n`));
  const bake = spawnSync(exe('hermesc.exe'), ['-emit-binary', '-O', '-out', join(temp, 'rows.hbc'), join(temp, 'rows.js')], {
    encoding: 'utf8',
  });
  if (bake.status !== 0) throw new Error(`hermesc.exe: ${bake.error?.message ?? bake.stderr}`);
  text = measure();
  if (measure() !== text) throw new Error('two runs gave different rows');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (text) {
  const got = new Map(JSON.parse(text));
  // [the resolved name or undefined, the text]
  const split = (row, value) =>
    Array.isArray(value) && !row.endsWith('supported') ? [value[0], value.slice(1).join(' | ')] : [undefined, String(value)];
  const count = {};
  for (const [row, wanted] of CHROMIUM) {
    const [tag, ...kind] = row.split(' ');
    const [name, shown] = split(row, got.get(row));
    const [chromiumName, chromiumText] = split(row, wanted);
    const twin = TWIN[tag] && split(row, got.get(`${TWIN[tag]} ${kind.join(' ')}`))[1];
    // Chromium names a collator after its data ("ko"); Hermes keeps the region.
    const rightName = name === (kind[0] === 'collator' ? tag : chromiumName);
    let verdict = 'ok';
    if (!got.has(row)) verdict = 'MISSING';
    else if (shown !== chromiumText && (tag.includes('-u-') || (TWIN[tag] && shown !== twin))) verdict = 'WRONG TEXT';
    else if (!rightName) verdict = 'WRONG NAME';
    else if (shown !== chromiumText && KNOWN.includes(row)) verdict = 'KNOWN DIFFERENCE, SEE LIMITS';
    // The name with its script shows the same, or it is such a name: Windows has other data than Chromium.
    else if (shown !== chromiumText) verdict = 'other data';
    count[verdict] = (count[verdict] ?? 0) + 1;
    console.log([verdict.padEnd(10), row, name ?? '', shown, `with script: ${twin ?? '-'}`, `Chromium: ${chromiumText}`].join('\t'));
  }
  const sha = (name) => createHash('sha256').update(readFileSync(exe(name))).digest('hex').slice(0, 16);
  console.log(`Windows ${release()}, hermesvm.dll ${sha('hermesvm.dll')}, bakenative_hermes.dll ${sha('bakenative_hermes.dll')}`);
  const wrong = (count.MISSING ?? 0) + (fixed ? (count['WRONG TEXT'] ?? 0) + (count['WRONG NAME'] ?? 0) : 0);
  console.log(`locales: ${got.size} rows read, expected ${CHROMIUM.length}; ${JSON.stringify(count)}`);
  if (wrong > 0 || got.size !== CHROMIUM.length) process.exitCode = 1;
}
