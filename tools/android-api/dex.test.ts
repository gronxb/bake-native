import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { allowedBecause, hasKeepRule, KEEP_RULE, newerApis, parseApiLevels, parseMapping } from './dex.ts';

const levels = parseApiLevels(`<?xml version="1.0" encoding="utf-8"?>
<api version="4">
	<class name="android/view/View" since="1">
		<extends name="java/lang/Object"/>
		<method name="invalidate()V"/>
		<method name="setTransitionAlpha(F)V" since="29"/>
	</class>
	<class name="android/graphics/text/MeasuredText" since="29">
		<method name="getWidth(II)F"/>
	</class>
	<class name="android/window/BackEvent" since="34">
		<method name="getTouchX()F"/>
	</class>
	<class name="java/util/SequencedCollection" since="35">
		<method name="removeFirst()Ljava/lang/Object;"/>
	</class>
	<class name="java/util/List" since="1">
		<implements name="java/util/SequencedCollection" since="35"/>
	</class>
	<class name="java/util/Deque" since="9">
		<implements name="java/util/SequencedCollection" since="35"/>
		<method name="removeFirst()Ljava/lang/Object;"/>
	</class>
</api>`);

type Method = { name: string; type?: string; access?: string; code?: string[]; catches?: string };
/** One class as `dexdump -d` prints it. */
function dexClass(
  name: string,
  { base = 'java/lang/Object', fields = [], methods = [] }: { base?: string; fields?: string[]; methods?: Method[] },
): string {
  return `Class #0            -
  Class descriptor  : 'L${name};'
  Access flags      : 0x0011 (PUBLIC FINAL)
  Superclass        : 'L${base};'
  Interfaces        -
  Static fields     -
  Instance fields   -
${fields.map((type, i) => `    #${i}              : (in L${name};)\n      name          : 'f${i}'\n      type          : '${type}'\n      access        : 0x0001 (PUBLIC)`).join('\n')}
  Direct methods    -
${methods
  .map(
    (m, i) => `    #${i}              : (in L${name};)
      name          : '${m.name}'
      type          : '${m.type ?? '()V'}'
      access        : ${m.access ?? '0x0009 (PUBLIC STATIC)'}
      code          -
13a9d8:                                        |[13a9d8] ${name}.${m.name}:()V
${(m.code ?? ['return-void']).map((c, at) => `13a9e8: 5400 0000                              |000${at}: ${c} // x@0`).join('\n')}
      catches       : ${m.catches ? `1\n        0x0000 - 0x0001\n          L${m.catches}; -> 0x0002` : '(none)'}`,
  )
  .join('\n')}
  Virtual methods   -
  source_file_idx   : 1 (x)
`;
}
const none = new Set<string>();
const scan = (dex: string, mapping = '') => newerApis(dex.split('\n'), levels, parseMapping(mapping.split('\n')), 28);
const uses = (dex: string, mapping?: string) =>
  scan(dex, mapping).found.map((u) => `${u.owner} ${u.method}: ${u.use} ${u.api}`);
const MEASURED = 'Landroid/graphics/text/MeasuredText;';

test('every way to name a newer class is found', () => {
  const dex = dexClass('a', {
    base: 'android/graphics/text/MeasuredText',
    fields: [MEASURED],
    methods: [
      { name: 'cast', code: [`check-cast v0, ${MEASURED}`] },
      { name: 'load', code: [`const-class v0, ${MEASURED}`] },
      { name: 'pass', type: `(${MEASURED})V` },
      { name: 'call', code: [`invoke-static {v0}, La;.x:(${MEASURED})V`] },
      { name: 'read', code: [`iget-object v0, v0, La;.f:${MEASURED}`] },
      { name: 'guard', catches: 'android/graphics/text/MeasuredText' },
      { name: 'text', code: [`const-string v0, "${MEASURED}"`] },
    ],
  });
  const api = 'android.graphics.text.MeasuredText';
  assert.deepEqual(uses(dex), [
    `a : supertype ${api}`,
    `a : field ${api}`,
    `a cast: cast ${api}`,
    `a load: type ${api}`,
    `a pass: signature ${api}`,
    `a call: member ${api}`,
    `a read: member ${api}`,
    `a guard: catch ${api}`,
  ]);
});

test('a newer method is found on the class that has it, also through a subclass in the app', () => {
  const call = (target: string) => ({ methods: [{ name: 'm', code: [`invoke-virtual {v0, v1}, ${target}`] }] });
  assert.deepEqual(uses(dexClass('b', call('Landroid/view/View;.setTransitionAlpha:(F)V'))), [
    'b m: member android.view.View#setTransitionAlpha(F)',
  ]);
  const view = dexClass('v', { base: 'android/view/View' });
  assert.deepEqual(uses(view + dexClass('b', call('Lv;.setTransitionAlpha:(F)V'))), [
    'b m: member android.view.View#setTransitionAlpha(F)',
  ]);
  assert.deepEqual(uses(view + dexClass('b', call('Lv;.invalidate:()V'))), []);
  // Java 21 put removeFirst above List; Deque had its own before.
  assert.deepEqual(uses(dexClass('b', call('Ljava/util/Deque;.removeFirst:()Ljava/lang/Object;'))), []);
  assert.deepEqual(uses(dexClass('b', call('Ljava/util/List;.removeFirst:()Ljava/lang/Object;'))), [
    'b m: member java.util.SequencedCollection#removeFirst()',
  ]);
  // Its own implementation runs on every version.
  const own = dexClass('q', {
    base: 'java/util/List',
    methods: [{ name: 'removeFirst', type: '()Ljava/lang/Object;' }],
  });
  assert.deepEqual(uses(own + dexClass('b', call('Lq;.removeFirst:()Ljava/lang/Object;'))), []);
});

test('names come from the mapping, and code merged into a class of a library is still ours', () => {
  const mapping = [
    '# compiler: R8',
    'com.google.Other -> a:',
    '    1:1:void com.bakenative.BakeRoot.show():7:7 -> cast',
    'androidx.Plain -> b:',
    '    1:1:void run():3:3 -> cast',
  ].join('\n');
  const cast: Method = { name: 'cast', code: [`check-cast v0, ${MEASURED}`] };
  const report = scan(dexClass('a', { methods: [cast] }) + dexClass('b', { methods: [cast] }), mapping);
  assert.deepEqual(
    report.found.map((u) => [u.owner, u.method, report.isOurs(u.owner)]),
    [
      ['com.google.Other', 'com.bakenative.BakeRoot.show', true],
      ['androidx.Plain', 'run', false],
    ],
  );
});

test('only the guarded package, up to its level, and static outlines of R8 may name newer APIs', () => {
  const judge = (residual: string, original: string, parts: Parameters<typeof dexClass>[1], hidden = none) => {
    const report = scan(dexClass(residual, parts), `${original} -> ${residual}:`);
    assert.ok(report.found.length > 0);
    return report.found.every((u) => allowedBecause(u, report.shapes.get(u.owner), hidden) !== null);
  };
  const cast = { methods: [{ name: 'm', code: [`check-cast v0, ${MEASURED}`] }] };
  const back = { methods: [{ name: 'm', type: '(Landroid/window/BackEvent;)V' }] };
  assert.equal(judge('a', 'com.bakenative.newer.Text29', cast), true);
  assert.equal(judge('a', 'com.bakenative.newer.Text29$Line', cast), true);
  assert.equal(judge('a', 'com.bakenative.newer.Text29', back), false);
  assert.equal(judge('a', 'com.bakenative.newer.Back34', back), true);
  assert.equal(judge('a', 'com.bakenative.BakeText', cast), false);
  // The crash: R8 merged the draw lambda and cast the captured line before the version check.
  assert.equal(judge('a', 'com.bakenative.BakeTextDrawingKt$$ExternalSyntheticLambda6', cast), false);
  assert.equal(judge('a', 'com.bakenative.newer.Text29$$ExternalSyntheticLambda0', cast), false);
  const outline = 'com.bakenative.BakeText$$ExternalSyntheticApiModelOutline0';
  assert.equal(judge('a', outline, cast), true);
  assert.equal(judge('a', outline, { ...cast, fields: ['I'] }), false);
  assert.equal(judge('a', outline, { methods: [{ ...cast.methods[0], access: '0x0001 (PUBLIC)' }] }), false);
  const hidden = { methods: [{ name: 'm', code: ['invoke-super {v0}, Landroid/view/View;.setTransitionAlpha:(F)V'] }] };
  assert.equal(judge('a', 'com.bakenative.BakeView', hidden), false);
  assert.equal(judge('a', 'com.bakenative.BakeView', hidden, new Set(['android.view.View#setTransitionAlpha'])), true);
});

test('the AAR ships the keep rule', () => {
  const rules = readFileSync(new URL('../../native/android/bakenative/consumer-rules.pro', import.meta.url), 'utf8');
  assert.equal(hasKeepRule(rules), true);
  assert.equal(hasKeepRule(rules.replace(KEEP_RULE, `# ${KEEP_RULE}`)), false);
});

test('text that is no dexdump, or no api-versions.xml, is an error', () => {
  assert.throws(() => scan('dexdump: cannot open'), /no instructions/);
  assert.throws(() => parseApiLevels('<api/>'), /no classes/);
});
