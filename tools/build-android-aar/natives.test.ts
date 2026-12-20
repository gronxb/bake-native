import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { bindings } from '../codegen/android-jni-bindings.ts';
import { OUT, decodeJniName, descriptor, emit, generate, moduleCfgs, parseKotlin, table } from './natives.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('JNI short names decode to class and method', () => {
  assert.deepEqual(decodeJniName('Java_com_bakenative_paint_BakePaint_textFree'), {
    cls: 'com/bakenative/paint/BakePaint',
    method: 'textFree',
  });
  assert.deepEqual(decodeJniName('Java_a_b_Outer_00024Inner_do_1it'), { cls: 'a/b/Outer$Inner', method: 'do_it' });
  assert.throws(() => decodeJniName('Java_a_B_m__I'), /overloaded/);
});

test('Kotlin types map to JNI descriptors', () => {
  const r = (n) => ({ Canvas: 'android/graphics/Canvas', BakeBuf: 'com/bakenative/abi/BakeBuf' })[n] ?? null;
  assert.equal(descriptor('Long', r), 'J');
  assert.equal(descriptor('ByteArray?', r), '[B');
  assert.equal(descriptor('Array<String>', r), '[Ljava/lang/String;');
  assert.equal(descriptor('Array<Any?>', r), '[Ljava/lang/Object;');
  assert.equal(descriptor('Array<Int>', r), '[Ljava/lang/Integer;');
  assert.equal(descriptor('Canvas', r), 'Landroid/graphics/Canvas;');
  assert.equal(descriptor('Any?', r), 'Ljava/lang/Object;');
  assert.throws(() => descriptor('(Int) -> Unit', r), /fun interface/);
  assert.throws(() => descriptor('Mystery', r), /cannot resolve/);
});

test('Kotlin natives: owner class, companion natives on the outer class, nested types', () => {
  const k = parseKotlin(`package p.q
import android.graphics.Canvas
/** external fun inComment(x: Int) { */
class Header(val x: Int) : Base()
object Paint {
    interface Bytes { fun on(b: ByteArray) }
    @JvmStatic external fun draw(handle: Long, canvas: Canvas, cb: Bytes,
        w: Float): FloatArray?
    fun helper() { if (true) { } }
}
class Promise(p: Long) {
    private companion object {
        @JvmStatic external fun resolve(pointer: Long, value: String)
    }
}
`);
  assert.equal(k.pkg, 'p/q');
  assert.deepEqual(
    k.natives.map((n) => [n.cls, n.method, n.params, n.ret]),
    [
      ['p/q/Paint', 'draw', ['Long', 'Canvas', 'Bytes', 'Float'], 'FloatArray?'],
      ['p/q/Promise', 'resolve', ['Long', 'String'], 'Unit'],
    ],
  );
  assert.equal(k.declared.get('Bytes'), 'p/q/Paint$Bytes');
});

test('table pairs Rust symbols with Kotlin declarations and fails closed', () => {
  const kotlin = [
    {
      path: 'K.kt',
      text: 'package p\nobject J {\n  @JvmStatic external fun a(x: Int): Long\n  @JvmStatic external fun b(cb: Cb)\n}\nfun interface Cb { fun f() }\n',
    },
  ];
  const rust = (names) => [
    { path: 'lib.rs', text: names.map((n) => `#[unsafe(no_mangle)]\npub extern "system" fn ${n}<'l>() {}`).join('\n') },
  ];
  const t = table({ rust: rust(['Java_p_J_a', 'Java_p_J_b']), kotlin });
  assert.deepEqual(
    t.map((c) => [c.cls, c.methods.map((m) => [m.method, m.sig])]),
    [
      [
        'p/J',
        [
          ['a', '(I)J'],
          ['b', '(Lp/Cb;)V'],
        ],
      ],
    ],
  );
  // A Rust export without its Kotlin declaration.
  assert.throws(
    () => table({ rust: rust(['Java_p_J_a', 'Java_p_J_b', 'Java_p_J_unused']), kotlin }),
    /Java_p_J_unused has no Kotlin/,
  );
  // A Kotlin native the core does not define.
  assert.throws(() => table({ rust: rust(['Java_p_J_a']), kotlin }), /without a Java_\* function/);
  const text = emit(t);
  assert.match(text, /\(c"a", c"\(I\)J", Java_p_J_a\)/);
});

test('a cfg-gated module gates its entries', () => {
  const cfgs = moduleCfgs('c/src/lib.rs', 'pub mod a;\n/// doc\n#[cfg(bake_perf)]\npub mod perf;\n');
  assert.deepEqual([...cfgs], [['c/src/perf.rs', 'bake_perf']]);
  const kotlin = [{ path: 'K.kt', text: 'package p\nobject J {\n  @JvmStatic external fun a()\n}\n' }];
  const t = table({
    rust: [{ path: 'c/src/perf.rs', text: 'pub extern "system" fn Java_p_J_a() {}' }],
    kotlin,
    cfgs: (p) => cfgs.get(p),
  });
  const text = emit(t);
  assert.match(text, /#\[cfg\(bake_perf\)\]\n    fn Java_p_J_a\(\);/);
  assert.match(text, /#\[cfg\(bake_perf\)\]\n    Class \{/);
});

test(`${OUT} is current`, () => {
  assert.equal(readFileSync(join(root, OUT), 'utf8'), generate(), 'run node tools/build-android-aar/natives.ts');
});

test('Android callback IDs and commit wire bindings are current', () => {
  for (const [path, source] of Object.entries(bindings())) {
    assert.equal(
      readFileSync(join(root, path), 'utf8'),
      source,
      path + ' is stale. Run node tools/codegen/android-jni-bindings.ts',
    );
  }
});
