import { describe, expect, it } from 'vitest';
import { bindings } from './android-jni-bindings.ts';
import { callbacks, operations } from './android-jni-spec.ts';

const outputs = bindings();
function file(name: string) {
  return Object.entries(outputs).find(([path]) => path.endsWith('/' + name))![1];
}

describe('Android JNI bindings', () => {
  it('emits deterministic bindings without modifying the input', () => {
    const spec = structuredClone(operations);
    expect(bindings(spec)).toEqual(outputs);
    expect(spec).toEqual(operations);
  });

  it('gates both the cached field and the corresponding lookup', () => {
    const table = file('method_ids.rs');
    const gate = '#[cfg(feature = "hermes")]';
    expect(table.split(gate).length - 1).toBe(2 * callbacks.hermes.length);
    for (const [name, descriptor] of callbacks.hermes) {
      const field = name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
      expect(table).toContain(`${gate}\n    pub(super) ${field}: JMethodID,`);
      expect(table).toContain(`${gate}\n            ${field}: env.get_method_id(cls, "${name}", "${descriptor}")?,`);
    }
    expect(table).toContain('pub(crate) resolve_view: JMethodID,');
    expect(table).toContain('resolve_view: env.get_method_id(cls, "resolveView", "(J)Landroid/view/View;")?');
  });

  it('preserves the decoder opcode order on both sides', () => {
    const names = [
      'CREATE_VIEW',
      'RELEASE_VIEW',
      'INSERT_CHILD',
      'REMOVE_CHILD',
      'SET_FRAME',
      'APPLY_PAINT',
      'SET_TRANSFORM',
      'SET_TEXT',
      'SET_IMAGE',
      'SET_CONTROL',
      'SET_CUSTOM',
      'SET_STICKY',
      'SET_SCROLL_TO',
      'SET_LIST_CONFIG',
      'LIST_SCROLL_TO',
      'SET_HANDLERS',
      'SET_A11Y',
      'SET_FOCUS',
      'SET_TEXT_INSETS',
      'SET_PAGE_HEIGHT',
      'SET_SCROLL_HANDLERS',
    ];
    expect(operations).toHaveLength(names.length);
    names.forEach((name, i) => {
      expect(file('wire_ops.rs')).toContain(`pub const ${name}: u8 = ${i + 1};`);
      expect(file('BakeCommitBatchTags.kt')).toContain(`internal const val OP_${name} = ${i + 1}\n`);
    });
    expect(file('BakeCommitBatchTags.kt')).toContain(`internal const val OP_LAST = ${names.length}\n`);
  });

  it('emits direct typed writes in matrix and origin order', () => {
    const wire = file('wire_ops.rs');
    for (const name of ['set_frame', 'set_transform']) {
      expect(wire).toContain('#[inline(always)]\n    pub(super) fn ' + name + '(');
    }
    expect(wire).toContain('fn set_transform(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32)');
    expect(wire).toContain(
      'self.begin(tag::SET_TRANSFORM, view);\n        self.floats.extend([t.a, t.b, t.c, t.d, t.tx, t.ty, ox, oy]);',
    );
    expect(wire).toContain('unsafe fn set_text(');
    expect(wire).not.toMatch(/\bdyn\b|Box<|JNIEnv/);
  });

  it('rejects duplicate names and gaps in the decoder range', () => {
    const first = operations[0];
    expect(() => bindings([first, { ...first, code: 2 }])).toThrow('Invalid opcode');
    expect(() => bindings([operations[1]])).toThrow('Invalid opcode');
  });
});
