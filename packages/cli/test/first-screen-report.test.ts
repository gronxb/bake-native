// The error format of a bake whose first render read runtime values (first-screen-report.ts):
// fixed here, as the build prints it.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  firstScreenErrors,
  fixFor,
  parsePropReads,
  parseReads,
  rootPropErrors,
  stackFrames,
} from '../src/first-screen-report.ts';

const SOURCES = {
  'src/App.tsrx': ['export function App() @{', '  <Feed />', '}'],
  'src/Feed.tsrx': [
    'export function Feed() @{',
    '  const posted = Date.now();',
    '  <Post at={posted} name={host.props.name} />',
    '}',
  ],
};
// app.js line N maps to the source position this table names (the bundle's source map).
const MAP = {
  10: { file: 'src/App.tsrx', line: 2, column: 3 },
  20: { file: 'src/Feed.tsrx', line: 2, column: 18 },
  21: { file: 'src/Feed.tsrx', line: 3, column: 27 },
  90: { file: 'node_modules/octane/dist/index.js', line: 1, column: 1 },
  95: { file: 'packages/core/src/first-screen.js', line: 60, column: 5 },
};
const where = (line) => MAP[line] ?? null;
const lineOf = (file, line) => SOURCES[file]?.[line - 1] ?? '';
const stack = (...frames) => ['Error', ...frames.map(([name, line]) => `    at ${name} (app.js:${line}:1)`)].join('\n');
const bake = (locale, reads) => ({
  locale,
  text: `bake-frame: Error: FirstScreenReads: ${JSON.stringify(reads)}\n    at mount (app.js:99:1)`,
});

test('every read, at its source line, with the component path and the fix, once per place', () => {
  const now = { what: 'Date.now()', stack: stack(['standIn', 95], ['Feed', 20], ['renderComponent', 90], ['App', 10]) };
  const props = {
    what: 'host.props.name',
    stack: stack(['get props', 95], ['Feed', 21], ['renderComponent', 90], ['App', 10]),
  };
  const errors = firstScreenErrors([bake('en', [now, props]), bake('ko', [now, props])], where, lineOf);
  const out = 'or set bake: false in bake.config.ts (this app then has no baked first screen)';
  assert.deepEqual(
    errors.map((e) => `${e.file}:${e.line}:${e.column}: error: ${e.message}`),
    [
      [
        'src/Feed.tsrx:2:18: error: the first render reads Date.now() [en, ko]',
        '    2 |   const posted = Date.now();',
        '      |                  ^^^^^^^^^^',
        '  in App > Feed',
        `  fix: keep a default in state and set the real value in an effect, const [v, setV] = useState(…); useEffect(() => setV(…), []); or make it async and wait in an @pending branch (@try { … } @pending { … }; in .tsx, <Suspense fallback>); ${out} (first-screen-read).`,
      ].join('\n'),
      [
        'src/Feed.tsrx:3:27: error: the first render reads host.props.name [en, ko]',
        '    3 |   <Post at={posted} name={host.props.name} />',
        '      |                           ^^^^^^^^^^^^^^^',
        '  in App > Feed',
        `  fix: take it as a root component parameter with a default, export function App({ name = … }): the host's value follows right after the first commit; ${out} (first-screen-read).`,
      ].join('\n'),
    ],
  );
  for (const e of errors) assert.equal(e.id, 'first-screen-read');
});

test('a component invoked as an object method keeps its name in the diagnostic', () => {
  const read = { what: 'Date.now()', stack: stack(['Object.Feed [as component]', 20]) };
  assert.match(firstScreenErrors([bake(null, [read])], where, lineOf)[0].message, /\n  in Feed\n/);
});

test('a read in one locale only names that locale; without locales none', () => {
  const r = { what: 'Math.random()', stack: stack(['App', 10]) };
  assert.match(
    firstScreenErrors([bake('ko', [r])], where, lineOf)[0].message,
    /^the first render reads Math\.random\(\) \[ko\]\n/,
  );
  assert.match(
    firstScreenErrors([bake(null, [r])], where, lineOf)[0].message,
    /^the first render reads Math\.random\(\)\n/,
  );
});

test("parses Hermes stack frames and the reads in a bake's output", () => {
  assert.deepEqual(
    stackFrames(
      'Error\n    at App (app.js:12:34)\n    at anonymous (app.js:1:2)\n    at mount (address at app.hbc:1:9)',
    ),
    [
      { name: 'App', file: 'app.js', line: 12, column: 34 },
      { name: 'anonymous', file: 'app.js', line: 1, column: 2 },
    ],
  );
  assert.equal(parseReads('nothing here'), null);
  assert.deepEqual(parseReads('x FirstScreenReads: [{"what":"a","stack":""}]\ny'), [{ what: 'a', stack: '' }]);
});

test('parses V8 frames of a function called under another name (bake build previews in Node)', () => {
  assert.deepEqual(
    stackFrames('Error: crash\n    at Object.App [as component] (app.js:16825:24)\n    at Object.mount (chunks/app-main.js:9:3)'),
    [
      { name: 'Object.App', file: 'app.js', line: 16825, column: 24 },
      { name: 'Object.mount', file: 'chunks/app-main.js', line: 9, column: 3 },
    ],
  );
});

test('the fix names where the default goes, by kind', () => {
  assert.match(fixFor('host.props.userName'), /export function App\(\{ userName = … \}\)/);
  assert.match(
    fixFor('native.Storage.get'),
    /useEffect\(\(\) => setV\(Storage\.get\(…\)\), \[\]\); or make it async and wait in an @pending branch/,
  );
  assert.match(
    fixFor('Math.random()'),
    /keep a default in state and set the real value in an effect, .* or make it async and wait in an @pending branch/,
  );
  assert.match(
    fixFor('String.prototype.localeCompare()'),
    /sort or map case in an effect after the first render, or use a deterministic form in the first render: a code point comparison, \(a, b\) => \(a < b \? -1 : a > b \? 1 : 0\), or toUpperCase\(\) \/ toLowerCase\(\); the device's locale and ICU decide localeCompare; or set bake: false/,
  );
  assert.match(
    fixFor("hasNative('Share')"),
    /useState\(false\); useEffect\(\(\) => setHas\(hasNative\('Share'\)\), \[\]\)/,
  );
  assert.match(
    fixFor("Dimensions.get('window')"),
    /lay the first screen out with flex and percentages, .* read Dimensions\.get\('window'\) \(or useWindowDimensions\(\)\) only after the first commit/,
  );
  assert.match(fixFor('PixelRatio.get()'), /read PixelRatio\.get\(\) .* only after the first commit/);
  assert.match(fixFor('PixelRatio.get()', true), /lay the first screen out with flex .* is not the device's$/);
  for (const w of ['host.props', 'Date.now()', 'native.X.y', "hasNative('Share')", "Dimensions.get('window')"])
    assert.match(fixFor(w), /or set bake: false in bake\.config\.ts/);
});

test('root props: a destructured key without a default, and a key read whole that none covers', () => {
  const lookups = {
    at: (o) => ({ 5: { file: 'src/App.tsrx', line: 1, column: 26 } })[o] ?? null,
    where,
    lineOf: (f, l) => (f === 'src/App.tsrx' && l === 1 ? 'export function App({ name, count = 0 }) @{' : lineOf(f, l)),
  };
  const params = {
    keys: [
      { name: 'name', hasDefault: false, start: 5 },
      { name: 'count', hasDefault: true, start: 9 },
    ],
    whole: false,
  };
  const reads = [
    {
      locale: 'en',
      reads: [
        { key: 'name', stack: stack(['App', 10]) },
        { key: 'count', stack: stack(['App', 10]) },
        { key: 'title', stack: stack(['App', 10]) },
        { key: 'children', stack: stack(['render', 90]) },
      ],
    },
  ];
  const errors = rootPropErrors(params, reads, lookups);
  assert.deepEqual(
    errors.map((e) => `${e.file}:${e.line}:${e.column} ${e.message.split('\n')[0]}`),
    [
      "src/App.tsrx:1:26 the root component's prop name has no default, and a baked first screen renders without the host's props",
      'src/App.tsrx:2:3 the first render reads props.title [en]',
    ],
  );
  assert.deepEqual(rootPropErrors(null, [], lookups), []);
  assert.deepEqual(parsePropReads('x\nFirstScreenPropReads: [{"key":"a","stack":""}]\n✓ app.baked'), [
    { key: 'a', stack: '' },
  ]);
});
