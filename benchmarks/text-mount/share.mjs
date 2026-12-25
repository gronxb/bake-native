// What a scroll costs more, calculated from the mount row. See "Scrolling" in README.md. Nothing here is a measured scroll.
//   share.mjs <ios|android> <wrapped|fits|address> <results of the main starts> <results of the comparison> <bind calls / mount calls>
// The first folder has <target>-scroll-control.jsonl and, from `run.py ... starts`, <target>-scroll-starts.json: which of its starts count.
// The second folder has <target>-mount-compare.json and core-visit-compare.json.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ROW_HEIGHT, ROWS } from './page/rows.ts';

const LIMIT = 3; // %
/** The gate's scroll on iOS: 9,600 points down and the same way back. */
const IOS_POINTS = 2 * 9600;

/** The upper end of the change in the unit of the row, and never below 0: a side that is faster does not pay for the other. */
export const upper = ({ base, high }) => Math.max(0, (base * high) / 100);

/** { cpuMs, rows, texts } of the starts of `main`, each the value that counts most against us. */
export function worst(target, text, starts) {
  const found = starts.map((output) => {
    const line = new RegExp(`^text-${text}-scroll (.*)$`, 'm').exec(output)?.[1];
    const field = (name) => new RegExp(`\\b${name}=([\\d.,]+)`).exec(line ?? '')?.[1];
    const rows =
      target === 'ios'
        ? Math.ceil(IOS_POINTS / ROW_HEIGHT[text])
        : field('rows')
            ?.split(',')
            .reduce((sum, n) => sum + Number(n), 0);
    const start = { cpuMs: Number(field('mainCpuMs')), rows, texts: Number(field('texts')) };
    if (!Object.values(start).every((n) => n > 0)) throw new Error(`a start says too little: ${line}`);
    return start;
  });
  if (found.length < 4) throw new Error(`${found.length} starts of main, not 4`);
  return {
    cpuMs: Math.min(...found.map((s) => s.cpuMs)),
    rows: Math.max(...found.map((s) => s.rows)),
    texts: Math.max(...found.map((s) => s.texts)),
  };
}

/** The starts that count. `said`: the file of `run.py ... starts`, or undefined for a control, of which all count. */
export function counting(lines, said) {
  if (!said) return lines;
  if (said.closed) throw new Error(said.closed);
  const used = lines.filter((_, i) => said.used.includes(i + 1));
  if (used.length !== said.used.length) throw new Error('the starts are not those of the file');
  return used;
}

/** The added share of the scroll in %. `mount` in ns for the page, `visit` in ns for one text. */
export function share({ text, mount, visit, bind, cpuMs, rows, texts }) {
  if (!(bind > 0)) throw new Error('the calls of a bound slot, divided by those of a mount');
  const work = (upper(mount) / ROWS[text]) * Math.max(1, bind) * rows;
  const visits = upper(visit) * texts * rows;
  return { work: (work / (cpuMs * 1e6)) * 100, visits: (visits / (cpuMs * 1e6)) * 100 };
}

/** The visits of all texts on `main` alone, in % of its scroll. This is no part of the limit. */
export const visitsOnMain = ({ base }, { cpuMs, rows, texts }) => ((base * texts * rows) / (cpuMs * 1e6)) * 100;

function main([target, text, starts, results, bind]) {
  if (!['ios', 'android'].includes(target) || !(text in ROWS) || !results)
    throw new Error('see the first lines of share.mjs');
  const row = (file, name) => {
    const { dropped, rows } = JSON.parse(readFileSync(`${results}/${file}`, 'utf8'));
    if (dropped.length || rows[name]?.high === undefined) throw new Error(`${file} has no complete ${name}`);
    return rows[name];
  };
  const marks = `${starts}/${target}-scroll-starts.json`;
  const lines = counting(
    readFileSync(`${starts}/${target}-scroll-control.jsonl`, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    existsSync(marks) ? JSON.parse(readFileSync(marks, 'utf8')) : undefined,
  );
  if (lines.some(({ exit }) => exit !== 0)) throw new Error('a start of main failed');
  const from = worst(
    target,
    text,
    lines.map(({ output }) => output),
  );
  const visit = row('core-visit-compare.json', `text-${text}-visit visitNs`);
  const { work, visits } = share({
    text,
    mount: row(`${target}-mount-compare.json`, `text-${text}-mount firstCommitMs`),
    visit,
    bind: Number(bind),
    ...from,
  });
  const sum = work + visits;
  console.log(
    `${target} ${text}: ${from.rows} rows, ${from.texts} texts, ${from.cpuMs} ms on main. Calculated from the mount row: ` +
      `${work.toFixed(2)} % for the rows + ${visits.toFixed(2)} % for the visits = ${sum.toFixed(2)} %: ` +
      (sum <= LIMIT ? 'ok' : `ABOVE ${LIMIT} %: time this page on both sides`),
  );
  const alone = visitsOnMain(visit, from);
  console.log(
    `main alone: the visits of all texts are ${alone.toFixed(2)} % of the scroll${alone > LIMIT ? ': REPORT THIS AT ONCE' : ''}`,
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
