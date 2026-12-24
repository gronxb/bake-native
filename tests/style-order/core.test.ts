// A `var()` that changes at run time, next to a side of its own, in the real core (bake-core as WebAssembly).
// The renderers and the encoder send the style as on a device, and the core lays the element out again when
// only the variable changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, vi } from 'vitest';
import { encodeExtraInlineCss, encodePropsStyles } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine } from '../../packages/core/src/style.js';
import { octaneStyle } from '../../packages/octane/src/style.js';

vi.hoisted(() => Object.assign(globalThis, { __BAKE_TARGET__: 'ios' }));

// The build in the repository can be older than the core. The docs stage of `pnpm check` names the file it has
// just built (tools/check-web-stages.ts); docs/scripts/build-studio-wasm.ts has the command.
const file = process.env.BAKE_CORE_WASM ?? join(import.meta.dirname, '../../docs/public/studio/bake-core.wasm');
const { instance } = await WebAssembly.instantiate(readFileSync(file), { env: { env_measure_text: () => {} } });
const core = instance.exports as any;

function bytes(text: string): [pointer: number, length: number] {
  const data = new TextEncoder().encode(text);
  const at = core.wasm_alloc(data.length + 1);
  new Uint8Array(core.memory.buffer, at, data.length + 1).set([...data, 0]);
  return [at, data.length];
}
function block(size: number): number {
  const at = core.wasm_alloc(size);
  new Uint8Array(core.memory.buffer, at, size).fill(0);
  return at;
}

/** A parent with `--p`, the element, and a child that fills the element's content box. */
function screen() {
  // A host that draws nothing: every callback is optional.
  const doc = core.bake_doc_new(block(256), 1);
  const [parent, element, child] = [0, 0, 0].map(() => core.bake_node_create(doc, 0));
  core.bake_node_insert(core.bake_doc_root(doc), parent, 0);
  core.bake_node_insert(parent, element, 0);
  core.bake_node_insert(element, child, 0);
  let sent: number[] = [];
  const attr = (node: number, css: string) => core.bake_node_set_attr(node, ...bytes('style'), ...bytes(css));
  attr(child, 'flex:1 1 0px');
  return {
    variable: (value: string) => attr(parent, `--p:${value};width:200px`),
    style(style: any) {
      const entries = [...encodePropsStyles({ style }, { checked: true })] as [
        number,
        { value: number; unit: number },
      ][];
      // The renderer unsets the keys that are gone (unit 3).
      for (const key of sent) if (!entries.some(([one]) => one === key)) core.bake_node_set_style(element, key, 0, 3);
      sent = entries.map(([key]) => key);
      attr(element, encodeExtraInlineCss(style) ?? '');
      for (const [key, { value, unit }] of entries) core.bake_node_set_style(element, key, value, unit);
    },
    /** The four sides of padding, from the frames of the element and its child. */
    padding() {
      core.bake_doc_commit(doc, 400, 400, block(256));
      const rect = (node: number) => {
        const at = block(16);
        core.bake_node_get_rect(node, at);
        return [...new Float32Array(core.memory.buffer, at, 4)];
      };
      const [x, y, w, h] = rect(element);
      const [cx, cy, cw, ch] = rect(child);
      return { top: cy - y, right: x + w - cx - cw, bottom: y + h - cy - ch, left: cx - x };
    },
  };
}

const { hostStyle, styleKind } = createStyleEngine(true);
const RENDERERS: Record<string, (style: any) => any> = {
  React: (style) => hostStyle(styleKind('View', { display: 'flex', flexDirection: 'column' }), style),
  Octane: (style) => ({ display: 'flex', flexDirection: 'column', ...octaneStyle(style) }),
};
const all = (value: number) => ({ top: value, right: value, bottom: value, left: value });

for (const [renderer, apply] of Object.entries(RENDERERS)) {
  describe(renderer, () => {
    const box = { height: 100 };
    test('the longhand after the var() stays when the variable changes', () => {
      const { variable, style, padding } = screen();
      variable('10px');
      style(apply({ ...box, padding: 'var(--p)', paddingTop: 4 }));
      assert.deepEqual(padding(), { ...all(10), top: 4 });
      variable('20px');
      assert.deepEqual(padding(), { ...all(20), top: 4 });
      variable('6px 12px');
      assert.deepEqual(padding(), { top: 4, right: 12, bottom: 6, left: 12 });
      // The longhand goes, and its side reads the variable again.
      style(apply({ ...box, padding: 'var(--p)' }));
      assert.deepEqual(padding(), { top: 6, right: 12, bottom: 6, left: 12 });
    });
    test('the var() after the longhand sets every side when the variable changes', () => {
      const { variable, style, padding } = screen();
      variable('10px');
      style(apply({ ...box, paddingTop: 4, padding: 'var(--p)' }));
      assert.deepEqual(padding(), all(10));
      variable('20px');
      assert.deepEqual(padding(), all(20));
    });
    test('a var() in the longhand', () => {
      const { variable, style, padding } = screen();
      variable('10px');
      style(apply({ ...box, padding: '4px 8px', paddingLeft: 'var(--p)' }));
      assert.deepEqual(padding(), { top: 4, right: 8, bottom: 4, left: 10 });
      variable('20px');
      assert.deepEqual(padding(), { top: 4, right: 8, bottom: 4, left: 20 });
      style(apply({ ...box, paddingLeft: 'var(--p)', padding: '4px 8px' }));
      assert.deepEqual(padding(), { top: 4, right: 8, bottom: 4, left: 8 });
    });
  });
}
