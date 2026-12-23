import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { UPSTREAM_SOURCE } from '../src/index.js';
import { linksOf, stageEntries, stagingId } from '../src/staging.js';

const file = (relPath: string, text = '') => ({ relPath, data: Buffer.from(text) });
const text = (entries: { relPath: string; data: Buffer }[], path: string) =>
  entries.find((e) => e.relPath === path)?.data.toString('utf8');

const rules = {
  version: '1.0.0',
  excludedPrefixes: ['audit/'],
  cuts: [{ file: 'app.js', what: 'the audit panel', code: 'open(()=>import("./audit/audit.js"));' }],
  unresolvedLinks: ['served.js'],
};
const archive = () => [
  file('index.html', '<script src="./served.js"></script><script type="module" src="./app.js"></script>'),
  file('app.js', 'import"./core.js";open(()=>import("./audit/audit.js"));start();'),
  file('core.js', 'export const a=1;'),
  file('audit/audit.js', 'import"../core.js";'),
];

describe('staging the DevTools files', () => {
  test('leaves a part out together with the code that opens it', () => {
    const staged = stageEntries(archive(), rules);
    assert.deepEqual(
      staged.map((e) => e.relPath),
      ['index.html', 'app.js', 'core.js'],
    );
    assert.equal(text(staged, 'app.js'), 'import"./core.js";start();');
    assert.equal(text(staged, 'core.js'), 'export const a=1;');
  });

  test('fails when upstream changed, moved or doubled the code to cut', () => {
    const changed = archive();
    changed[1] = file('app.js', 'open(()=>import("./audit/audit.js"),2);');
    assert.throws(() => stageEntries(changed, rules), /app\.js has the audit panel 0 times/);
    const doubled = archive();
    doubled[1] = file('app.js', rules.cuts[0].code.repeat(2));
    assert.throws(() => stageEntries(doubled, rules), /app\.js has the audit panel 2 times/);
    assert.throws(
      () => stageEntries([archive()[0], archive()[2], archive()[3]], rules),
      /app\.js is missing: the audit panel was in it/,
    );
  });

  test('fails when a part to leave out is not where the list says', () => {
    const moved = archive();
    moved[3] = file('panels/audit.js');
    assert.throws(() => stageEntries(moved, rules), /nothing to leave out at audit\/: it was moved or renamed/);
  });

  test('fails when a shipped file links to a file that is not shipped', () => {
    for (const link of [
      'import"./audit/audit.js";',
      'import{a}from"./audit/audit.js";',
      'export*from"./audit/audit.js";',
      'const l=()=>import("./audit/audit.js");',
      'new Worker(new URL("./audit/audit.js",import.meta.url));',
    ])
      assert.throws(
        () => stageEntries([...archive(), file('other.js', link)], rules),
        /other\.js links to audit\/audit\.js, which is not shipped/,
        link,
      );
    assert.throws(
      () => stageEntries([...archive(), file('page.html', '<script src="./audit/audit.js"></script>')], rules),
      /page\.html links to audit\/audit\.js/,
    );
  });

  test('fails when an expected open link is gone', () => {
    const entries = archive();
    entries[0] = file('index.html', '<script type="module" src="./app.js"></script>');
    assert.throws(() => stageEntries(entries, rules), /no file links to served\.js any more/);
  });

  test('reads links, not text that looks like one', () => {
    assert.deepEqual(linksOf('a/b.js', 'import x from "../c.js";import("https://x.y/z.js");import("lit");'), ['c.js']);
    assert.deepEqual(linksOf('a/b.js', 'new URL(`./${name}.json`,import.meta.url);t.from("./no.js")'), []);
    assert.deepEqual(linksOf('p.html', '<link href="/a.css?v=1"><a href="#top"></a>'), ['a.css']);
  });

  test('other rules get another id', () => {
    assert.match(stagingId(rules), /^[0-9a-f]{12}$/);
    assert.notEqual(stagingId(rules), stagingId({ ...rules, excludedPrefixes: [] }));
    assert.notEqual(stagingId(rules), stagingId({ ...rules, cuts: [] }));
  });

  test('Lighthouse and React DevTools stay out', () => {
    for (const prefix of [
      'third_party/lighthouse/',
      'panels/lighthouse/',
      'entrypoints/lighthouse_worker/',
      'third_party/react-devtools/',
      'panels/react_devtools/',
    ])
      assert.ok(UPSTREAM_SOURCE.excludedPrefixes.includes(prefix), prefix);
  });
});
