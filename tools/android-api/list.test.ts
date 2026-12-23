import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  compareWithList,
  describeList,
  findGrowth,
  findInLibrary,
  parseLintReport,
  parseList,
  repoPathOf,
  serializeList,
  toList,
  withoutApproved,
} from './list.ts';

const issue = (id: string, message: string, file: string, line: number) => `
    <issue
        id="${id}"
        severity="Error"
        message="${message}"
        explanation="Use &lt;b> or &#xA; a &quot;guard&quot;."
        errorLine1="        view.x()">
        <location
            file="${file}"
            line="${line}"
            column="65"/>
    </issue>
`;
const report = (...issues: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<issues format="6" by="lint 9.4.1">\n${issues.join('')}\n</issues>\n`;
const call = (api: string, level: number) => `Call requires API level ${level} (current min is 28): \`${api}\``;
const same = (file: string) => file;

const twoUses = parseLintReport(
  report(
    issue('NewApi', call('android.view.View#getAnimationMatrix', 29), 'a/Hit.kt', 66),
    issue('NewApi', call('android.view.View#getAnimationMatrix', 29), 'a/Hit.kt', 88),
  ),
  same,
);

test('a Lint report becomes findings with file, API, level and line', () => {
  assert.deepEqual(twoUses[1], { file: 'a/Hit.kt', api: 'android.view.View#getAnimationMatrix', level: 29, line: 88 });
  const [style, attribute, inner] = parseLintReport(
    report(
      issue('NewApi', '`@android:style/Theme.X` requires API level 29 (current min is 28)', 'themes.xml', 4),
      issue(
        'UnusedAttribute',
        'Attribute `enforceX` is only used in API level 29 and higher (current min is 28)',
        'themes.xml',
        7,
      ),
      issue('NewApi', call('a.B#&lt;init&gt;', 30), 'B.kt', 1),
    ),
    same,
  );
  assert.equal(style.api, '@android:style/Theme.X');
  assert.deepEqual([attribute.api, attribute.level], ['enforceX', 29]);
  assert.equal(inner.api, 'a.B#<init>');
});

test('what the reader cannot understand is an error, never a dropped finding', () => {
  assert.throws(() => parseLintReport('', same), /not a complete Lint report/);
  assert.throws(() => parseLintReport(report().replace('</issues>', ''), same), /not a complete Lint report/);
  assert.throws(
    () => parseLintReport(report(issue('LintError', 'Unexpected failure', 'a.kt', 1)), same),
    /could not check/,
  );
  assert.throws(() => parseLintReport(report(issue('NewApi', 'A new wording', 'a.kt', 1)), same), /cannot read/);
});

test('an unlisted call and one more use of a listed API both fail', () => {
  assert.deepEqual(compareWithList(twoUses, {}), [
    'a/Hit.kt:66, 88: android.view.View#getAnimationMatrix needs API 29 (found 2, listed 0)',
  ]);
  assert.equal(compareWithList(twoUses, { 'a/Hit.kt': { 'android.view.View#getAnimationMatrix': 1 } }).length, 1);
  assert.equal(compareWithList(twoUses, { 'a/Other.kt': { 'android.view.View#getAnimationMatrix': 2 } }).length, 2);
});

test('the methods Android 9 has hidden are approved for one file only', () => {
  const approved = { source: '', file: 'a/Calls.kt', methods: { 'V#x': 'why', 'V#y': 'why' } };
  const use = (file: string, api: string) => ({ file, api, level: 29, line: 1 });
  const all = [use('a/Calls.kt', 'V#x'), use('a/Calls.kt', 'V#y')];
  assert.deepEqual(withoutApproved(all, approved), { findings: [], problems: [] });
  assert.deepEqual(withoutApproved([...all, use('a/Other.kt', 'V#x')], approved).findings, [use('a/Other.kt', 'V#x')]);
  assert.deepEqual(withoutApproved([...all, use('a/Calls.kt', 'V#z')], approved).findings, [use('a/Calls.kt', 'V#z')]);
  assert.match(withoutApproved(all.slice(1), approved).problems[0], /V#x is approved but not called/);
});

test('the reviewed set of methods that Android 9 has hidden', () => {
  const { methods } = JSON.parse(readFileSync(new URL('./android-9-hidden.json', import.meta.url), 'utf8'));
  // Each was found in Android 9's own list. Ask for a review before you add one here.
  assert.deepEqual(Object.keys(methods), [
    'android.graphics.Paint#getTextRunAdvances',
    'android.view.View#getTransitionAlpha',
    'android.view.View#setAnimationMatrix',
    'android.view.View#setTransitionAlpha',
  ]);
});

test('moving listed code to other lines passes, a fixed use makes the entry stale', () => {
  const list = toList(twoUses);
  assert.deepEqual(
    compareWithList(
      twoUses.map((f) => ({ ...f, line: f.line + 40 })),
      list,
    ),
    [],
  );
  assert.match(compareWithList(twoUses.slice(1), list)[0], /listed 2, found 1\. Lower or remove/);
  assert.match(compareWithList([], list)[0], /listed 2, found 0/);
});

test('the list may shrink but not grow against the base', () => {
  const base = { 'a.kt': { x: 2, y: 1 } };
  assert.deepEqual(findGrowth(base, { 'a.kt': { x: 1 } }), []);
  assert.deepEqual(findGrowth(base, { 'a.kt': { x: 3 } }), ['x: the list only shrinks (2 uses on the base, now 3)']);
  assert.equal(findGrowth(base, { 'a.kt': { z: 1 } }).length, 1);
});

test('listed code may move between files, but one more use anywhere is growth', () => {
  const base = { 'a.kt': { x: 2, y: 1 } };
  assert.deepEqual(findGrowth(base, { 'b.kt': { x: 2, y: 1 } }), []);
  assert.deepEqual(findGrowth(base, { 'a.kt': { x: 1, y: 1 }, 'b.kt': { x: 1 } }), []);
  assert.equal(findGrowth(base, { 'a.kt': { x: 2, y: 1 }, 'b.kt': { x: 1 } }).length, 1);
});

test('the library may not be listed: its R8 check trusts Lint to have seen a version check', () => {
  const library = 'native/android/bakenative/src/main/kotlin/com/bakenative/A.kt';
  assert.deepEqual(findInLibrary({ 'registry/modules/a/A.kt': { x: 1 } }), []);
  assert.deepEqual(findInLibrary({ [library]: { x: 1, y: 2 } }), [
    `${library}: x is listed. Every app gets this code, so it needs a version check`,
    `${library}: y is listed. Every app gets this code, so it needs a version check`,
  ]);
  assert.deepEqual(findInLibrary(parseList(readFileSync(new URL('./list.json', import.meta.url), 'utf8'))), []);
});

test('a passing check names what is still open', () => {
  assert.deepEqual(describeList({ 'a.kt': { 'p.C#m': 3, 'p.C#n': 1 }, 'b.kt': { 'p.D': 1 } }), [
    '  a.kt: p.C#m (3), p.C#n',
    '  b.kt: p.D',
  ]);
});

test('a hand-edited list must keep the written form', () => {
  assert.deepEqual(parseList(serializeList({ 'a.kt': { x: 1 } })), { 'a.kt': { x: 1 } });
  assert.throws(() => parseList('{\n  "a.kt": {\n    "x": 1,\n    "x": 2\n  }\n}\n'), /sorted and unique/);
  assert.throws(() => parseList(serializeList({ 'b.kt': { x: 1 }, 'a.kt': { x: 1 } })), /sorted and unique/);
  assert.throws(() => parseList(serializeList({ 'a.kt': { x: 0 } })), /1 or more/);
  assert.throws(() => parseList(serializeList({ 'a.kt': {} })), /no API listed/);
  parseList(readFileSync(new URL('./list.json', import.meta.url), 'utf8'));
});

test('staged registry Kotlin maps to its source and generated copies are left out', () => {
  const at = (file: string) => repoPathOf(file, '/repo', '/repo/.bake-check/android-api/registry');
  assert.equal(
    at('/repo/.bake-check/android-api/registry/src/main/kotlin/app/haptics/Haptics.kt'),
    'registry/modules/haptics/Haptics.kt',
  );
  assert.equal(
    at('/repo/.bake-check/android-api/registry/src/main/kotlin/com/bakenative/generated/HapticsSpec.kt'),
    null,
  );
  assert.equal(at('/repo/examples/android-brownfield/app/build/generated/registry-views/x/X.kt'), null);
  assert.equal(at('/repo/examples/android-brownfield/app/../../../packages/a/A.kt'), 'packages/a/A.kt');
  assert.throws(() => at('/elsewhere/A.kt'), /outside the repository/);
  assert.equal(repoPathOf('c:\\Repo\\native\\A.kt', 'C:\\repo', 'C:\\repo\\.bake-check\\r'), 'native/A.kt');
});
