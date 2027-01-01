import { readFileSync } from 'node:fs';
import type { LayoutDiffCase } from './layout.ts';

// Both renderers mark TextInput, while unmarked HTML inputs retain their UA sizing.
// Pin the actual boxes as well as comparing targets so a shared regression fails.
// The line height is set, because the one of the system font differs per computer. Two lines, the padding and the
// border are 50 px, so the composer has its 52 px only from `min-height`.
export function textInputCases(): LayoutDiffCase[] {
  return ['react', 'octane'].map((renderer) => {
    const sheet = new URL(`../../../packages/${renderer}/src/primitives.css`, import.meta.url);
    return {
      id: `text-input/${renderer}`,
      viewport: [400, 300],
      css: `${readFileSync(sheet, 'utf8')}
        .field { flex: none; width: 300px; height: 36px; padding: 0 10px; border: 1px solid }
        .composer { height: auto; min-height: 52px; padding: 8px 10px; line-height: 16px }
        .content { box-sizing: content-box }`,
      tree: {
        tag: 'div',
        children: [
          { tag: 'input', key: 'single', classes: ['bake-textinput', 'field'] },
          { tag: 'textarea', key: 'multiline', classes: ['bake-textinput', 'field', 'composer'] },
          { tag: 'input', key: 'raw', classes: ['field'] },
          { tag: 'input', key: 'override', classes: ['bake-textinput', 'field', 'content'] },
        ],
      },
      expect: {
        single: [0, 0, 300, 36],
        multiline: [0, 36, 300, 52],
        raw: [0, 88, 322, 38],
        override: [0, 126, 322, 38],
      },
    };
  });
}
