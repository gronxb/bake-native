// A later declaration wins over an earlier one that sets the same side, whether either is a shorthand
// or a longhand (CSS Cascade 5, order of appearance). A host cannot keep that order by itself: the
// core has one slot for each name and reads a longhand before its shorthand, and a renderer on the
// web writes only the property that changed. So a style with two names for one side is written as
// longhands. Every other style stays the object it is.

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

// Shorthand → its longhands, and how many values it takes. An axis takes one, whatever its text is.
const SHORTHANDS = {};
for (const name of ['padding', 'margin']) {
  SHORTHANDS[name] = [SIDES.map((side) => name + side), 4];
  SHORTHANDS[name + 'Vertical'] = [[name + 'Top', name + 'Bottom'], 1];
  SHORTHANDS[name + 'Horizontal'] = [[name + 'Right', name + 'Left'], 1];
}
for (const kind of ['Width', 'Color', 'Style'])
  SHORTHANDS['border' + kind] = [SIDES.map((s) => `border${s}${kind}`), 4];
SHORTHANDS.inset = [['top', 'right', 'bottom', 'left'], 4];
SHORTHANDS.borderRadius = [['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => `border${c}Radius`), 4];
SHORTHANDS.gap = [['rowGap', 'columnGap'], 2];
SHORTHANDS.overflow = [['overflowX', 'overflowY'], 2];
SHORTHANDS.flex = [['flexGrow', 'flexShrink', 'flexBasis'], 0];

// What no table above can split: a shorthand of unlike values, and a logical side, which is another
// physical side in right-to-left text. Its family keeps the source order.
const WHOLE =
  /^(?:border(?:Top|Right|Bottom|Left)?|background|font|outline|flexFlow|place(?:Items|Content|Self)|textDecoration|listStyle|transition|animation|columns|columnRule|mask|scroll(?:Margin|Padding)|grid(?:Template|Area|Row|Column|Gap)?)$|(?:Inline|Block|^inline|^block)(?:[A-Z]|$)/;

// The first match names the family: the properties that can set the same side.
const FAMILIES = [
  [/Radius$/, 'radius'],
  [/^(?:top|right|bottom|left)$|^inset/, 'inset'],
  [/gap$/i, 'gap'],
  [/^flex(?:Direction|Wrap|Flow)$/, 'flow'],
  [/^(?:align|justify|place)(Items|Content|Self)$/],
  [/^lineHeight$/, 'font'],
  [/^(?:width|height|inlineSize|blockSize)$/, 'size'],
  [/^(m(?:in|ax))(?:Width|Height|InlineSize|BlockSize)$/],
  [/^grid(?:Area|Row|Column)/, 'area'],
  [/^overflow(?:[XY]|Inline|Block)?$/, 'overflow'],
  [
    /^(padding|margin|border|background|font|outline|flex|textDecoration|listStyle|transition|animation|columnRule|columns|mask|scrollMargin|scrollPadding|grid)/,
  ],
];

// One bit for each group of sides, so that one pass over a style finds that no two names can meet.
const bits = new Map();
function bitOf(group) {
  if (!bits.has(group)) bits.set(group, 1 << bits.size);
  return bits.get(group);
}
const bitsOf = (family, name) =>
  family === 'border'
    ? (/Width|Color|Style/.exec(name) ?? ['Width', 'Color', 'Style']).reduce((mask, kind) => mask | bitOf(kind), 0)
    : bitOf(family);

const described = new Map();

/** `{ name, family, sets, values, whole, mask, short }` of a property as it is written, or null when nothing else sets its side. */
function describe(written) {
  let known = described.get(written);
  if (known !== undefined) return known;
  known = null;
  if (!written.startsWith('--')) {
    const camel = written.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const name = camel.replace(/^webkit([A-Z])/i, (_, letter) => letter.toLowerCase());
    for (const [pattern, family] of FAMILIES) {
      const match = pattern.exec(name);
      if (match === null) continue;
      const [sets, values] = SHORTHANDS[name] ?? [[name], -1];
      const whole = WHOLE.test(name);
      const own = family ?? match[1];
      known = { name: camel, family: own, sets, values, whole, mask: bitsOf(own, name), short: values >= 0 || whole };
      break;
    }
  }
  described.set(written, known);
  return known;
}

const isSet = (value) =>
  typeof value === 'string' ? value.trim() !== '' : typeof value === 'number' && Number.isFinite(value);

const share = (a, b) => a.family === b.family && (a.whole || b.whole || a.sets.some((side) => b.sets.includes(side)));

const masks = new WeakMap();
/** Whether a name of the same group is in `style`, one of the two being a shorthand. Kept for a sheet's style. */
function mayMeet(own, style) {
  let known = masks.get(style);
  if (known === undefined) {
    known = { all: 0, short: 0 };
    for (const name in style) {
      const other = describe(name);
      if (other === null) continue;
      known.all |= other.mask;
      if (other.short) known.short |= other.mask;
    }
    if (Object.isFrozen(style)) masks.set(style, known);
  }
  return (own.mask & (own.short ? known.all : known.short)) !== 0;
}

/**
 * Whether another name in `style` sets a side that the property `written` sets, one of the two being a
 * shorthand. With `before`, only the names in front of it count.
 */
export function overlapsStyle(style, written, before) {
  const own = describe(written);
  if (own === null || !mayMeet(own, style)) return false;
  for (const name in style) {
    if (name === written) {
      if (before) return false;
      continue;
    }
    const other = describe(name);
    if (other !== null && share(own, other) && isSet(style[name])) return true;
  }
  return false;
}

/** The values between the top-level spaces of a CSS text. */
const valuesIn = (text) => text.trim().match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g);

const isList = (value) => typeof value === 'string' && value.includes(' ') && valuesIn(value)?.length > 1;

/** The value of each longhand of a shorthand, or null when it has to stay one value. */
function longhandValues({ sets, values }, value) {
  if (values < 0) return [value];
  if (values === 1) return [value, value];
  if (values === 0) {
    const grow = typeof value === 'string' ? Number(value) : value;
    // As bake-core reads a flex number (style.rs), and as React Native does.
    return Number.isFinite(grow) ? [Math.max(0, grow), grow > 0 ? 1 : Math.abs(grow), grow > 0 ? 0 : 'auto'] : null;
  }
  if (typeof value === 'number') return sets.map(() => value);
  if (typeof value !== 'string' || /\b(?:var|env)\(|\//.test(value)) return null;
  const [first, second = first, third = first, fourth = second, more] = valuesIn(value) ?? [];
  if (first === undefined || more !== undefined) return null;
  return values === 2 ? [first, second] : [first, second, third, fourth];
}

function put(style, name, value) {
  // The place of a name decides what wins.
  if (name in style) delete style[name];
  style[name] = value;
}

/** Writes the declarations of `part` after those of `style`. */
export function addDeclarations(style, part) {
  for (const name of Object.keys(part)) {
    if (name in style && describe(name) !== null) delete style[name];
    style[name] = part[name];
  }
  return style;
}

/** Writes one padding, margin or flex declaration after those of `style`, a shorthand as its longhands. */
export function addLonghands(style, name, value) {
  const own = describe(name);
  const values = longhandValues(own, value);
  for (let i = 0; i < own.sets.length; i++) put(style, own.sets[i], values === null ? value : values[i]);
}

function splitShorthands(style, before) {
  let all = 0;
  let short = 0;
  let meet = false;
  for (const name in style) {
    const own = describe(name);
    if (own === null) continue;
    if ((own.mask & (own.short ? all : before ? 0 : short)) !== 0) meet = true;
    all |= own.mask;
    if (own.short) short |= own.mask;
  }
  if (!meet) return style;
  let split = null;
  for (const name in style) {
    if (!describe(name)?.short || !isSet(style[name])) continue;
    if (before && isList(style[name])) continue;
    if (overlapsStyle(style, name, before)) (split ??= new Set()).add(name);
  }
  if (split === null) return style;
  const out = {};
  for (const written in style) {
    const value = style[written];
    const own = describe(written);
    if (own === null) out[written] = value;
    else if (!isSet(value)) {
      if (!own.sets.some((side) => side in out)) out[written] = value;
    } else {
      const values = split.has(written) ? longhandValues(own, value) : null;
      if (values === null) put(out, own.name, value);
      else own.sets.forEach((side, i) => put(out, side, values[i]));
    }
  }
  return out;
}

/** `style`, with a side that two names set written once, by the later one. The same object when there is none. */
export const inSourceOrder = (style) => splitShorthands(style);

/**
 * For the encoder: only a shorthand after a longhand is split. The core reads a longhand over its
 * shorthand, so the other way round is right as it is, and shorter. A list of values goes to the core as
 * CSS text with its whole family, in source order (extra-css.js).
 */
export const encoderOrder = (style) => splitShorthands(style, true);

const native = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';

/** `base` and then each of `parts`, as one style in source order. */
export function mergeStyle(base, ...parts) {
  const out = { ...base };
  for (const part of parts) if (part) addDeclarations(out, part);
  return native ? out : inSourceOrder(out);
}

const UNITLESS = /^(?:flex|flexGrow|flexShrink|fontWeight|lineHeight|grid.*|columns|animationIterationCount)$/;

/**
 * For a renderer on the web. When one name of a family changes, the browser needs the whole family again, in
 * source order. So each value of a family that cannot be split carries the text of the family as a comment:
 * a change of one value is a change of all of them.
 */
export function webSourceOrder(style) {
  const ordered = inSourceOrder(style);
  // No two names of it set the same side.
  if (ordered === style) return style;
  const families = new Set();
  for (const name in ordered) {
    if (describe(name)?.short && isSet(ordered[name]) && overlapsStyle(ordered, name))
      families.add(describe(name).family);
  }
  if (families.size === 0) return ordered;
  const out = { ...ordered };
  for (const family of families) {
    const names = Object.keys(ordered).filter((name) => describe(name)?.family === family && isSet(ordered[name]));
    const text = (name) => ordered[name] + (typeof ordered[name] === 'number' && !UNITLESS.test(name) ? 'px' : '');
    const mark = `/*${names
      .map((name) => `${name}:${text(name)}`)
      .join(';')
      .replaceAll('*/', '')}*/`;
    for (const name of names) out[name] = text(name) + mark;
  }
  return out;
}
