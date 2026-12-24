// node tests/style-order/bench/native.mjs <old checkout> <new checkout> <out.json> [trial]
// The JavaScript of a commit on native: a style object to the encoder's map. Each sample is a process of its own.
// Both checkouts need `pnpm install --frozen-lockfile`. The release rows are judged (judge.mjs). The dev rows are for
// information, and the native CSS check is an empty function in them.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { begin, finish, PAIRS, pairs, report, save } from './stats.mjs';

async function sample(repo, mode) {
  const dev = mode === 'dev';
  globalThis.__BAKE_DEV__ = dev;
  globalThis.__BAKE_TARGET__ = 'ios';
  if (dev) globalThis.__bn = { lintInlineStyle: () => null };
  const load = (file) => import(pathToFileURL(`${repo}/packages/${file}`).href);
  const { createStyleEngine } = await load('core/src/style.js');
  const { encodePropsStyles, encodeExtraInlineCss } = await load('core/src/signal/style-keys.js');
  const { octaneStyle } = await load('octane/src/style.js');
  const { StyleSheet, styleKind, hostStyle } = createStyleEngine(dev);
  const [view, text] = [styleKind('View'), styleKind('Text')];
  const sheet = StyleSheet.create({ label: { fontSize: 14, color: '#111' } });
  const cases = {
    // The five rows of the first measurement.
    numbers: (i) => [view, { width: (i % 997) + 1, height: 40, padding: 8, flex: 1, opacity: (i % 100) / 100 }],
    textSeen: (i) => [
      view,
      { width: (i % 97) + '%', backgroundColor: i & 1 ? '#fff' : '#000', flexDirection: 'row', alignItems: 'center' },
    ],
    textNew: (i) => [
      view,
      { width: i / 1000 + '%', backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center' },
    ],
    label: (i) => [text, { fontSize: 10 + (i % 20), lineHeight: 20 + (i % 20), color: 'red' }],
    patch: (i) => [text, [sheet.label, { fontSize: 10 + (i % 700) }]],
    // Two names for one side, in both orders: the code that came with the source order.
    sideAfter: (i) => [view, { padding: 1 + (i % 7), paddingTop: 4 }],
    sideBefore: (i) => [view, { paddingTop: 4, padding: 1 + (i % 7) }],
  };
  const meta = { mayHaveExtra: false, checked: dev };
  const n = dev ? 200_000 : 1_000_000;
  const out = {};
  let sink = 0;
  for (const [renderer, convert] of [
    ['react', hostStyle],
    ['octane', (_, style) => octaneStyle(style)],
  ])
    for (const [name, make] of Object.entries(cases)) {
      let at = 0;
      const run = (count) => {
        for (const end = at + count; at < end; at++) {
          const style = convert(...make(at));
          meta.mayHaveExtra = false;
          sink += encodePropsStyles({ style }, meta).size;
          if (meta.mayHaveExtra) sink += encodeExtraInlineCss(style).length;
        }
      };
      run(n / 5);
      const start = process.hrtime.bigint();
      run(n);
      out[`${renderer}, ${name}`] = Number(process.hrtime.bigint() - start) / n;
    }
  if (!(sink > 0)) throw new Error('nothing was encoded');
  console.log(JSON.stringify(out));
}

const [first, second, third, trial] = process.argv.slice(2);
if (first === '--one') await sample(second, third);
else {
  const count = trial ? 2 : PAIRS;
  const about = begin(third, first, second, count);
  const data = {};
  const results = [];
  for (const mode of ['release', 'dev']) {
    data[mode] = await pairs(count, (side) =>
      JSON.parse(
        execFileSync(process.execPath, [import.meta.filename, '--one', side === 'old' ? first : second, mode], {
          encoding: 'utf8',
        }),
      ),
    );
    save(third, about, data);
    results.push(
      report(`Native commit, ${mode}`, { unit: 'ns', write: 'ns per commit', judged: mode === 'release' }, data[mode]),
    );
  }
  finish(results);
}
