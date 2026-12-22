import assert from 'node:assert/strict';
import { test } from 'vitest';
import { cloneElement, createElement as h } from 'react';
import { clone } from '../src/checked-host.js';
import { customProperties } from '../../core/test/custom-properties.ts';

// Register after the caller has selected a development or release renderer.
export function primitiveContract({ nativeRoot, created, TextInput, Pressable, View, checked }) {
  test('native TextInput preserves empty data attributes and an accessible name', () => {
    const { root, batches } = nativeRoot();
    root.render(() => h(TextInput, { 'aria-label': 'name', 'data-invalid': '' }), {});
    const [[, input]] = created(batches[0]);
    assert.equal(input['aria-label'], 'name');
    assert.equal(input['data-invalid'], '');
    root.dispose();
  });

  test('a lowered Pressable can be cloned with its own props or an override', () => {
    const child = h('bake-container', Pressable.$$bakeHost({ style: { width: 100, height: 40 } }));
    assert.deepEqual(child.props, { role: 'button', style: { width: 100, height: 40 } });
    for (const props of [{ ...child.props }, { ...child.props, role: 'link' }]) {
      assert.deepEqual(clone('Again', 'ios', cloneElement, child, props).props, props);
    }
    assert.throws(
      () => clone('Again', 'ios', cloneElement, child, { accessibilityRole: 'button' }),
      /accessibilityRole/,
    );
  });

  test('View applies the custom property contract to primitive styles', () => {
    for (const [value, text, accepted] of customProperties) {
      const render = () => View.$$bakeHost({ style: [{ '--x': 'old', width: 20, '--X': 5 }, { '--x': value }] }).style;
      if (!accepted && checked) assert.throws(render, /--x.*supported subset/);
      else assert.deepEqual(render(), { width: 20, '--X': '5', ...(accepted && text !== null ? { '--x': text } : {}) });
    }
  });
}
