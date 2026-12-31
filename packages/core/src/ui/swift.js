// @bake-native/octane/ui on iOS: the Universal props as SwiftUI modifiers (the data
// @bake-native/octane/ui/swift-ui's modifiers are: `{ $type, ...args }`, applied in order by the host).
// Used by ui/index.tsrx inside a Host; plain data, no elements.

/** Universal `alignment` -> SwiftUI stack alignment (Column: horizontal, Row: vertical). */
export const COLUMN_ALIGN = { start: 'leading', center: 'center', end: 'trailing' };
export const ROW_ALIGN = { start: 'top', center: 'center', end: 'bottom' };

/** Button `variant` -> `buttonStyle`. */
export const BUTTON_STYLE = { filled: 'borderedProminent', outlined: 'bordered', text: 'borderless' };

/**
 * Refuses a class on a Picker that SwiftUI draws. The compiler cannot: it does not see the Host, and outside one the
 * class is drawn with CSS.
 */
export function refusePickerClass(props) {
  const name = props.class ? 'class' : props.className ? 'className' : undefined;
  if (name)
    throw new Error(
      `BakeNative: \`${name}\` on \`<Picker>\` inside a Host does nothing on ios: SwiftUI draws the Picker there. Instead: remove the ${name}, or take the Picker outside the Host.`,
    );
}

const WEIGHT = {
  normal: 'regular',
  bold: 'bold',
  100: 'ultraLight',
  200: 'thin',
  300: 'light',
  400: 'regular',
  500: 'medium',
  600: 'semibold',
  700: 'bold',
  800: 'heavy',
  900: 'black',
};
/** CSS `text-align` -> where a block Text sits in the Host's width. */
export const TEXT_FRAME_ALIGN = {
  left: 'leading',
  start: 'leading',
  center: 'center',
  right: 'trailing',
  end: 'trailing',
};
const TEXT_ALIGN = { left: 'leading', start: 'leading', center: 'center', right: 'trailing', end: 'trailing' };

const m = ($type, args) => ({ $type, ...(args ?? {}) });

/** A CSS length in px (a number, or `'12px'`); undefined otherwise. */
export function px(v) {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const r = /^\s*(-?\d+(?:\.\d+)?)(?:px)?\s*$/.exec(v);
  return r ? Number(r[1]) : undefined;
}

/** `padding` shorthand (1 to 4 px lengths) -> [top, right, bottom, left]. */
function box(v) {
  const parts = typeof v === 'number' ? [v] : String(v).trim().split(/\s+/).map(px);
  if (!parts.length || parts.length > 4 || parts.some((p) => p === undefined)) return undefined;
  const [t, r = t, b = t, l = r] = parts;
  return [t, r, b, l];
}

/** `style` -> modifiers: padding, then frame, background, corner radius and opacity (the CSS
 *  box: the background covers the padding; `width` / `height` are the border box). */
export function styleModifiers(style) {
  if (!style) return [];
  const out = [];
  let pad = style.padding != null ? box(style.padding) : undefined;
  const sides = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
  if (sides.some((k) => style[k] != null)) {
    pad = pad ?? [0, 0, 0, 0];
    sides.forEach((k, i) => {
      if (style[k] != null) pad[i] = px(style[k]) ?? 0;
    });
  }
  if (pad) out.push(m('padding', { top: pad[0], trailing: pad[1], bottom: pad[2], leading: pad[3] }));
  const frame = {};
  for (const k of ['width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    const v = px(style[k]);
    if (v !== undefined) frame[k] = v;
  }
  if (Object.keys(frame).length) {
    // An exact width / height with a min / max: SwiftUI's flexible frame takes width as the ideal.
    if (
      frame.minWidth !== undefined ||
      frame.maxWidth !== undefined ||
      frame.minHeight !== undefined ||
      frame.maxHeight !== undefined
    ) {
      if (frame.width !== undefined) {
        frame.minWidth = frame.maxWidth = frame.width;
      }
      if (frame.height !== undefined) {
        frame.minHeight = frame.maxHeight = frame.height;
      }
    }
    out.push(m('frame', { ...frame, alignment: 'topLeading' }));
  }
  if (style.backgroundColor) out.push(m('background', { color: style.backgroundColor }));
  const r = px(style.borderRadius);
  if (r !== undefined) out.push(m('cornerRadius', { radius: r }));
  if (style.opacity != null) out.push(m('opacity', { value: Number(style.opacity) }));
  return out;
}

/** Text `textStyle` + `numberOfLines` -> modifiers. */
export function textModifiers(t, lines) {
  const out = [];
  if (t) {
    const weight = t.fontWeight != null ? WEIGHT[t.fontWeight] : undefined;
    const size = px(t.fontSize);
    if (t.fontFamily)
      out.push(
        m('font', {
          family: String(t.fontFamily)
            .split(',')[0]
            .trim()
            .replace(/^['"]|['"]$/g, ''),
          size,
          weight,
        }),
      );
    else if (size !== undefined) out.push(m('font', { size, weight }));
    else if (weight) out.push(m('font', { weight }));
    if (t.color) out.push(m('foregroundStyle', { color: t.color }));
    const k = px(t.letterSpacing);
    if (k !== undefined) out.push(m('kerning', { value: k }));
    const lh = px(t.lineHeight);
    if (lh !== undefined) out.push(m('lineHeight', { height: lh, fontSize: size }));
    if (t.textAlign && TEXT_ALIGN[t.textAlign])
      out.push(m('multilineTextAlignment', { alignment: TEXT_ALIGN[t.textAlign] }));
  }
  if (lines > 0) out.push(m('lineLimit', { value: lines }));
  return out;
}

/** Common trailing modifiers: `disabled`, then `testID` as the accessibility identifier. */
export function common(props, disabled) {
  const out = [];
  if (disabled) out.push(m('disabled', { value: true }));
  if (props.testID != null) out.push(m('accessibilityIdentifier', { value: String(props.testID) }));
  return out;
}

export const tag = (value) => m('tag', { value });
export const buttonStyle = (style) => m('buttonStyle', { style });
export const pickerStyle = (style) => m('pickerStyle', { style });
export const toggleStyle = (style) => m('toggleStyle', { style });
export const labelsHidden = () => m('labelsHidden');
export const frame = (args) => m('frame', args);
export const lineLimit = (value, reservesSpace) => m('lineLimit', { value, reservesSpace });
export const accessibilityLabel = (value) => m('accessibilityLabel', { value });
export const textFieldStyle = (style) => m('textFieldStyle', { style });

/**
 * A Slider. SwiftUI builds it anew, and a drag ends, when a modifier comes or goes. So `accessibilityHidden` follows the
 * presence of `aria-hidden`, and its value follows the prop.
 */
export const sliderModifiers = (props) => [
  ...styleModifiers(props.style),
  ...common(props, props.disabled),
  ...(props.accessibilityLabel != null ? [accessibilityLabel(props.accessibilityLabel)] : []),
  ...('aria-hidden' in props ? [m('accessibilityHidden', { value: String(props['aria-hidden']) === 'true' })] : []),
];

/**
 * The content of a BottomSheet. SwiftUI builds the content anew, and its field loses the focus, when a modifier comes
 * or goes. So `interactiveDismissDisabled` follows the presence of `preventDismiss`, and its value follows the prop.
 */
export const sheetModifiers = (props) => [
  ...styleModifiers({ padding: 20 }),
  ...('preventDismiss' in props ? [m('interactiveDismissDisabled', { value: !!props.preventDismiss })] : []),
  ...(props.accessibilityLabel ? [accessibilityLabel(props.accessibilityLabel)] : []),
];
