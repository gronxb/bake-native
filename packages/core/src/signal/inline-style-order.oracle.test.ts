/*
This oracle owns inline style declaration-order preservation across shorthand and longhand CSS
families when encoding inline styles for native Signal hosts (`encodePropsStyles` +
`encodeExtraInlineCss`). It owns `packages/core/src/signal/style-families.js` and the family
delegation boundary across `packages/core/src/signal/style-keys.js` and
`packages/core/src/signal/extra-css.js`.

```ts
merge({ padding: 16, paddingTop: 'env(safe-area-inset-top)' })
// → padding-top: env(safe-area-inset-top), padding-right/bottom/left: 16px
merge({ borderTopWidth: 2, borderWidth: 3 })
// → border-*-width: 3px: the later declaration wins, also when both are numbers
merge({ borderWidth: 3, border: '1px solid red' })
// → border-*-width: 1px, border-*-style: solid, border-*-color: red
merge({ rowGap: 4, gap: '8px 16px' })
// → row-gap: 8px, column-gap: 16px
merge({ borderRadius: 8, borderTopLeftRadius: '10vmin' })
// → border-top-left-radius: 10vmin, other corners: 8px
merge({ backgroundColor: 'red', background: 'linear-gradient(to right, red, blue)' })
// → background-color: transparent, background-image: linear-gradient(to right, red, blue)
```

Why does `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` break when split? In
`bake-core::css_bridge::merge_css_and_inline`, numeric `STYLE_KEY` entries always overlay on top
of parsed inline CSS text (`bn.attr(h, 'style', extraCss)`). If an earlier numeric declaration
writes `STYLE_KEY.paddingTop = 16` while the later `paddingTop: 'env(safe-area-inset-top)'` goes
to `extraCss`, `merge.rs` overwrites the later CSS-text value with the earlier numeric `16px`.

And why is `{ borderTopWidth: 2, borderWidth: 3 }` hard when both are numbers? The core keeps one slot for
each name and reads a longhand before its shorthand (`unwrap_or(base_bw)` in style.rs), so it cannot know
which was declared last. A style with both must reach it as longhands only.

Two parts govern the contract: the family-conflict bitmask and the CSS text serializer. Whenever
any declaration in a shorthand/longhand family routes to the CSS text path (`extraCss`), every
other declaration in that same family must also serialize to `extraCss` in exact author order and
must be omitted from `STYLE_KEY`, while declarations in unrelated families and non-conflicting
independent longhands (`backgroundImage`, `fontFamily`, `outlineStyle`) remain on the numeric
`STYLE_KEY` fast path.

For every style, a later declaration wins over an earlier one that sets the same side, whether either
is a shorthand or a longhand; an array counts as its entries one after another (CSS Cascade 5, order of
appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23). Non-conflicting independent longhands
preserve sibling numeric fast-path entries (Decision by Audit on Issue #408 PR #432, 2026-12-22).

The independent model walks the input declaration list in author order and expands each CSS
shorthand or RN alias directly into canonical CSS longhand slots (`padding-top`, `row-gap`,
`border-top-width`, `background-color`, etc.), with later declarations overwriting earlier slots.
The driver runs production `encodePropsStyles` and `encodeExtraInlineCss` across plain objects,
RN style arrays, and frozen `setStyleOverlay` styles, then layers `STYLE_KEY` entries over parsed
`extraCss` exactly as `bake-core/src/css_bridge/merge.rs::apply_inline_overrides` does, with every stored
longhand over its stored shorthand, as style.rs resolves them.

Limits: compares resolved CSS longhand token values before layout/viewport resolution (e.g.
`env(safe-area-inset-top)`, `10vmin`, `calc(10px + 5px)` are compared as normalized CSS tokens);
CSS logical properties are covered separately alongside physical siblings via `logical-props.js`.
*/

import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { setStyleOverlay } from '../direct-style.js';
import {
  STYLE_KEY_NAMES,
  UNIT_AUTO,
  UNIT_EM,
  UNIT_FR,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_REM,
  UNIT_VH,
  UNIT_VW,
} from './schema.js';
import { tryParseColor } from './style-color.js';

// Loading is part of using the API, also where no build target is set: a module that cannot load fails a
// law, not the test file.
const loaded = (await import('./style-keys.js').catch((error: unknown) => ({
  error,
}))) as typeof import('./style-keys.js') & {
  error?: unknown;
};
const { STYLE_KEY, encodeExtraInlineCss, encodePropsStyles } = loaded;

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

type Decl = { key: string; val: any };
type Form = 'object' | 'array' | 'overlay';
type InlineOrderHistory = { form: Form; declIds: number[] };

const DECL_POOL: Decl[] = [
  // Padding family
  { key: 'padding', val: 16 },
  { key: 'padding', val: 0 },
  { key: 'paddingHorizontal', val: 12 },
  { key: 'paddingVertical', val: 8 },
  { key: 'paddingTop', val: 4 },
  { key: 'paddingTop', val: '16' },
  { key: 'paddingTop', val: '0' },
  { key: 'paddingTop', val: 'env(safe-area-inset-top)' },
  { key: 'paddingTop', val: '10vmin' },
  { key: 'paddingTop', val: 'calc(10px + 5px)' },
  { key: 'paddingBottom', val: 'var(--pad-b)' },
  { key: 'paddingLeft', val: 6 },
  { key: 'paddingLeft', val: 'env(safe-area-inset-left)' },
  { key: 'paddingRight', val: '   ' },
  { key: 'paddingLeft', val: Number.NaN },
  { key: 'paddingBottom', val: {} },
  // Margin family
  { key: 'margin', val: 10 },
  { key: 'marginHorizontal', val: 14 },
  { key: 'marginVertical', val: 6 },
  { key: 'marginTop', val: '2vmin' },
  { key: 'marginLeft', val: '2vmin' },
  { key: 'marginBottom', val: 8 },
  // Inset family
  { key: 'inset', val: 0 },
  { key: 'top', val: 'env(safe-area-inset-top)' },
  { key: 'left', val: 12 },
  // Border family
  { key: 'borderWidth', val: 3 },
  { key: 'borderTopWidth', val: 2 },
  { key: 'borderColor', val: 'blue' },
  { key: 'borderStyle', val: 'solid' },
  { key: 'border', val: '1px solid red' },
  { key: 'borderTop', val: '4px solid green' },
  { key: 'borderBottomStyle', val: 'solid' },
  // Border-radius family
  { key: 'borderRadius', val: 8 },
  { key: 'borderRadius', val: '4px 12px' },
  { key: 'borderTopLeftRadius', val: '10vmin' },
  { key: 'borderBottomRightRadius', val: 6 },
  // Gap family
  { key: 'gap', val: 12 },
  { key: 'gap', val: '8px 16px' },
  { key: 'rowGap', val: 4 },
  { key: 'columnGap', val: 6 },
  { key: 'gridGap', val: '10px 20px' },
  // Background family
  { key: 'backgroundColor', val: 'red' },
  { key: 'backgroundColor', val: 0xffff0000 },
  { key: 'backgroundColor', val: 0x80ff0000 },
  { key: 'backgroundColor', val: 'oklch(0.7 0.15 240)' },
  { key: 'background', val: 'linear-gradient(to right, red, blue)' },
  { key: 'background', val: 'blue' },
  { key: 'backgroundImage', val: 'linear-gradient(90deg, #000, #fff)' },
  // Overflow family
  { key: 'overflow', val: 'hidden' },
  { key: 'overflow', val: 'hidden scroll' },
  { key: 'overflowX', val: 'auto' },
  { key: 'overflowY', val: 'visible' },
  // Flex family
  { key: 'flex', val: 1 },
  { key: 'flexGrow', val: 2 },
  { key: 'flexGrow', val: '2' },
  { key: 'flexBasis', val: 'fit-content' },
  { key: 'flexFlow', val: 'row wrap' },
  { key: 'flexDirection', val: 'column' },
  { key: 'flexWrap', val: 'nowrap' },
  // Outline family
  { key: 'outlineWidth', val: 2 },
  { key: 'outlineColor', val: 'red' },
  { key: 'outline', val: '1px solid blue' },
  { key: 'outlineStyle', val: 'solid' },
  // Alignment families
  { key: 'alignItems', val: 'center' },
  { key: 'placeItems', val: 'start end' },
  { key: 'justifyItems', val: 'stretch' },
  { key: 'justifyContent', val: 'center' },
  { key: 'placeContent', val: 'start center' },
  { key: 'alignSelf', val: 'flex-end' },
  { key: 'placeSelf', val: 'center start' },
  // Font family
  { key: 'fontSize', val: 14 },
  { key: 'fontWeight', val: 700 },
  { key: 'fontFamily', val: 'Inter' },
  { key: 'font', val: 'italic 600 18px/24px sans-serif' },
  // Grid placement family
  { key: 'gridRowStart', val: 1 },
  { key: 'gridRow', val: '2 / 4' },
  { key: 'gridArea', val: '1 / 2 / 3 / 4' },
  // Text decoration family
  { key: 'textDecorationLine', val: 'underline' },
  { key: 'WebkitTextDecoration', val: 'line-through' },
  // Transform family
  { key: 'transform', val: 'translateX(calc(10px + 5%))' },
  { key: 'transform', val: [{ rotate: '45deg' }, { translateX: 10 }] },
  { key: 'transform', val: '   ' },
  { key: 'WebkitTransform', val: 'rotate(30deg)' },
  { key: 'webkitTransform', val: 'scale(2)' },
  { key: 'translate', val: '10px 20px' },
  { key: 'scale', val: 2 },
  // Transform origin family
  { key: 'transformOrigin', val: '50% 50%' },
  // Object fit / RN resizeMode family
  { key: 'objectFit', val: 'var(--fit)' },
  { key: 'resizeMode', val: 'stretch' },
  { key: 'resizeMode', val: 'cover' },
  { key: 'resizeMode', val: '   ' },
  { key: 'resizeMode', val: 123 },
  // Word wrap / box-sizing alias families
  { key: 'overflowWrap', val: 'break-word' },
  { key: 'wordWrap', val: 'normal' },
  { key: 'boxSizing', val: 'border-box' },
  { key: 'WebkitBoxSizing', val: 'content-box' },
  // Unrelated standalone fast-path properties
  { key: 'opacity', val: 0.75 },
  { key: 'zIndex', val: 5 },
  // One value over another of the same property: native, CSS text, or nothing
  { key: 'transform', val: 'scale(2)' },
  { key: 'transform', val: 'translate(10px, 5%)' },
  { key: 'width', val: 6 },
  { key: 'width', val: '5vmin' },
  { key: 'width', val: Number.NaN },
  { key: 'opacity', val: '  ' },
  // One value with a space around it, and a text with a space that holds no value at all
  { key: 'padding', val: ' 16px ' },
  { key: 'padding', val: '( ' },
];

// (DECL_POOL covers all families and edge cases directly via fc.integer)

// ============================================================================
// Independent CSS Cascade Model (W3C CSS Cascade Level 4 + bake-css shorthands)
// ============================================================================

function normColor(raw: string | number): string {
  if (typeof raw === 'number') {
    const u = raw >>> 0;
    const a = (u >>> 24) & 0xff;
    const r = (u >>> 16) & 0xff;
    const g = (u >>> 8) & 0xff;
    const b = u & 0xff;
    return `argb(${a},${r},${g},${b})`;
  }
  const s = raw.trim().toLowerCase();
  const c = tryParseColor(s);
  if (c !== null) return normColor(c);
  return s.replace(/\s+/g, ' ');
}

function normLen(raw: string | number, strictCss = false): string | null {
  if (typeof raw === 'number') return raw === 0 ? '0px' : `${raw}px`;
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  if (s === '0') return '0px';
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return strictCss ? null : `${s}px`;
  return s;
}

function normEnum(raw: string | number): string {
  const s = String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'flex-start') return 'start';
  if (s === 'flex-end') return 'end';
  if (s === 'clip') return 'hidden';
  return s;
}

function normOverflow(raw: string | number): string {
  const s = normEnum(raw);
  return s === 'auto' ? 'scroll' : s;
}

function normTransform(raw: any): string {
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const item of raw) {
      if (item.rotate !== undefined) parts.push(`rotate(${item.rotate})`);
      if (item.translateX !== undefined) parts.push(`translateX(${item.translateX}px)`);
    }
    return parts.join(' ').toLowerCase();
  }
  return String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
}

function expandBox4(val: string | number, strictCss = false): [string, string, string, string] | null {
  if (typeof val === 'number') {
    const l = normLen(val, strictCss);
    return l ? [l, l, l, l] : null;
  }
  // An open bracket makes the whole declaration invalid.
  if (val.split('(').length !== val.split(')').length) return null;
  const rawParts = val.trim().split(/\s+/);
  const parts: string[] = [];
  for (const p of rawParts) {
    const l = normLen(p, strictCss);
    if (!l) return null;
    parts.push(l);
  }
  if (parts.length === 1) return [parts[0]!, parts[0]!, parts[0]!, parts[0]!];
  if (parts.length === 2) return [parts[0]!, parts[1]!, parts[0]!, parts[1]!];
  if (parts.length === 3) return [parts[0]!, parts[1]!, parts[2]!, parts[1]!];
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

function expandBorderShorthand(val: string): { w: string; s: string; c: string } {
  const parts = val.trim().split(/\s+/);
  let w = '3px';
  let s = 'none';
  let c = 'currentcolor';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'solid' || l === 'dashed' || l === 'dotted' || l === 'none' || l === 'hidden') s = l;
    else if (/^\d|^-?\.\d/.test(l)) w = normLen(l) ?? w;
    else c = normColor(l);
  }
  return { w, s, c };
}

function applyCssDecl(slots: Map<string, string>, rawKey: string, val: any, strictCss = false): void {
  if (val === undefined || val === null) return;
  if (typeof val === 'number' && !Number.isFinite(val)) return;
  if (typeof val === 'string' && !val.trim()) return;
  if (typeof val === 'object' && !Array.isArray(val)) return;
  const k =
    rawKey.includes('-') && !rawKey.startsWith('--')
      ? rawKey.replace(/^-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      : rawKey;
  if (
    strictCss &&
    (k === 'paddingHorizontal' ||
      k === 'paddingVertical' ||
      k === 'marginHorizontal' ||
      k === 'marginVertical' ||
      k === 'resizeMode')
  ) {
    return;
  }
  switch (k) {
    case 'padding': {
      const box = expandBox4(val, strictCss);
      if (!box) return;
      const [t, r, b, l] = box;
      slots.set('padding-top', t);
      slots.set('padding-right', r);
      slots.set('padding-bottom', b);
      slots.set('padding-left', l);
      return;
    }
    case 'paddingHorizontal': {
      const l = normLen(val, strictCss);
      if (!l) return;
      slots.set('padding-left', l);
      slots.set('padding-right', l);
      return;
    }
    case 'paddingVertical': {
      const l = normLen(val, strictCss);
      if (!l) return;
      slots.set('padding-top', l);
      slots.set('padding-bottom', l);
      return;
    }
    case 'paddingTop':
    case 'paddingRight':
    case 'paddingBottom':
    case 'paddingLeft': {
      const l = normLen(val, strictCss);
      if (l)
        slots.set(
          k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
          l,
        );
      return;
    }
    case 'margin': {
      const box = expandBox4(val, strictCss);
      if (!box) return;
      const [t, r, b, l] = box;
      slots.set('margin-top', t);
      slots.set('margin-right', r);
      slots.set('margin-bottom', b);
      slots.set('margin-left', l);
      return;
    }
    case 'marginHorizontal': {
      const l = normLen(val, strictCss);
      if (!l) return;
      slots.set('margin-left', l);
      slots.set('margin-right', l);
      return;
    }
    case 'marginVertical': {
      const l = normLen(val, strictCss);
      if (!l) return;
      slots.set('margin-top', l);
      slots.set('margin-bottom', l);
      return;
    }
    case 'width': {
      const l = normLen(val, strictCss);
      if (l) slots.set('width', l);
      return;
    }
    case 'marginTop':
    case 'marginRight':
    case 'marginBottom':
    case 'marginLeft': {
      const l = normLen(val, strictCss);
      if (l)
        slots.set(
          k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
          l,
        );
      return;
    }
    case 'inset': {
      const box = expandBox4(val, strictCss);
      if (!box) return;
      const [t, r, b, l] = box;
      slots.set('top', t);
      slots.set('right', r);
      slots.set('bottom', b);
      slots.set('left', l);
      return;
    }
    case 'top':
    case 'right':
    case 'bottom':
    case 'left': {
      const l = normLen(val, strictCss);
      if (l) slots.set(k, l);
      return;
    }
    case 'border': {
      const { w, s, c } = expandBorderShorthand(String(val));
      for (const side of ['top', 'right', 'bottom', 'left']) {
        slots.set(`border-${side}-width`, w);
        slots.set(`border-${side}-style`, s);
        slots.set(`border-${side}-color`, c);
      }
      return;
    }
    case 'borderTop':
    case 'borderRight':
    case 'borderBottom':
    case 'borderLeft': {
      const side = k.slice(6).toLowerCase();
      const { w, s, c } = expandBorderShorthand(String(val));
      slots.set(`border-${side}-width`, w);
      slots.set(`border-${side}-style`, s);
      slots.set(`border-${side}-color`, c);
      return;
    }
    case 'borderWidth': {
      const box = expandBox4(val, strictCss);
      if (!box) return;
      const [t, r, b, l] = box;
      slots.set('border-top-width', t);
      slots.set('border-right-width', r);
      slots.set('border-bottom-width', b);
      slots.set('border-left-width', l);
      return;
    }
    case 'borderTopWidth':
    case 'borderRightWidth':
    case 'borderBottomWidth':
    case 'borderLeftWidth': {
      const l = normLen(val, strictCss);
      if (l)
        slots.set(
          k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
          l,
        );
      return;
    }
    case 'borderStyle': {
      const s = normEnum(val);
      for (const side of ['top', 'right', 'bottom', 'left']) slots.set(`border-${side}-style`, s);
      return;
    }
    case 'borderTopStyle':
    case 'borderRightStyle':
    case 'borderBottomStyle':
    case 'borderLeftStyle':
      slots.set(
        k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
        normEnum(val),
      );
      return;
    case 'borderColor': {
      const c = normColor(val);
      for (const side of ['top', 'right', 'bottom', 'left']) slots.set(`border-${side}-color`, c);
      return;
    }
    case 'borderTopColor':
    case 'borderRightColor':
    case 'borderBottomColor':
    case 'borderLeftColor':
      slots.set(
        k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
        normColor(val),
      );
      return;
    case 'borderRadius': {
      const box = expandBox4(val, strictCss);
      if (!box) return;
      const [tl, tr, br, bl] = box;
      slots.set('border-top-left-radius', tl);
      slots.set('border-top-right-radius', tr);
      slots.set('border-bottom-right-radius', br);
      slots.set('border-bottom-left-radius', bl);
      return;
    }
    case 'borderTopLeftRadius':
    case 'borderTopRightRadius':
    case 'borderBottomRightRadius':
    case 'borderBottomLeftRadius': {
      const l = normLen(val, strictCss);
      if (l)
        slots.set(
          k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
          l,
        );
      return;
    }
    case 'gap':
    case 'gridGap': {
      const rawParts = typeof val === 'number' ? [val] : String(val).trim().split(/\s+/);
      const p0 = normLen(rawParts[0]!, strictCss);
      const p1 = rawParts[1] !== undefined ? normLen(rawParts[1], strictCss) : p0;
      if (!p0 || !p1) return;
      slots.set('row-gap', p0);
      slots.set('column-gap', p1);
      return;
    }
    case 'rowGap':
    case 'gridRowGap': {
      const l = normLen(val, strictCss);
      if (l) slots.set('row-gap', l);
      return;
    }
    case 'columnGap':
    case 'gridColumnGap': {
      const l = normLen(val, strictCss);
      if (l) slots.set('column-gap', l);
      return;
    }
    case 'background': {
      const s = String(val).trim();
      if (/gradient\s*\(|url\s*\(/i.test(s)) {
        slots.set('background-color', normColor('transparent'));
        slots.set('background-image', s.toLowerCase().replace(/\s+/g, ' '));
      } else {
        slots.set('background-color', normColor(s));
        slots.delete('background-image');
      }
      return;
    }
    case 'backgroundColor':
      slots.set('background-color', normColor(val));
      return;
    case 'backgroundImage':
      slots.set('background-image', String(val).trim().toLowerCase().replace(/\s+/g, ' '));
      return;
    case 'overflow': {
      const parts = String(val).trim().split(/\s+/).map(normOverflow);
      slots.set('overflow-x', parts[0]!);
      slots.set('overflow-y', parts[1] ?? parts[0]!);
      return;
    }
    case 'overflowX':
      slots.set('overflow-x', normOverflow(val));
      return;
    case 'overflowY':
      slots.set('overflow-y', normOverflow(val));
      return;
    case 'flex': {
      const n = Number(val);
      slots.set('flex-grow', String(n));
      slots.set('flex-shrink', '1');
      slots.set('flex-basis', '0px');
      return;
    }
    case 'flexGrow':
      slots.set('flex-grow', String(Number(val)));
      return;
    case 'flexShrink':
      slots.set('flex-shrink', String(Number(val)));
      return;
    case 'flexBasis': {
      const l = normLen(val, strictCss);
      if (l) slots.set('flex-basis', l);
      return;
    }
    case 'flexFlow': {
      const parts = String(val).trim().split(/\s+/).map(normEnum);
      slots.set('flex-direction', parts[0] ?? 'row');
      slots.set('flex-wrap', parts[1] ?? 'nowrap');
      return;
    }
    case 'flexDirection':
      slots.set('flex-direction', normEnum(val));
      return;
    case 'flexWrap':
      slots.set('flex-wrap', normEnum(val));
      return;
    case 'outline': {
      const { w, s, c } = expandBorderShorthand(String(val));
      slots.set('outline-width', w);
      slots.set('outline-style', s);
      slots.set('outline-color', c);
      return;
    }
    case 'outlineWidth': {
      const l = normLen(val, strictCss);
      if (l) slots.set('outline-width', l);
      return;
    }
    case 'outlineStyle':
      slots.set('outline-style', normEnum(val));
      return;
    case 'outlineColor':
      slots.set('outline-color', normColor(val));
      return;
    case 'placeItems': {
      const parts = String(val).trim().split(/\s+/).map(normEnum);
      slots.set('align-items', parts[0]!);
      slots.set('justify-items', parts[1] ?? parts[0]!);
      return;
    }
    case 'alignItems':
      slots.set('align-items', normEnum(val));
      return;
    case 'justifyItems':
      slots.set('justify-items', normEnum(val));
      return;
    case 'placeContent': {
      const parts = String(val).trim().split(/\s+/).map(normEnum);
      slots.set('align-content', parts[0]!);
      slots.set('justify-content', parts[1] ?? parts[0]!);
      return;
    }
    case 'alignContent':
      slots.set('align-content', normEnum(val));
      return;
    case 'justifyContent':
      slots.set('justify-content', normEnum(val));
      return;
    case 'placeSelf': {
      const parts = String(val).trim().split(/\s+/).map(normEnum);
      slots.set('align-self', parts[0]!);
      slots.set('justify-self', parts[1] ?? parts[0]!);
      return;
    }
    case 'alignSelf':
      slots.set('align-self', normEnum(val));
      return;
    case 'justifySelf':
      slots.set('justify-self', normEnum(val));
      return;
    case 'font': {
      const s = String(val).trim();
      const m = /^(?:(italic|normal)\s+)?(\d{3})\s+(\d+px)(?:\/(\d+px))?\s+(.+)$/i.exec(s);
      if (m) {
        slots.set('font-style', (m[1] ?? 'normal').toLowerCase());
        slots.set('font-weight', m[2]!);
        slots.set('font-size', normLen(m[3]!)!);
        slots.set('line-height', m[4] ? normLen(m[4])! : 'normal');
        slots.set('font-family', m[5]!.trim().toLowerCase());
      }
      return;
    }
    case 'fontSize': {
      const l = normLen(val, strictCss);
      if (l) slots.set('font-size', l);
      return;
    }
    case 'fontWeight':
      slots.set(
        'font-weight',
        String(val).toLowerCase() === 'bold' ? '700' : String(val).toLowerCase() === 'normal' ? '400' : String(val),
      );
      return;
    case 'fontStyle':
      slots.set('font-style', normEnum(val));
      return;
    case 'fontFamily':
      slots.set('font-family', String(val).trim().toLowerCase());
      return;
    case 'lineHeight':
      slots.set('line-height', typeof val === 'number' ? String(val) : (normLen(val) ?? 'normal'));
      return;
    case 'gridRowStart':
      slots.set('grid-row-start', String(val).trim());
      return;
    case 'gridRowEnd':
      slots.set('grid-row-end', String(val).trim());
      return;
    case 'gridColumnStart':
      slots.set('grid-column-start', String(val).trim());
      return;
    case 'gridColumnEnd':
      slots.set('grid-column-end', String(val).trim());
      return;
    case 'gridRow': {
      const parts = String(val)
        .split('/')
        .map((s) => s.trim());
      slots.set('grid-row-start', parts[0]!);
      slots.set('grid-row-end', parts[1] ?? 'auto');
      return;
    }
    case 'gridArea': {
      const parts = String(val)
        .split('/')
        .map((s) => s.trim());
      slots.set('grid-row-start', parts[0]!);
      slots.set('grid-column-start', parts[1] ?? 'auto');
      slots.set('grid-row-end', parts[2] ?? 'auto');
      slots.set('grid-column-end', parts[3] ?? 'auto');
      return;
    }
    case 'textDecoration':
    case 'textDecorationLine':
    case 'WebkitTextDecoration':
    case 'webkitTextDecoration':
    case 'WebkitTextDecorationLine':
    case 'webkitTextDecorationLine':
      slots.set('text-decoration-line', normEnum(val));
      return;
    case 'transform':
    case 'WebkitTransform':
    case 'webkitTransform': {
      const t = normTransform(val);
      if (t) slots.set('transform', t);
      return;
    }
    case 'translate':
      slots.set('translate', String(val).trim().toLowerCase());
      return;
    case 'scale':
      slots.set('scale', String(val).trim());
      return;
    case 'transformOrigin':
      slots.set('transform-origin', String(val).trim().toLowerCase());
      return;
    case 'objectFit':
      slots.set('object-fit', normEnum(val));
      return;
    case 'resizeMode': {
      if (typeof val !== 'string') return;
      const t = normEnum(val);
      if (!t) return;
      slots.set('object-fit', t === 'stretch' ? 'fill' : t);
      return;
    }
    case 'overflowWrap':
    case 'wordWrap':
      slots.set('overflow-wrap', normEnum(val));
      return;
    case 'boxSizing':
    case 'WebkitBoxSizing':
    case 'webkitBoxSizing':
      slots.set('box-sizing', normEnum(val));
      return;
    case 'opacity':
      slots.set('opacity', String(Number(val)));
      return;
    case 'zIndex':
      slots.set('z-index', String(Number(val)));
      return;
  }
}

function resolveDecls(h: InlineOrderHistory): Decl[] {
  return h.declIds.map((i) => DECL_POOL[i]!);
}

function idx(key: string, val: any): number {
  const i = DECL_POOL.findIndex(
    (d) =>
      d.key === key &&
      (Object.is(d.val, val) ||
        (typeof d.val === 'object' && typeof val === 'object' && JSON.stringify(d.val) === JSON.stringify(val))),
  );
  if (i < 0) throw new Error(`Missing DECL_POOL entry: ${key}: ${String(val)}`);
  return i;
}

function materialize(h: InlineOrderHistory): { style: any; effectiveDecls: Decl[] } {
  const decls = resolveDecls(h);
  const flatObj: Record<string, any> = {};
  for (const d of decls) {
    if (d.key in flatObj) delete flatObj[d.key];
    flatObj[d.key] = d.val;
  }
  const effectiveDecls = Object.entries(flatObj).map(([key, val]) => ({ key, val }));
  if (h.form === 'array') {
    const style = decls.map((d) => ({ [d.key]: d.val }));
    return { style, effectiveDecls };
  }
  if (h.form === 'overlay' && decls.length >= 2) {
    const baseObj: Record<string, any> = {};
    for (let i = 0; i < decls.length - 1; i++) {
      const d = decls[i]!;
      if (d.key in baseObj) delete baseObj[d.key];
      baseObj[d.key] = d.val;
    }
    Object.freeze(baseObj);
    const last = decls[decls.length - 1]!;
    // An overlay is a base style and one later declaration, so that declaration is the last one.
    const obj: Record<string, any> = { ...baseObj };
    delete obj[last.key];
    obj[last.key] = last.val;
    setStyleOverlay(obj, { base: baseObj, key: last.key, val: last.val });
    return { style: obj, effectiveDecls };
  }
  return { style: flatObj, effectiveDecls };
}

function modelSlots(decls: Decl[]): Record<string, string> {
  const slots = new Map<string, string>();
  for (const d of decls) applyCssDecl(slots, d.key, d.val);
  return Object.fromEntries([...slots.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

// Replicates `bake-core/src/css_bridge/merge.rs::apply_inline_overrides` overlaying STYLE_KEY on top of extraCss.
const ENUM_DECODE: Record<string, string[]> = {
  boxSizing: ['content-box', 'border-box'],
  flexDirection: ['row', 'column', 'row-reverse', 'column-reverse'],
  flexWrap: ['nowrap', 'wrap', 'wrap-reverse'],
  alignItems: ['stretch', 'start', 'end', 'center', 'baseline'],
  alignSelf: ['auto', 'stretch', 'start', 'end', 'center', 'baseline'],
  alignContent: ['normal', 'start', 'end', 'center', 'space-between', 'space-around', 'space-evenly', 'stretch'],
  justifyContent: ['start', 'end', 'center', 'space-between', 'space-around', 'space-evenly'],
  justifySelf: [
    'auto',
    'stretch',
    'start',
    'end',
    'center',
    'baseline',
    'normal',
    'last baseline',
    'self-start',
    'self-end',
    'left',
    'right',
  ],
  overflow: ['visible', 'hidden', 'scroll'],
  overflowX: ['visible', 'hidden', 'scroll'],
  overflowY: ['visible', 'hidden', 'scroll'],
  borderStyle: ['solid', 'dashed', 'dotted', 'none'],
  fontStyle: ['normal', 'italic'],
  objectFit: ['cover', 'contain', 'fill', 'none', 'scale-down'],
  overflowWrap: ['normal', 'break-word', 'anywhere'],
};

const COLOR_KEY_NAMES = new Set([
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'color',
]);

function decodeStyleKeyEntry(name: string, entry: { value: number; unit: number }): string | number {
  if (COLOR_KEY_NAMES.has(name)) {
    return entry.unit === UNIT_AUTO ? 'currentcolor' : entry.value;
  }
  if (name === 'textDecoration') {
    if (entry.value === 1) return 'underline';
    if (entry.value === 2) return 'line-through';
    if (entry.value === 3) return 'underline line-through';
    return 'none';
  }
  const enums = ENUM_DECODE[name];
  if (enums) return enums[entry.value] ?? String(entry.value);
  if (
    name === 'flex' ||
    name === 'flexGrow' ||
    name === 'flexShrink' ||
    name === 'fontWeight' ||
    name === 'gridRowStart' ||
    name === 'gridRowEnd' ||
    name === 'gridColumnStart' ||
    name === 'gridColumnEnd' ||
    name === 'opacity' ||
    name === 'zIndex'
  ) {
    return entry.value;
  }
  if (entry.unit === UNIT_AUTO) return 'auto';
  if (entry.unit === UNIT_PERCENT) return `${entry.value}%`;
  if (entry.unit === UNIT_EM) return `${entry.value}em`;
  if (entry.unit === UNIT_REM) return `${entry.value}rem`;
  if (entry.unit === UNIT_VW) return `${entry.value}vw`;
  if (entry.unit === UNIT_VH) return `${entry.value}vh`;
  if (entry.unit === UNIT_FR) return entry.value;
  if (entry.unit === UNIT_POINT) return entry.value;
  return entry.value;
}

// Native transform entries win over a transform in the CSS text, as every STYLE_KEY entry does. The
// pool's transforms with a native form use one function each, so one function is written back.
function decodeNativeTransform(map: ReadonlyMap<number, { value: number; unit: number }>): string {
  const read = (id: number, none: number) => {
    const e = map.get(id);
    return e === undefined
      ? `${none}`
      : e.unit === UNIT_PERCENT
        ? `${e.value}%`
        : e.unit === UNIT_POINT
          ? `${e.value}`
          : '?';
  };
  const parts: string[] = [];
  if (map.has(STYLE_KEY.translateX) || map.has(STYLE_KEY.translateY)) {
    const px = (v: string) => (v.endsWith('%') ? v : `${v}px`);
    parts.push(`translate(${px(read(STYLE_KEY.translateX, 0))}, ${px(read(STYLE_KEY.translateY, 0))})`);
  }
  if (map.has(STYLE_KEY.scaleX) || map.has(STYLE_KEY.scaleY)) {
    const [x, y] = [read(STYLE_KEY.scaleX, 1), read(STYLE_KEY.scaleY, 1)];
    parts.push(x === y ? `scale(${x})` : `scale(${x}, ${y})`);
  }
  return parts.join(' ');
}

const STORED_SHORTHANDS = new Set(['borderWidth', 'borderColor', 'borderRadius', 'gap', 'flex', 'overflow']);

function simulateMerge(
  style: any,
  effectiveDecls: Decl[],
): { slots: Record<string, string>; independentPreserved: boolean } {
  const slots = new Map<string, string>();
  const extraCss = encodeExtraInlineCss(style);
  if (extraCss) {
    if (extraCss.includes('undefined') || /:\s*;/.test(extraCss)) {
      throw new Error(`Malformed serialized extraCss: ${extraCss}`);
    }
    const parts = extraCss.split(';');
    for (const part of parts) {
      const colon = part.indexOf(':');
      if (colon <= 0) continue;
      const k = part.slice(0, colon).trim();
      const v = part.slice(colon + 1).trim();
      if (k && v) applyCssDecl(slots, k, v, true);
    }
  }
  const styleMap = encodePropsStyles({ style }, { checked: false });
  const native = decodeNativeTransform(styleMap);
  if (native) slots.set('transform', native);
  // style.rs reads each longhand with `unwrap_or(its shorthand)`, whatever was sent first.
  const stored = [...styleMap.entries()];
  const isShorthand = ([keyId]: [number, unknown]) => STORED_SHORTHANDS.has(STYLE_KEY_NAMES[keyId]!);
  for (const [keyId, entry] of [...stored.filter(isShorthand), ...stored.filter((item) => !isShorthand(item))]) {
    const name = STYLE_KEY_NAMES[keyId];
    if (!name) continue;
    applyCssDecl(slots, name, decodeStyleKeyEntry(name, entry));
  }
  const keys = new Set(effectiveDecls.map((d) => d.key));
  let independentPreserved = true;
  if (
    keys.has('backgroundColor') &&
    keys.has('backgroundImage') &&
    !keys.has('background') &&
    effectiveDecls.every((d) => d.key !== 'backgroundColor' || d.val !== 'oklch(0.7 0.15 240)')
  ) {
    independentPreserved &&= styleMap.has(STYLE_KEY.backgroundColor);
  }
  if (keys.has('fontSize') && keys.has('fontFamily') && !keys.has('font')) {
    independentPreserved &&= styleMap.has(STYLE_KEY.fontSize);
  }
  if (keys.has('outlineWidth') && keys.has('outlineStyle') && !keys.has('outline')) {
    independentPreserved &&= styleMap.has(STYLE_KEY.outlineWidth);
  }
  return {
    slots: Object.fromEntries([...slots.entries()].sort(([a], [b]) => a.localeCompare(b))),
    independentPreserved,
  };
}

const historyArb: fc.Arbitrary<InlineOrderHistory> = fc.record({
  form: fc.constantFrom<Form>('object', 'array', 'overlay'),
  declIds: fc.array(fc.integer({ min: 0, max: DECL_POOL.length - 1 }), { minLength: 1, maxLength: 6 }),
});

const ORDER_STATES = [
  'padding-mixed',
  'margin-mixed',
  'inset-mixed',
  'border-mixed',
  'border-radius-mixed',
  'gap-mixed',
  'background-mixed',
  'overflow-mixed',
  'flex-mixed',
  'outline-mixed',
  'align-mixed',
  'font-mixed',
  'alias-mixed',
  'independent-fast-path',
  'overlay-form',
  'array-form',
  'plain-numeric',
  'longhand-before-shorthand',
  'shorthand-before-longhand',
] as const;

type OrderState = (typeof ORDER_STATES)[number];

// Two names of one family that both have a native slot.
const NATIVE_PAIRS = [
  ['borderWidth', 'borderTopWidth'],
  ['borderRadius', 'borderBottomRightRadius'],
  ['gap', 'rowGap'],
  ['flex', 'flexGrow'],
  ['overflow', 'overflowX'],
  ['padding', 'paddingTop'],
] as const;

function reachedStates(h: InlineOrderHistory): OrderState[] {
  const decls = resolveDecls(h);
  const out = new Set<OrderState>();
  if (h.form === 'overlay') out.add('overlay-form');
  if (h.form === 'array') out.add('array-form');
  const keys = new Set(decls.map((d) => d.key));
  for (const [short, long] of NATIVE_PAIRS) {
    const [s, l] = [short, long].map((key) => decls.map((d) => d.key).lastIndexOf(key));
    if (s! >= 0 && l! >= 0) out.add(l! < s! ? 'longhand-before-shorthand' : 'shorthand-before-longhand');
  }
  const hasAny = (list: string[]) => list.some((k) => keys.has(k));
  const hasNonNumStr = (list: string[]) =>
    decls.some(
      (d) =>
        list.includes(d.key) &&
        typeof d.val === 'string' &&
        (/(?:env|calc|var|vmin|gradient|oklch|fit-content)\b|\s/i.test(d.val) ||
          d.key === 'border' ||
          d.key === 'borderTop' ||
          d.key === 'outline' ||
          d.key === 'flexFlow' ||
          d.key === 'placeItems' ||
          d.key === 'placeContent' ||
          d.key === 'placeSelf' ||
          d.key === 'font'),
    );
  if (
    hasAny(['padding', 'paddingHorizontal', 'paddingVertical', 'paddingTop', 'paddingBottom', 'paddingLeft']) &&
    hasNonNumStr(['padding', 'paddingTop', 'paddingBottom', 'paddingLeft'])
  ) {
    out.add('padding-mixed');
  }
  if (
    hasAny(['margin', 'marginHorizontal', 'marginVertical', 'marginTop', 'marginBottom', 'marginLeft']) &&
    hasNonNumStr(['marginTop', 'marginLeft'])
  ) {
    out.add('margin-mixed');
  }
  if (hasAny(['inset', 'top', 'left']) && hasNonNumStr(['top'])) out.add('inset-mixed');
  if (
    hasAny(['borderWidth', 'borderTopWidth', 'borderColor', 'borderStyle']) &&
    hasNonNumStr(['border', 'borderTop'])
  ) {
    out.add('border-mixed');
  }
  if (hasAny(['borderRadius', 'borderBottomRightRadius']) && hasNonNumStr(['borderRadius', 'borderTopLeftRadius'])) {
    out.add('border-radius-mixed');
  }
  if (hasAny(['gap', 'rowGap', 'columnGap']) && hasNonNumStr(['gap', 'gridGap'])) out.add('gap-mixed');
  if (
    hasAny(['backgroundColor', 'background', 'backgroundImage']) &&
    hasNonNumStr(['backgroundColor', 'background', 'backgroundImage'])
  ) {
    out.add('background-mixed');
  }
  if (hasAny(['overflow', 'overflowX', 'overflowY']) && hasNonNumStr(['overflow'])) out.add('overflow-mixed');
  if (hasAny(['flex', 'flexGrow', 'flexDirection', 'flexWrap']) && hasNonNumStr(['flexBasis', 'flexFlow'])) {
    out.add('flex-mixed');
  }
  if (hasAny(['outlineWidth', 'outlineColor']) && hasNonNumStr(['outline'])) out.add('outline-mixed');
  if (
    hasAny(['alignItems', 'justifyContent', 'alignSelf']) &&
    hasNonNumStr(['placeItems', 'placeContent', 'placeSelf'])
  ) {
    out.add('align-mixed');
  }
  if (hasAny(['fontSize', 'fontWeight']) && hasNonNumStr(['font'])) out.add('font-mixed');
  if (
    hasAny([
      'gridRow',
      'gridArea',
      'WebkitTextDecoration',
      'WebkitTransform',
      'webkitTransform',
      'resizeMode',
      'wordWrap',
      'WebkitBoxSizing',
    ])
  ) {
    out.add('alias-mixed');
  }
  if (
    (keys.has('backgroundColor') && keys.has('backgroundImage') && !keys.has('background')) ||
    (keys.has('fontSize') && keys.has('fontFamily') && !keys.has('font')) ||
    (keys.has('outlineWidth') && keys.has('outlineStyle') && !keys.has('outline'))
  ) {
    out.add('independent-fast-path');
  }
  if (out.size === 0 || (decls.every((d) => typeof d.val === 'number') && h.form === 'object')) {
    out.add('plain-numeric');
  }
  return [...out];
}

const nativePairHistories = (
  [
    ['borderTopWidth', 2, 'borderWidth', 3],
    ['borderBottomRightRadius', 6, 'borderRadius', 8],
    ['rowGap', 4, 'gap', 12],
    ['flexGrow', 2, 'flex', 1],
    ['overflowX', 'auto', 'overflow', 'hidden'],
    ['paddingTop', 4, 'padding', 16],
  ] as const
).flatMap(([long, longValue, short, shortValue]) =>
  (['object', 'array', 'overlay'] as const).flatMap((form) => {
    const ids = [idx(long, longValue), idx(short, shortValue)];
    return [
      {
        name: `${form}: ${long}, then ${short}`,
        enters: ['longhand-before-shorthand'] as OrderState[],
        build: (): InlineOrderHistory => ({ form, declIds: ids }),
      },
      {
        name: `${form}: ${short}, then ${long}`,
        enters: ['shorthand-before-longhand'] as OrderState[],
        build: (): InlineOrderHistory => ({ form, declIds: [...ids].reverse() }),
      },
    ];
  }),
);

const constructedHistories = [
  ...nativePairHistories,
  {
    name: 'audit case 1: padding numeric then paddingTop env()',
    enters: ['padding-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('padding', 16), idx('paddingTop', 'env(safe-area-inset-top)')],
    }),
  },
  {
    name: 'audit case 2: padding numeric then paddingTop 10vmin',
    enters: ['padding-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('padding', 16), idx('paddingTop', '10vmin')],
    }),
  },
  {
    name: 'audit case 3: borderWidth numeric then border shorthand',
    enters: ['border-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('borderWidth', 3), idx('border', '1px solid red')],
    }),
  },
  {
    name: 'audit case 4: rowGap numeric then gap 2-value shorthand',
    enters: ['gap-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('rowGap', 4), idx('gap', '8px 16px')],
    }),
  },
  {
    name: 'audit case 5: borderRadius numeric then borderTopLeftRadius 10vmin',
    enters: ['border-radius-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('borderRadius', 8), idx('borderTopLeftRadius', '10vmin')],
    }),
  },
  {
    name: 'audit case 6: backgroundColor then background gradient shorthand',
    enters: ['background-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('backgroundColor', 'red'), idx('background', 'linear-gradient(to right, red, blue)')],
    }),
  },
  {
    name: 'background solid shorthand resets earlier backgroundImage gradient',
    enters: ['background-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('backgroundImage', 'linear-gradient(90deg, #000, #fff)'), idx('background', 'blue')],
    }),
  },
  {
    name: 'packed ARGB opaque and translucent numbers format cleanly in delegated background family',
    enters: ['background-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [
        idx('background', 'linear-gradient(to right, red, blue)'),
        idx('backgroundColor', 0xffff0000),
        idx('backgroundColor', 0x80ff0000),
      ],
    }),
  },
  {
    name: 'packed ARGB opaque number wins when last in delegated background family',
    enters: ['background-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [idx('background', 'linear-gradient(to right, red, blue)'), idx('backgroundColor', 0xffff0000)],
    }),
  },
  {
    name: 'RN axis shorthands, bare numeric strings, zero, and ignored invalid values in delegated padding',
    enters: ['padding-mixed', 'array-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [
        idx('padding', 0),
        idx('paddingHorizontal', 12),
        idx('paddingTop', '0'),
        idx('paddingVertical', 8),
        idx('paddingBottom', 'var(--pad-b)'),
      ],
    }),
  },
  // An axis name beside text on the other axis: nothing of it is overwritten.
  ...(
    [
      ['padding-mixed', 'paddingTop', 'env(safe-area-inset-top)', 'paddingHorizontal', 12],
      ['padding-mixed', 'paddingLeft', 'env(safe-area-inset-left)', 'paddingVertical', 8],
      ['margin-mixed', 'marginTop', '2vmin', 'marginHorizontal', 14],
      ['margin-mixed', 'marginLeft', '2vmin', 'marginVertical', 6],
    ] as const
  ).map(([state, side, text, axis, value]) => ({
    name: `${axis} keeps both its sides beside ${side} as text`,
    enters: [state] as OrderState[],
    build: (): InlineOrderHistory => ({ form: 'object', declIds: [idx(side, text), idx(axis, value)] }),
  })),
  {
    name: 'delegated padding handles bare non-zero string, whitespace, NaN, and non-primitive safely',
    enters: ['padding-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [
        idx('paddingTop', '16'),
        idx('paddingRight', '   '),
        idx('paddingLeft', Number.NaN),
        idx('paddingBottom', {}),
        idx('paddingTop', '10vmin'),
      ],
    }),
  },
  {
    name: 'delegated marginHorizontal and marginVertical preserve order with marginTop vmin',
    enters: ['margin-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('marginHorizontal', 14), idx('marginVertical', 6), idx('marginTop', '2vmin')],
    }),
  },
  {
    name: 'bare numeric string in padding family gets px while unitless flexGrow stays unitless',
    enters: ['padding-mixed', 'flex-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [
        idx('paddingTop', '16'),
        idx('paddingBottom', 'var(--pad-b)'),
        idx('flexGrow', '2'),
        idx('flexBasis', 'fit-content'),
      ],
    }),
  },
  {
    name: 'margin, inset, and overflow families preserve order',
    enters: ['margin-mixed', 'inset-mixed', 'overflow-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [
        idx('margin', 10),
        idx('marginTop', '2vmin'),
        idx('inset', 0),
        idx('top', 'env(safe-area-inset-top)'),
        idx('overflowX', 'auto'),
        idx('overflow', 'hidden scroll'),
      ],
    }),
  },
  {
    name: 'flex, outline, and align shorthands override earlier numeric/enum longhands',
    enters: ['flex-mixed', 'outline-mixed', 'align-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [
        idx('flexDirection', 'column'),
        idx('flexFlow', 'row wrap'),
        idx('outlineWidth', 2),
        idx('outline', '1px solid blue'),
        idx('alignItems', 'center'),
        idx('placeItems', 'start end'),
      ],
    }),
  },
  {
    name: 'font shorthand overrides earlier numeric fontSize and fontWeight',
    enters: ['font-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('fontSize', 14), idx('fontWeight', 700), idx('font', 'italic 600 18px/24px sans-serif')],
    }),
  },
  {
    name: 'grid placement, text-decoration, word-wrap, and box-sizing alias families preserve order',
    enters: ['array-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [
        idx('gridRowStart', 1),
        idx('gridRow', '2 / 4'),
        idx('textDecorationLine', 'underline'),
        idx('WebkitTextDecoration', 'line-through'),
        idx('overflowWrap', 'break-word'),
        idx('wordWrap', 'normal'),
      ],
    }),
  },
  {
    name: 'transform and prefixed transform variants preserve order with translate/scale',
    enters: ['array-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [
        idx('translate', '10px 20px'),
        idx('transform', [{ rotate: '45deg' }, { translateX: 10 }]),
        idx('WebkitTransform', 'rotate(30deg)'),
        idx('webkitTransform', 'scale(2)'),
        idx('transform', 'translateX(calc(10px + 5%))'),
        idx('transform', '   '),
      ],
    }),
  },
  {
    name: 'resizeMode stretch/cover/blank/non-string in delegated objectFit family',
    enters: ['array-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [
        idx('objectFit', 'var(--fit)'),
        idx('resizeMode', 'stretch'),
        idx('resizeMode', 'cover'),
        idx('resizeMode', '   '),
        idx('resizeMode', 123),
        idx('boxSizing', 'border-box'),
      ],
    }),
  },
  {
    name: 'resizeMode stretch wins when last after objectFit var()',
    enters: ['alias-mixed'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('objectFit', 'var(--fit)'), idx('resizeMode', 'stretch'), idx('WebkitBoxSizing', 'content-box')],
    }),
  },
  {
    name: 'independent longhands preserve sibling numeric STYLE_KEY fast path',
    enters: ['independent-fast-path'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [
        idx('backgroundColor', 'red'),
        idx('backgroundImage', 'linear-gradient(90deg, #000, #fff)'),
        idx('fontSize', 14),
        idx('fontFamily', 'Inter'),
        idx('outlineWidth', 2),
        idx('outlineStyle', 'solid'),
      ],
    }),
  },
  {
    name: 'overlay: frozen border shorthand base plus numeric borderTopWidth override',
    enters: ['border-mixed', 'overlay-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'overlay',
      declIds: [idx('border', '1px solid red'), idx('borderTopWidth', 2)],
    }),
  },
  {
    name: 'array: duplicate keys with numeric then calc() then numeric',
    enters: ['padding-mixed', 'array-form'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'array',
      declIds: [idx('padding', 16), idx('paddingTop', 'calc(10px + 5px)'), idx('paddingLeft', 6)],
    }),
  },
  {
    name: 'plain numeric style stays cleanly on fast path',
    enters: ['plain-numeric'] as OrderState[],
    build: (): InlineOrderHistory => ({
      form: 'object',
      declIds: [idx('padding', 16), idx('opacity', 0.75), idx('zIndex', 5)],
    }),
  },
];

type ExpectedResult = {
  slots: Record<string, string>;
  independentPreserved: boolean;
};

// A blank or invalid value after a longhand and its shorthand sets nothing (CSS Syntax 3: it is dropped).
const unsetHistories = (
  [
    ['paddingRight', '   '],
    ['paddingLeft', Number.NaN],
  ] as const
).map(([key, value]) => ({
  name: `an unset ${key} (${String(value).trim()}) after paddingTop and padding`,
  enters: ['longhand-before-shorthand'] as OrderState[],
  build: () => ({
    form: 'object' as const,
    declIds: [
      idx('paddingTop', 4),
      idx('padding', 16),
      DECL_POOL.findIndex((d) => d.key === key && Object.is(d.val, value)),
    ],
  }),
}));

const paddingTexts = [' 16px ', '( '].map((value) => ({
  name: `paddingTop, then the padding text "${value}"`,
  enters: ['longhand-before-shorthand'] as OrderState[],
  build: () => ({ form: 'object' as const, declIds: [idx('paddingTop', 4), idx('padding', value)] }),
}));

oracleProperty<InlineOrderHistory, ExpectedResult>({
  id: 'inline-style-declaration-order',
  owns: ['packages/core/src/signal/style-families.js', 'packages/core/src/style-order.js'],
  law: {
    statement:
      'For every style, a later declaration wins over an earlier one that sets the same side, whether either is a shorthand or a longhand; an array counts as its entries one after another. Non-conflicting independent longhands preserve sibling numeric fast-path entries.',
    authority:
      'CSS Cascade 5, order of appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23; Decision by Audit on Issue #408 PR #432, 2026-12-22',
    limits:
      'Up to 6 declarations of the pool. Compares normalized CSS longhand slots before layout/viewport resolution (env(), calc(), vmin compared as CSS tokens).',
  },
  histories: {
    arbitrary: historyArb,
    states: [...ORDER_STATES],
    runs: 120,
    fixedSeeds: [20261210],
    fixed: [
      {
        name: 'an overlay replacing env() keeps the other three sides of the padding shorthand, and its own side is 4',
        history: {
          form: 'overlay',
          declIds: [idx('paddingTop', 'env(safe-area-inset-top)'), idx('padding', 16), idx('paddingTop', 4)],
        },
      },
      {
        name: 'an overlay with a string transform keeps the transform',
        history: { form: 'overlay', declIds: [idx('padding', 16), idx('transform', 'scale(2)')] },
      },
      {
        name: 'an overlay with a CSS-only value replaces the native value of the base',
        history: { form: 'overlay', declIds: [idx('width', 6), idx('width', '5vmin')] },
      },
      {
        name: 'an overlay with a blank value replaces the value of the base',
        history: { form: 'overlay', declIds: [idx('resizeMode', 'stretch'), idx('resizeMode', '   ')] },
      },
    ],
    constructed: [...constructedHistories, ...unsetHistories, ...paddingTexts],
  },
  // The encoder leaves a style as it is when the core already reads it right.
  work: { ratio: 1 },
  model(h) {
    const { effectiveDecls } = materialize(h);
    return {
      slots: modelSlots(effectiveDecls),
      independentPreserved: true,
    };
  },
  reached: reachedStates,
  driver(h, observe) {
    const { style, effectiveDecls } = materialize(h);
    try {
      if (loaded.error !== undefined) throw loaded.error;
      const { slots, independentPreserved } = simulateMerge(style, effectiveDecls);
      observe('error', null);
      observe('slots', slots);
      observe('independentPreserved', independentPreserved);
    } catch (err) {
      observe('error', String(err));
      observe('slots', null);
      observe('independentPreserved', false);
    }
  },
  check(_h, obs, expected) {
    return (
      differs('error', 'inline-style-declaration-order', valueAt(obs, 'error'), null) ??
      differs('slots', 'inline-style-declaration-order', valueAt(obs, 'slots'), expected.slots) ??
      differs(
        'independentPreserved',
        'inline-style-declaration-order',
        valueAt(obs, 'independentPreserved'),
        expected.independentPreserved,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'an earlier stored borderTopWidth wins over the later borderWidth',
      law: 'inline-style-declaration-order',
      history: { constructed: 'object: borderTopWidth, then borderWidth' },
      corrupt: (trace) => swap(trace, 'slots', (s: Record<string, string>) => ({ ...s, 'border-top-width': '2px' })),
    },
    {
      name: 'earlier numeric paddingTop overwrites later env(safe-area-inset-top)',
      law: 'inline-style-declaration-order',
      history: { constructed: 'audit case 1: padding numeric then paddingTop env()' },
      corrupt: (trace) => swap(trace, 'slots', (s: Record<string, string>) => ({ ...s, 'padding-top': '16px' })),
    },
    {
      name: 'earlier numeric borderWidth overwrites later border shorthand',
      law: 'inline-style-declaration-order',
      history: { constructed: 'audit case 3: borderWidth numeric then border shorthand' },
      corrupt: (trace) => swap(trace, 'slots', (s: Record<string, string>) => ({ ...s, 'border-top-width': '3px' })),
    },
    {
      name: 'earlier backgroundColor survives later background gradient shorthand',
      law: 'inline-style-declaration-order',
      history: { constructed: 'audit case 6: backgroundColor then background gradient shorthand' },
      corrupt: (trace) =>
        swap(trace, 'slots', (s: Record<string, string>) => ({ ...s, 'background-color': 'argb(255,255,0,0)' })),
    },
    {
      name: 'independent longhand strips sibling numeric fast-path key',
      law: 'inline-style-declaration-order',
      history: { constructed: 'independent longhands preserve sibling numeric STYLE_KEY fast path' },
      corrupt: (trace) => swap(trace, 'independentPreserved', () => false),
    },
  ],
});
