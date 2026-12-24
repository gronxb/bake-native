// node tests/style-order/bench/web.mjs <old checkout> <new checkout> <out.json> [trial]
// 1,000 views in Chromium, one render per update, a release bundle. Each checkout bundles its own sources with its own
// compiler. Both need `pnpm install --frozen-lockfile`; Chromium comes from the new one. A value is the time for
// 1,000 views in ms, so it is also the time for one view in µs.
// judge.mjs has the limits: +3 % for each row, but 0.3 µs per write for `flex` of React.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ABSOLUTE } from './judge.mjs';
import { begin, finish, median, PAIRS, pairs, report, save } from './stats.mjs';

const [old, next, file, trial] = process.argv.slice(2);
const { chromium } = createRequire(`${next}/tests/e2e/package.json`)('playwright');
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { View } from '@bake-native/react';
const list = Array.from({ length: 1000 }, (_, i) => i); const One = (p) => <View style={p.make(p.v)}/>; const App = (p) => <View>{list.map((i) => <One key={i} v={p.v} make={p.make}/>)}</View>;
globalThis.mount = (box) => { const root = createRoot(box); return (make, v) => flushSync(() => root.render(<App make={make} v={v}/>)); };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { View } from '@bake-native/octane';
const list = Array.from({ length: 1000 }, (_, i) => i); function One(p) @{ <View style={p.make(p.v)}/> }
function App(p) @{ <View>@for (const i of list; key i) { <One v={p.v} make={p.make}/> }</View> }
globalThis.mount = (box) => { const root = createRoot(box); return (make, v) => flushSync(() => root.render(App, { make, v })); };`,
};
const ROWS = {
  number: (v) => ({ padding: 1 + (v % 7), width: 20 }),
  text: (v) => ({ padding: 1 + (v % 7) + '%', width: 20 }),
  flex: (v) => ({ flex: 1 + (v % 7), width: 20 }),
  other: (v) => ({ padding: 8, margin: 4, width: 20 + (v % 7) }),
  'number, side after': (v) => ({ padding: 1 + (v % 7), paddingTop: 4 }),
  'side, number after': (v) => ({ paddingTop: 4, padding: 1 + (v % 7) }),
  'text, side after': (v) => ({ padding: 1 + (v % 7) + '%', paddingTop: 4 }),
  'other, side after': (v) => ({ padding: 8, paddingTop: 4, width: 20 + (v % 7) }),
};

const count = trial ? 2 : PAIRS;
const about = begin(file, old, next, count);
const code = {};
about.bundles = {};
for (const [side, repo] of [
  ['old', old],
  ['new', next],
]) {
  const { bundle } = await import(pathToFileURL(`${repo}/tests/style-order/bundle.ts`).href);
  for (const name in APPS) {
    code[`${side} ${name}`] = await bundle(name, APPS[name], {});
    about.bundles[`${side} ${name}`] = createHash('sha256').update(code[`${side} ${name}`]).digest('hex').slice(0, 16);
  }
}
console.log(JSON.stringify(about.bundles));

const browser = await chromium.launch();
about.chromium = browser.version();
async function one(side, name) {
  const page = await browser.newPage();
  let crashed = false;
  page.on('crash', () => (crashed = true));
  await page.setContent('<!doctype html><body>');
  await page.addScriptTag({ type: 'module', content: code[`${side} ${name}`] });
  await page.waitForFunction(() => globalThis.mount);
  const times = await page.evaluate(
    (rows) => {
      const out = {};
      for (const [row, source] of rows) {
        // oxlint-disable-next-line no-eval -- the row arrives as text
        const make = (0, eval)(`(${source})`);
        const box = document.body.appendChild(document.createElement('div'));
        const show = globalThis.mount(box);
        const samples = [];
        let v = 0;
        for (; v < 40; v++) show(make, v);
        for (let i = 0; i < 40; i++) {
          const start = performance.now();
          for (let j = 0; j < 3; j++) show(make, v++);
          samples.push((performance.now() - start) / 3);
        }
        out[row] = samples;
        box.remove();
      }
      return out;
    },
    Object.entries(ROWS).map(([row, make]) => [row, make.toString()]),
  );
  if (crashed) throw new Error(`${side} ${name}: the page crashed, so the run does not count`);
  await page.close();
  return Object.fromEntries(Object.entries(times).map(([row, samples]) => [row, median(samples)]));
}
const data = {};
const results = [];
try {
  for (const name in APPS) {
    data[name] = await pairs(count, (side) => one(side, name));
    save(file, about, data);
    results.push(
      report(
        `Web update, ${name}`,
        { unit: 'ms for 1,000 views', write: 'µs per write', absolute: ABSOLUTE[name] },
        data[name],
      ),
    );
  }
  finish(results);
} finally {
  await browser.close();
}
