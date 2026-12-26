// A later declaration wins over an earlier one that sets the same side, whether either is a shorthand
// or a longhand (CSS Cascade 5, order of appearance). A host cannot keep that order by itself: the
// core has one slot for each name and reads a longhand before its shorthand, and a renderer on the
// web writes only the property that changed. So a style with two names for one side is written as
// longhands for the core, and with one comment for all of them on the web. Every other style stays the object it is.

const native = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const capital = (name) => name[0].toUpperCase() + name.slice(1);
// The names of the logical sides before the standard: `-webkit-margin-start`.
const OLD_SIDES = { Before: 'BlockStart', After: 'BlockEnd', Start: 'InlineStart', End: 'InlineEnd' };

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
SHORTHANDS.gap = SHORTHANDS.gridGap = [['rowGap', 'columnGap'], 2];
SHORTHANDS.gridRowGap = [['rowGap'], 1];
SHORTHANDS.gridColumnGap = [['columnGap'], 1];
SHORTHANDS.overflow = [['overflowX', 'overflowY'], 2];
SHORTHANDS.flex = [['flexGrow', 'flexShrink', 'flexBasis'], 0];

// What no table above can split: a shorthand of unlike values, and a logical side, which is another
// physical side in right-to-left text. Its family keeps the source order.
const WHOLE =
  /^(?:border(?:Top|Right|Bottom|Left)?|background|font|outline|flexFlow|place(?:Items|Content|Self)|textDecoration|listStyle|transition|animation|columns|columnRule|mask|scroll(?:Margin|Padding)|grid(?:Template|Area|Row|Column)?)$|^border(?:Start|End)|(?:Inline|Block|^inline|^block)(?:[A-Z]|$)/;

// The sides of a box that a name can set, each once for left-to-right and once for right-to-left text: a
// logical start is the left side in one and the right side in the other, so it never meets a logical end.
const EDGES = Object.fromEntries(SIDES.map((side) => [side, [side + ' ltr', side + ' rtl']]));
EDGES.BlockStart = EDGES.Top;
EDGES.BlockEnd = EDGES.Bottom;
EDGES.InlineStart = ['Left ltr', 'Right rtl'];
EDGES.InlineEnd = ['Right ltr', 'Left rtl'];
EDGES.Block = EDGES.Vertical = [...EDGES.Top, ...EDGES.Bottom];
EDGES.Inline = EDGES.Horizontal = [...EDGES.Left, ...EDGES.Right];
EDGES[''] = [...EDGES.Block, ...EDGES.Inline];
const BOX =
  /^(padding|margin|scrollPadding|scrollMargin|inset|border)(Top|Right|Bottom|Left|Vertical|Horizontal|(?:Inline|Block)(?:Start|End)?|)(Width|Color|Style|)$/;
const CORNER = /^border(Top|Bottom|Start|End)(Left|Right|Start|End)Radius$/;

// The same for a name that is not a side of a box. `flexFlow` and `gridArea` set their whole family.
const PARTS = {
  overflowInline: ['overflowX'],
  overflowBlock: ['overflowY'],
  gridRow: ['gridRowStart', 'gridRowEnd'],
  gridColumn: ['gridColumnStart', 'gridColumnEnd'],
  gridTemplate: ['gridTemplateRows', 'gridTemplateColumns', 'gridTemplateAreas'],
  inlineSize: ['width'],
  blockSize: ['height'],
  minInlineSize: ['minWidth'],
  minBlockSize: ['minHeight'],
  maxInlineSize: ['maxWidth'],
  maxBlockSize: ['maxHeight'],
};
for (const place of ['Items', 'Content', 'Self']) PARTS['place' + place] = ['align' + place, 'justify' + place];

/** What the property `name` sets, or null for a shorthand of its whole family. */
function sidesOf(name, whole) {
  const box = BOX.exec(SIDES.some((side) => side.toLowerCase() === name) ? 'inset' + capital(name) : name);
  if (box !== null) {
    const edges = EDGES[box[2]];
    if (box[1] !== 'border') return edges;
    return (box[3] === '' ? ['Width', 'Color', 'Style'] : [box[3]]).flatMap((kind) => edges.map((edge) => edge + kind));
  }
  const corner = CORNER.exec(name);
  if (corner !== null) {
    const row = corner[1] === 'Top' || corner[1] === 'Start' ? 'top ' : 'bottom ';
    return (EDGES['Inline' + corner[2]] ?? EDGES[corner[2]]).map((edge) => row + edge);
  }
  if (name === 'borderRadius') return ['top ', 'bottom '].flatMap((row) => EDGES.Inline.map((edge) => row + edge));
  return PARTS[name] ?? (whole ? null : (SHORTHANDS[name]?.[0] ?? [name]));
}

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

/** `{ name, family, sets, values, sides, mask, short, axis }` of a property as it is written, or null when nothing else sets its side. */
function describe(written) {
  let known = described.get(written);
  if (known !== undefined) return known;
  known = null;
  if (!written.startsWith('--')) {
    const camel = written.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const name = camel
      .replace(/^webkit([A-Z])/i, (_, letter) => letter.toLowerCase())
      .replace(/^(margin|padding)(Before|After|Start|End)$/, (_, box, side) => box + OLD_SIDES[side]);
    for (const [pattern, family] of FAMILIES) {
      const match = pattern.exec(name);
      if (match === null) continue;
      const [sets, values] = SHORTHANDS[name] ?? [[name], -1];
      const whole = WHOLE.test(name);
      const own = family ?? match[1];
      const sides = sidesOf(name, whole);
      // `padding-left` is a second name of `paddingLeft`, so it can meet it as a shorthand can.
      const short = values >= 0 || whole || camel !== written;
      // `gridRowGap` takes one value too, but it is a name in CSS and sets one side.
      const axis = values === 1 && sets.length > 1;
      known = { name: camel, family: own, sets, values, sides, mask: bitsOf(own, name), short, axis };
      break;
    }
  }
  described.set(written, known);
  return known;
}

const isSet = (value) =>
  typeof value === 'string' ? value.trim() !== '' : typeof value === 'number' && Number.isFinite(value);

const share = (a, b) =>
  a.family === b.family && (a.sides === null || b.sides === null || a.sides.some((side) => b.sides.includes(side)));

const groups = new WeakMap();

/** The groups that `style` sets at all, more than once, and with a shorthand. Kept for a sheet's style. */
function groupsOf(style) {
  let known = groups.get(style);
  if (known === undefined) {
    let all = 0;
    let twice = 0;
    let short = 0;
    for (const name in style) {
      const own = describe(name);
      if (own === null) continue;
      twice |= all & own.mask;
      all |= own.mask;
      if (own.short) short |= own.mask;
    }
    known = { all, twice, short };
    if (Object.isFrozen(style)) groups.set(style, known);
  }
  return known;
}

/** The names of `style`, or only those in front of `end`. */
function namesOf(style, end) {
  const names = Object.keys(style);
  if (end) names.length = names.indexOf(end);
  return names;
}

/**
 * Whether another name in `style` sets a side that the property `written` sets, one of the two being a
 * shorthand. With `before`, only the names in front of it count.
 */
export function overlapsStyle(style, written, before) {
  const own = describe(written);
  return (
    own !== null &&
    // Most styles end here: no other name of the group, or no shorthand among them.
    (own.mask & groupsOf(style)[own.short ? 'all' : 'short']) !== 0 &&
    namesOf(style, before && written).some((name) => {
      const other = name === written ? null : describe(name);
      return other !== null && share(own, other) && isSet(style[name]);
    })
  );
}

/** The values between the top-level spaces of a CSS text. */
const valuesIn = (text) => text.trim().match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g);

const isList = (value) => typeof value === 'string' && value.includes(' ') && valuesIn(value)?.length > 1;

const NUMBER = /^\s*[+]?(?:\d+|\d*[.]\d+)(?:e[+-]?\d+)?\s*$/i;

/** The value of each longhand of a shorthand, or null when it has to stay one value. */
function longhandValues({ sets, values }, value) {
  if (values < 0) return [value];
  if (values === 1) return [value, value];
  if (values === 0) {
    // A text is CSS (Flexbox 7.1.1). The encoder has a slot for one number, and bake-css reads every other text.
    if (typeof value === 'string') return NUMBER.test(value) ? [Number(value), 1, '0%'] : null;
    // As bake-core reads a flex number (style.rs), and as React Native does.
    return [Math.max(0, value), value > 0 ? 1 : Math.abs(value), value > 0 ? 0 : 'auto'];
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

/**
 * A text of CSS stays one value: only a browser or bake-css knows whether it is valid, and one that is not
 * sets nothing. An axis has no name in CSS, so each of its two sides gets the text. A number for flex is valid.
 */
const staysText = (own, value) =>
  typeof value === 'string' && own.values !== 1 && !(own.values === 0 && NUMBER.test(value));

/**
 * For the encoder: writes the padding, margin or flex declaration after those of `style`, a number as its
 * longhands and a text as it is.
 */
export function addLonghands(style, name, value) {
  const own = describe(name);
  if (staysText(own, value)) return put(style, name, value);
  const values = longhandValues(own, value);
  for (let i = 0; i < own.sets.length; i++) put(style, own.sets[i], values[i]);
}

/**
 * For the web: writes the declaration after those of `style` under the name it has, so an update with a text that
 * the browser refuses leaves the value there. Two forms are not CSS. A number for flex becomes the CSS text, and
 * an axis its two sides.
 */
export function addWhole(style, name, value, own = describe(name)) {
  if (own.axis) for (const side of own.sets) put(style, side, value);
  else if (own.values === 0 && typeof value === 'number') {
    const [grow, shrink, basis] = longhandValues(own, value);
    put(style, name, `${grow} ${shrink} ${basis === 0 ? '0px' : basis}`);
  } else put(style, name, value);
}

/** Whether two names of one group are there, one of them a shorthand. Most styles have none. */
function canMeet(style) {
  const { twice, short } = groupsOf(style);
  return (twice & short) !== 0;
}

function splitShorthands(style, before) {
  if (!canMeet(style)) return style;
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

const COMMENT = /\/\*.*\*\/$/s;
/** The value without the comment that `webSourceOrder` wrote. A native bundle writes none. */
export const unmarked = (value) => (!native && typeof value === 'string' ? value.replace(COMMENT, '') : value);
const UNITLESS =
  /^(?:flex|flexGrow|flexShrink|fontWeight|lineHeight|grid(?!.*Gap$).*|columns|animationIterationCount)$/;

/**
 * For a renderer on the web. When one name of a family changes, the browser needs the whole family again, in
 * source order. So where two names set one side, each value of the family carries the text of the family as a
 * comment: a change of one value is a change of all of them. Nothing is split: the browser alone knows whether a
 * text is valid, and one that it refuses leaves the value of the same name there.
 */
export function webSourceOrder(style) {
  if (!canMeet(style)) return style;
  let names = Object.keys(style);
  let owns = names.map(describe);
  const marks = {};
  let meets = false;
  for (let i = 0; i < names.length; i++) {
    const own = owns[i];
    if (!own?.short || own.family in marks || !isSet(style[names[i]])) continue;
    for (let j = 0; j < names.length; j++) {
      if (j !== i && owns[j] !== null && share(own, owns[j]) && isSet(style[names[j]])) {
        marks[own.family] = '';
        meets = true;
      }
    }
  }
  if (!meets) return style;
  const out = {};
  let axis = false;
  for (let i = 0; i < names.length; i++) {
    const own = owns[i];
    const value = style[names[i]];
    if (own === null || !(own.family in marks)) out[names[i]] = value;
    // A name without a value would remove a side that another name sets.
    else if (isSet(value)) {
      // Without the comment that an earlier call wrote: a component can merge a style that has one.
      addWhole(out, names[i], unmarked(value), own);
      axis ||= own.axis;
      continue;
    }
    owns[i] = null;
  }
  // An axis is two names now.
  if (axis) {
    names = Object.keys(out);
    owns = names.map(describe);
  }
  for (let i = 0; i < names.length; i++) {
    const own = owns[i];
    if (own === null || !(own.family in marks)) continue;
    const name = names[i];
    if (typeof out[name] === 'number' && !UNITLESS.test(own.name)) out[name] += 'px';
    marks[own.family] += (marks[own.family] && ';') + name + ':' + out[name];
  }
  for (const family in marks) marks[family] = '/*' + marks[family].replaceAll('*/', '') + '*/';
  for (let i = 0; i < names.length; i++) if (owns[i]?.family in marks) out[names[i]] += marks[owns[i].family];
  return out;
}

/**
 * `placeholderTextColor` on the web: `style` with the custom property that controls.css colors `::placeholder` with.
 * On native the attribute goes to the engine instead.
 */
export function withPlaceholderColor(style, color) {
  if (color === undefined || color === null) return style;
  if (typeof style === 'string') return `${style};--bake-placeholder-color:${color}`;
  return { ...style, '--bake-placeholder-color': color };
}

/** `base` and then each of `parts`, as one style in source order. */
export function mergeStyle(base, ...parts) {
  const out = { ...base };
  for (const part of parts) if (part) addDeclarations(out, part);
  return native ? out : webSourceOrder(out);
}
