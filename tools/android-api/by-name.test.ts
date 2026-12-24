import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { ACTIVITY, ACTIVITY_MEMBERS, BAR_MEMBERS, missingByName, TOOLBAR_BAR, WINDOW_BAR } from './by-name.ts';
import { parseMapping } from './dex.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PARAMS = 'androidx.appcompat.app.ActionBar$LayoutParams';
const BAR = 'androidx.appcompat.app.ActionBar';

/** One class as `dexdump -d` prints it. */
const dexClass = (name: string, base: string, methods: string[], access = '0x0001 (PUBLIC)') =>
  `Class #0            -
  Class descriptor  : 'L${name.replaceAll('.', '/')};'
  Superclass        : 'L${base.replaceAll('.', '/')};'
  Virtual methods   -
${methods
  .map((method, i) => {
    const at = method.indexOf('(');
    return `    #${i}              : (in L${name};)
      name          : '${method.slice(0, at)}'
      type          : '${method.slice(at)}V'
      access        : ${access}`;
  })
  .join('\n')}`;
const strings = (...values: string[]) =>
  values.map((value) => `0001a0: 1a00 0100      |0000: const-string v0, "${value}" // string@0001`).join('\n');

const host = strings('getSupportActionBar', PARAMS);
const activity = dexClass(ACTIVITY, 'android.app.Activity', ACTIVITY_MEMBERS);
const base = dexClass(BAR, 'java.lang.Object', BAR_MEMBERS);
const bar = dexClass(WINDOW_BAR, BAR, []);
const params = dexClass(PARAMS, 'java.lang.Object', ['<init>(III)']);
const check = (parts: string[], mapping = '') =>
  missingByName(parts.join('\n').split('\n'), parseMapping(mapping.split('\n')));

test('members under their own names are found, also on a parent class', () => {
  assert.deepEqual(check([host, activity, base, bar, params]), []);
});

test('each member that is gone is reported', () => {
  for (const member of BAR_MEMBERS) {
    const without = dexClass(
      BAR,
      'java.lang.Object',
      BAR_MEMBERS.filter((other) => other !== member),
    );
    assert.deepEqual(check([host, activity, without, bar, params]), [`${WINDOW_BAR}.${member}: removed or not public`]);
  }
  assert.deepEqual(check([host, dexClass(ACTIVITY, 'android.app.Activity', []), base, bar, params]), [
    `${ACTIVITY}.getSupportActionBar(): removed or not public`,
  ]);
});

test('a member that is not public is reported', () => {
  const hidden = dexClass(BAR, 'java.lang.Object', BAR_MEMBERS, '0x0004 (PROTECTED)');
  assert.equal(check([host, activity, hidden, bar, params]).length, BAR_MEMBERS.length);
});

test('a renamed member is reported with the method that has its code, also in renamed classes', () => {
  const mapping = `${ACTIVITY} -> a.b:
    1:1:${BAR} getSupportActionBar():10:10 -> q
${BAR} -> a.c:
${WINDOW_BAR} -> a.d:
${PARAMS} -> a.e:`;
  const members = BAR_MEMBERS.map((member) => member.replace(PARAMS.replaceAll('.', '/'), 'a/e'));
  const parts = [
    dexClass('a.b', 'android.app.Activity', ['q()']),
    dexClass('a.c', 'java.lang.Object', members),
    dexClass('a.d', 'a.c', []),
    dexClass('a.e', 'java.lang.Object', ['<init>(III)']),
  ];
  const renamed = `${ACTIVITY}.getSupportActionBar(): not under its name, its code is in q`;
  assert.deepEqual(check([host, ...parts], mapping), [renamed, `${PARAMS}: renamed to a.e`]);
  // R8 wrote the new class name into Class.forName.
  assert.deepEqual(check([strings('getSupportActionBar', 'a.e'), ...parts], mapping), [renamed]);
  // R8 replaced Class.forName with a class literal.
  const literal = '108a66: 1c05 1902      |0036: const-class v5, La/e; // type@0219';
  assert.deepEqual(check([strings('getSupportActionBar'), literal, ...parts], mapping), [renamed]);
});

test('the class for the button row needs its name and its constructor', () => {
  assert.deepEqual(check([host, activity, base, bar]), [`${PARAMS}: removed`]);
  assert.deepEqual(check([host, activity, base, bar, dexClass(PARAMS, 'java.lang.Object', ['<init>(II)'])]), [
    `${PARAMS}.<init>(III): removed or not public`,
  ]);
});

test('the bar of a Toolbar is checked when the app has it', () => {
  const toolbar = dexClass(TOOLBAR_BAR, 'java.lang.Object', BAR_MEMBERS.slice(1));
  assert.deepEqual(check([host, activity, base, bar, toolbar, params]), [
    `${TOOLBAR_BAR}.isShowing(): removed or not public`,
  ]);
});

test('an app without AppCompat or without the host code proves nothing', () => {
  assert.equal(check([host, base, params]).length, 2);
  assert.equal(check([activity, base, bar, params]).length, 1);
});

test('the list is what the host looks up', () => {
  const folder = join(root, 'native/android/bakenative/src/main');
  const sources = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(kt|java)$/.test(file))
    .map((file) => readFileSync(join(folder, file), 'utf8'));
  const all = sources.join('\n');
  const listed = new Set([...ACTIVITY_MEMBERS, ...BAR_MEMBERS].map((member) => member.slice(0, member.indexOf('('))));
  for (const name of listed)
    assert.ok(all.includes(`"${name}"`), `${name} is listed, but the host does not look it up`);
  const adapter = sources.find((source) => source.includes('class AppCompatBar('));
  assert.ok(adapter, 'class AppCompatBar moved: update this test');
  const used = adapter.slice(adapter.indexOf('class AppCompatBar(')).matchAll(/"([a-z]\w+)"/g);
  for (const [, name] of used) assert.ok(listed.has(name), `the host looks up ${name}, which is not listed`);
});

test('only the second consumer app has AppCompat, and it calls none of these members', () => {
  const folder = join(root, 'tools/android-api/consumer');
  const gradle = readFileSync(join(folder, 'build.gradle.kts'), 'utf8');
  assert.deepEqual(
    gradle
      .split('\n')
      .filter((line) => line.includes('androidx.appcompat:'))
      .map((line) => line.trim().split('(')[0]),
    ['"appcompatImplementation"'],
  );
  const java = (flavor: string, name: string) =>
    readFileSync(join(folder, `src/${flavor}/java/com/bakenative/consumer/${name}.java`), 'utf8');
  const bar = java('appcompat', 'BarActivity');
  assert.match(bar, /extends AppCompatActivity/);
  for (const source of [bar, java('main', 'MainActivity')])
    for (const member of [...ACTIVITY_MEMBERS, ...BAR_MEMBERS])
      assert.ok(!source.includes(member.slice(0, member.indexOf('(') + 1)), `${member} would keep its own name`);
});
