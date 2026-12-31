import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  allowedBecause,
  hasKeepRule,
  isJudged,
  KEEP_RULE,
  newerApis,
  OTHER_LIBRARY,
  parseApiLevels,
  parseMapping,
} from './dex.ts';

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
    report.found.map((u) => [u.owner, u.method, isJudged(u)]),
    [
      ['com.google.Other', 'com.bakenative.BakeRoot.show', true],
      ['androidx.Plain', 'run', false],
    ],
  );
});

test('a method or field belongs to the class it comes from', () => {
  const code = [`check-cast v0, ${MEASURED}`];
  const judged = (mapping: string, parts: Parameters<typeof dexClass>[1]) =>
    scan(dexClass('androidx/activity/b', parts), mapping).found.map((u) => [u.use, u.method, isJudged(u)]);

  // From R8 9.4.24: our Back callbacks are inlined into one method of androidx's dispatcher. The class
  // checks the version around its own fields and calls.
  const dispatcher = `androidx.activity.OnBackPressedDispatcher -> androidx.activity.b:
    android.window.OnBackInvokedCallback onBackInvokedCallback -> f0
    1:5:void onBackPressed():271:271 -> c
    389:392:void com.bakenative.BakeBackDispatcher$reconcile$callback$2.handleOnBackPressed():103:103 -> c
    393:396:void com.bakenative.BakeBackDispatcher.access$dispatch(com.bakenative.BakeBackDispatcher,boolean):20:20 -> c
    27:30:void updateBackInvokedCallbackState(boolean):102:102 -> d`;
  const methods = ['c', 'd'].map((name) => ({ name, code }));
  const [field, both, theirs] = judged(dispatcher, { fields: ['Landroid/window/BackEvent;'], methods });
  assert.deepEqual(field, ['field', '', false]);
  assert.deepEqual([both[0], both[2]], ['cast', true]);
  assert.deepEqual(theirs, ['cast', 'updateBackInvokedCallbackState', false]);
  assert.deepEqual(
    judged(dispatcher, { base: 'android/window/BackEvent', methods: [{ name: 'c', code: ['return-void'] }] }),
    [['supertype', '', false]],
  );

  // The same the other way round: R8 moved members of androidx into a class of ours.
  const moved = `com.bakenative.BakeRoot -> androidx.activity.b:
    android.window.BackEvent androidx.activity.Other.event -> f0
    1:1:void androidx.activity.Other.run():3:3 -> c
    1:1:void BakeRoot$$ExternalSyntheticLambda0.run():0:0 -> d`;
  assert.deepEqual(judged(moved, { fields: ['Landroid/window/BackEvent;'], methods }), [
    ['field', '', false],
    ['cast', 'androidx.activity.Other.run', false],
    ['cast', 'BakeRoot$$ExternalSyntheticLambda0.run', true],
  ]);
});

const cast: Method = { name: 'm', code: [`check-cast v0, ${MEASURED}`] };
/** Whether everything of the class `a`, once named `original`, may be there. `more` are further classes. */
function mayStay(
  original: string,
  parts: Parameters<typeof dexClass>[1],
  more: Record<string, Method> = {},
  hidden = none,
) {
  const classes = Object.entries(more);
  const report = scan(
    dexClass('a', parts) + classes.map(([, method], i) => dexClass(`c${i}`, { methods: [method] })).join(''),
    [`${original} -> a:`, ...classes.map(([name], i) => `${name} -> c${i}:`)].join('\n'),
  );
  const own = report.found.filter((u) => u.owner === original);
  assert.ok(own.length > 0);
  return own.every((u) => !isJudged(u) || allowedBecause(u, report, hidden) !== null);
}

test('a merged class has a constructor from each class, and each belongs to where it comes from', () => {
  const mapping = `com.library.Reader -> q:
    1:2:void com.bakenative.Request.<init>(byte[]):34:35 -> <init>
    3:3:void com.library.Checks.notNull(java.lang.Object):9:9 -> <init>
    3:3:void com.library.Compat.<init>(android.graphics.text.MeasuredText):41 -> <init>
    4:4:void com.bakenative.Page.start():7:7 -> <init>
    4:4:void com.library.Helper.<init>(com.library.Options,int):12 -> <init>
      # {"id":"com.android.tools.r8.residualsignature","signature":"(Lo;)V"}
    5:5:void com.library.Other.<init>(com.library.Options):13:13 -> <init>
com.library.Options -> z:`;
  const names = parseMapping(mapping.split('\n'));
  assert.equal(names.isOurs('q', '<init>([B)'), true);
  assert.equal(names.isOurs('q', `<init>(${MEASURED})`), false);
  // Our code inside another library's constructor is ours, also when R8 changed its parameters.
  assert.equal(names.isOurs('q', '<init>(Lo;)'), true);
  assert.equal(names.isOurs('q', '<init>(Lz;)'), false);
  // A constructor the mapping does not explain counts as ours, because one of that name is.
  assert.equal(names.isOurs('q', '<init>(J)'), true);
  const found = scan(
    dexClass('q', {
      methods: [
        { name: '<init>', type: '([B)V', code: [`check-cast v0, ${MEASURED}`] },
        { name: '<init>', type: `(${MEASURED})V`, code: [`invoke-virtual {v0}, ${MEASURED}.getWidth:(II)F`] },
      ],
    }),
    mapping,
  ).found;
  assert.deepEqual(
    found.map((use) => [use.use, use.ours]),
    [
      ['cast', true],
      ['signature', false],
      ['member', false],
      ['member', false],
    ],
  );
});

test('only the guarded package, up to its level, may name newer APIs', () => {
  const back = { methods: [{ name: 'm', type: '(Landroid/window/BackEvent;)V' }] };
  assert.equal(mayStay('com.bakenative.newer.Text29', { methods: [cast] }), true);
  assert.equal(mayStay('com.bakenative.newer.Text29$Line', { methods: [cast] }), true);
  assert.equal(mayStay('com.bakenative.newer.Text29', back), false);
  assert.equal(mayStay('com.bakenative.newer.Back34', back), true);
  assert.equal(mayStay('com.bakenative.BakeText', { methods: [cast] }), false);
  // The crash: R8 merged the draw lambda and cast the captured line before the version check.
  assert.equal(mayStay('com.bakenative.BakeTextDrawingKt$$ExternalSyntheticLambda6', { methods: [cast] }), false);
  assert.equal(mayStay('com.bakenative.newer.Text29$$ExternalSyntheticLambda0', { methods: [cast] }), false);
  const hidden = { methods: [{ name: 'm', code: ['invoke-super {v0}, Landroid/view/View;.setTransitionAlpha:(F)V'] }] };
  assert.equal(mayStay('com.bakenative.BakeView', hidden), false);
  assert.equal(mayStay('com.bakenative.BakeView', hidden, {}, new Set(['android.view.View#setTransitionAlpha'])), true);
});

const OUTLINE = 'com.bakenative.BakeText$$ExternalSyntheticApiModelOutline0';

test('an outline of R8 may call a newer method and read a newer field', () => {
  const call: Method = { name: 'm', type: `(${MEASURED})F`, code: [`invoke-virtual {v0}, ${MEASURED}.getWidth:(II)F`] };
  const read: Method = { name: 'm', code: ['sget v0, Landroid/window/BackEvent;.EDGE_LEFT:I'] };
  assert.equal(mayStay(OUTLINE, { methods: [call] }), true);
  assert.equal(mayStay(OUTLINE, { methods: [read] }), true);
  // Only such a class: static methods, no fields.
  assert.equal(mayStay(OUTLINE, { methods: [call], fields: ['I'] }), false);
  assert.equal(mayStay(OUTLINE, { methods: [{ ...call, access: '0x0001 (PUBLIC)' }] }), false);
});

test('the callers of an outline decide whose it is, not its name', () => {
  // R8 names an outline class after one of its users, so a cast of ours can be in one of androidx.
  const foreign = 'androidx.core.view.ViewCompat$$ExternalSyntheticApiModelOutline0';
  const caller: Method = { name: 'n', code: ['invoke-static {v0}, La;.m:()V'] };
  const mayCast = (...from: string[]) =>
    mayStay(foreign, { methods: [cast] }, Object.fromEntries(from.map((name) => [name, caller])));
  assert.equal(mayCast('androidx.core.view.ViewCompat'), true);
  assert.equal(mayCast('com.bakenative.newer.Text29'), true);
  assert.equal(mayCast('com.bakenative.BakeTextDrawingKt'), false);
  assert.equal(mayCast('androidx.core.view.ViewCompat', 'com.bakenative.BakeTextDrawingKt'), false);
  assert.equal(mayCast(), false, 'no caller found');
  // One named after our class that only androidx calls is a use of androidx.
  const report = scan(
    dexClass('a', { methods: [cast] }) + dexClass('b', { methods: [caller] }),
    `${OUTLINE} -> a:\nandroidx.core.view.ViewCompat -> b:`,
  );
  assert.deepEqual(new Set(report.found.map((u) => allowedBecause(u, report, none))), new Set([OTHER_LIBRARY]));
  assert.deepEqual([...report.callers.get(report.found[0].at)!.keys()], ['androidx.core.view.ViewCompat']);
});

for (const [what, code] of [
  ['a cast', `check-cast v0, ${MEASURED}`],
  ['instance-of', `instance-of v0, v1, ${MEASURED}`],
  ['const-class', `const-class v0, ${MEASURED}`],
  ['a new instance', `new-instance v0, ${MEASURED}`],
]) {
  test(`${what} in an outline is allowed only when all our callers are in the guarded package`, () => {
    const outline = { methods: [{ name: 'm', code: [code] }] };
    const caller: Method = { name: 'n', code: ['invoke-static {v0}, La;.m:()V'] };
    const other: Method = { name: 'n', code: ['invoke-static {v0}, La;.other:()V'] };
    assert.equal(mayStay(OUTLINE, outline), false, 'no caller found');
    assert.equal(mayStay(OUTLINE, outline, { 'com.bakenative.newer.Text29': caller }), true);
    assert.equal(mayStay(OUTLINE, outline, { 'com.bakenative.BakeText': caller }), false);
    assert.equal(
      mayStay(OUTLINE, outline, { 'com.bakenative.newer.Text29': caller, 'com.bakenative.BakeText': caller }),
      false,
    );
    assert.equal(mayStay(OUTLINE, outline, { 'com.bakenative.newer.Text29$$ExternalSyntheticLambda0': caller }), false);
    // Another method of the same outline class says nothing about this one.
    assert.equal(
      mayStay(OUTLINE, outline, { 'com.bakenative.newer.Text29': caller, 'com.bakenative.BakeText': other }),
      true,
    );
    // R8 names the class after one user and shares it with other libraries.
    assert.equal(mayStay(OUTLINE, outline, { 'androidx.core.view.ViewCompat': caller }), true);
  });
}

test('the AAR ships the keep rule', () => {
  const rules = readFileSync(new URL('../../native/android/bakenative/consumer-rules.pro', import.meta.url), 'utf8');
  assert.equal(hasKeepRule(rules), true);
  assert.equal(hasKeepRule(rules.replace(KEEP_RULE, `# ${KEEP_RULE}`)), false);
});

test('text that is no dexdump, or no api-versions.xml, is an error', () => {
  assert.throws(() => scan('dexdump: cannot open'), /no instructions/);
  assert.throws(() => parseApiLevels('<api/>'), /no classes/);
});
