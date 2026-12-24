import {
  CUSTOM_TYPE,
  resolveSignalTag,
  STYLE_KEY,
  TAG_ID,
  UNIT_AUTO,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_UNSET,
  tryParseColor,
} from './style-keys.js';
import { applyInputPropsPayload } from './input-props.js';

export function swiftUiTag(type, native) {
  if (type === 'swiftui-bakeview') return resolveSignalTag('View');
  if (native) return resolveSignalTag(type);
  if (type === 'swiftui-text') return resolveSignalTag('Text');
  if (type === 'swiftui-slider') return resolveSignalTag('Slider');
  if (type === 'swiftui-picker') return resolveSignalTag('Custom', { customTypeId: CUSTOM_TYPE.Select });
  if (type === 'swiftui-textfield' || type === 'swiftui-securefield') return resolveSignalTag('TextInput');
  return resolveSignalTag('View');
}

const SWIFT_WEIGHT_MAP = {
  ultraLight: 100,
  thin: 200,
  light: 300,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  heavy: 800,
  black: 900,
};

const SWIFT_TEXT_STYLE_MAP = {
  largeTitle: { fontSize: 34, fontWeight: 700 },
  title: { fontSize: 28, fontWeight: 700 },
  title2: { fontSize: 22, fontWeight: 700 },
  title3: { fontSize: 20, fontWeight: 600 },
  headline: { fontSize: 17, fontWeight: 600 },
  body: { fontSize: 17 },
  callout: { fontSize: 16 },
  subheadline: { fontSize: 15 },
  footnote: { fontSize: 13 },
  caption: { fontSize: 12 },
  caption2: { fontSize: 11 },
};

const SWIFT_TEXT_ALIGN_MAP = {
  leading: 0,
  left: 0,
  start: 0,
  center: 1,
  trailing: 2,
  right: 2,
  end: 2,
};

function parseSwiftColor(color) {
  if (color == null) return null;
  if (color === 'secondary') return 0xff8e8e93;
  if (color === 'primary') return 0xff000000;
  return tryParseColor(color);
}

function parseSwiftShapeRadius(shape) {
  if (!shape) return null;
  if (shape === 'capsule' || shape === 'circle') return 9999;
  if (typeof shape === 'object' && typeof shape.roundedRectangle === 'number') return shape.roundedRectangle;
  return null;
}

export function extractSwiftTag(rec) {
  if (rec.swiftTag !== undefined) return rec.swiftTag;
  const mods = rec.props?.modifiers;
  if (Array.isArray(mods)) {
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      if (m && (m.$type === 'tag' || m.type === 'tag') && m.value !== undefined) {
        return m.value;
      }
    }
  }
  return undefined;
}

export function applySwiftUiProps(bn, rec, props, prevStyleMap, bindToggle, isInitial, adoption) {
  const styles = new Map();
  const type = rec.type;
  let buttonVariant = null;
  let hasLabelsHidden = false;
  let isDisabled = Boolean(props.disabled);
  let explicitOpacity = false;
  let explicitFgColor = null;
  let explicitFontSize = null;
  let explicitFontWeight = null;

  // First pass: decode SwiftUI modifiers so control-specific layout/variant can use them
  if (Array.isArray(props.modifiers)) {
    for (let i = 0; i < props.modifiers.length; i++) {
      const m = props.modifiers[i];
      if (!m || typeof m !== 'object') continue;
      const mt = m.$type || m.type;
      if (mt === 'frame') {
        if (typeof m.width === 'number') styles.set(STYLE_KEY.width, { value: m.width, unit: UNIT_POINT });
        if (typeof m.height === 'number') styles.set(STYLE_KEY.height, { value: m.height, unit: UNIT_POINT });
        if (typeof m.minWidth === 'number') styles.set(STYLE_KEY.minWidth, { value: m.minWidth, unit: UNIT_POINT });
        if (typeof m.minHeight === 'number') styles.set(STYLE_KEY.minHeight, { value: m.minHeight, unit: UNIT_POINT });
        if (m.maxWidth === 'infinity') {
          styles.set(STYLE_KEY.width, { value: 100, unit: UNIT_PERCENT });
          styles.set(STYLE_KEY.alignSelf, { value: 1, unit: UNIT_POINT }); // stretch
        } else if (typeof m.maxWidth === 'number') {
          styles.set(STYLE_KEY.maxWidth, { value: m.maxWidth, unit: UNIT_POINT });
        }
        if (m.maxHeight === 'infinity') {
          styles.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
        } else if (typeof m.maxHeight === 'number') {
          styles.set(STYLE_KEY.maxHeight, { value: m.maxHeight, unit: UNIT_POINT });
        }
      } else if (mt === 'padding') {
        if (typeof m.all === 'number') {
          styles.set(STYLE_KEY.paddingTop, { value: m.all, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingRight, { value: m.all, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingBottom, { value: m.all, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingLeft, { value: m.all, unit: UNIT_POINT });
        } else if (typeof m.horizontal === 'number' || typeof m.vertical === 'number') {
          if (typeof m.vertical === 'number') {
            styles.set(STYLE_KEY.paddingTop, { value: m.vertical, unit: UNIT_POINT });
            styles.set(STYLE_KEY.paddingBottom, { value: m.vertical, unit: UNIT_POINT });
          }
          if (typeof m.horizontal === 'number') {
            styles.set(STYLE_KEY.paddingLeft, { value: m.horizontal, unit: UNIT_POINT });
            styles.set(STYLE_KEY.paddingRight, { value: m.horizontal, unit: UNIT_POINT });
          }
        } else if (m.top != null || m.leading != null || m.bottom != null || m.trailing != null) {
          if (typeof m.top === 'number') styles.set(STYLE_KEY.paddingTop, { value: m.top, unit: UNIT_POINT });
          if (typeof m.trailing === 'number')
            styles.set(STYLE_KEY.paddingRight, { value: m.trailing, unit: UNIT_POINT });
          if (typeof m.bottom === 'number') styles.set(STYLE_KEY.paddingBottom, { value: m.bottom, unit: UNIT_POINT });
          if (typeof m.leading === 'number') styles.set(STYLE_KEY.paddingLeft, { value: m.leading, unit: UNIT_POINT });
        } else {
          styles.set(STYLE_KEY.paddingTop, { value: 16, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingRight, { value: 16, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingBottom, { value: 16, unit: UNIT_POINT });
          styles.set(STYLE_KEY.paddingLeft, { value: 16, unit: UNIT_POINT });
        }
      } else if (mt === 'background') {
        const bg = parseSwiftColor(m.color);
        if (bg !== null) styles.set(STYLE_KEY.backgroundColor, { value: bg, unit: UNIT_POINT });
        const rad = parseSwiftShapeRadius(m.shape);
        if (rad !== null) styles.set(STYLE_KEY.borderRadius, { value: rad, unit: UNIT_POINT });
      } else if (mt === 'foregroundStyle') {
        const fg = parseSwiftColor(m.color);
        if (fg !== null) {
          styles.set(STYLE_KEY.color, { value: fg, unit: UNIT_POINT });
          explicitFgColor = fg;
        }
      } else if (mt === 'font') {
        if (m.textStyle && SWIFT_TEXT_STYLE_MAP[m.textStyle]) {
          const ts = SWIFT_TEXT_STYLE_MAP[m.textStyle];
          if (ts.fontSize !== undefined) {
            styles.set(STYLE_KEY.fontSize, { value: ts.fontSize, unit: UNIT_POINT });
            explicitFontSize = ts.fontSize;
          }
          if (ts.fontWeight !== undefined) {
            styles.set(STYLE_KEY.fontWeight, { value: ts.fontWeight, unit: UNIT_POINT });
            explicitFontWeight = ts.fontWeight;
          }
        }
        if (typeof m.size === 'number') {
          styles.set(STYLE_KEY.fontSize, { value: m.size, unit: UNIT_POINT });
          explicitFontSize = m.size;
        }
        if (m.weight !== undefined) {
          const w = typeof m.weight === 'number' ? m.weight : SWIFT_WEIGHT_MAP[m.weight];
          if (w !== undefined) {
            styles.set(STYLE_KEY.fontWeight, { value: w, unit: UNIT_POINT });
            explicitFontWeight = w;
          }
        }
        if (typeof m.lineHeight === 'number') {
          styles.set(STYLE_KEY.lineHeight, { value: m.lineHeight, unit: UNIT_POINT });
        }
      } else if (mt === 'bold') {
        styles.set(STYLE_KEY.fontWeight, { value: 700, unit: UNIT_POINT });
        explicitFontWeight = 700;
      } else if (mt === 'italic') {
        styles.set(STYLE_KEY.fontStyle, { value: 1, unit: UNIT_POINT });
      } else if (mt === 'lineHeight') {
        if (typeof m.height === 'number') styles.set(STYLE_KEY.lineHeight, { value: m.height, unit: UNIT_POINT });
      } else if (mt === 'kerning') {
        if (typeof m.value === 'number') styles.set(STYLE_KEY.letterSpacing, { value: m.value, unit: UNIT_POINT });
      } else if (mt === 'lineLimit') {
        const lim = m.value !== undefined ? m.value : m.limit;
        if (typeof lim === 'number' && lim > 0) styles.set(STYLE_KEY.numberOfLines, { value: lim, unit: UNIT_POINT });
      } else if (mt === 'multilineTextAlignment') {
        const code = SWIFT_TEXT_ALIGN_MAP[m.alignment];
        if (code !== undefined) styles.set(STYLE_KEY.textAlign, { value: code, unit: UNIT_POINT });
      } else if (mt === 'cornerRadius') {
        if (typeof m.radius === 'number') styles.set(STYLE_KEY.borderRadius, { value: m.radius, unit: UNIT_POINT });
      } else if (mt === 'clipShape') {
        const rad = parseSwiftShapeRadius(m.shape);
        if (rad !== null) styles.set(STYLE_KEY.borderRadius, { value: rad, unit: UNIT_POINT });
        styles.set(STYLE_KEY.overflow, { value: 1, unit: UNIT_POINT });
      } else if (mt === 'opacity') {
        const op = m.value !== undefined ? m.value : m.opacity;
        if (typeof op === 'number') {
          styles.set(STYLE_KEY.opacity, { value: op, unit: UNIT_POINT });
          explicitOpacity = true;
        }
      } else if (mt === 'disabled') {
        isDisabled = m.value !== undefined ? Boolean(m.value) : m.disabled !== undefined ? Boolean(m.disabled) : true;
      } else if (mt === 'tag') {
        rec.swiftTag = m.value;
      } else if (mt === 'buttonStyle') {
        buttonVariant = m.style;
      } else if (mt === 'labelsHidden') {
        hasLabelsHidden = true;
      } else if (mt === 'accessibilityIdentifier' && m.value != null && typeof bn.attr === 'function') {
        bn.attr(rec.handle, 'testID', String(m.value));
      } else if (mt === 'accessibilityLabel' && m.value != null && typeof bn.attr === 'function') {
        bn.attr(rec.handle, 'aria-label', String(m.value));
      }
    }
  }

  // Element-specific layout & control behavior
  if (type === 'swiftui-host' || type === 'swiftui-vstack') {
    styles.set(STYLE_KEY.display, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.flexDirection, { value: 1, unit: UNIT_POINT });
    if (typeof props.spacing === 'number') styles.set(STYLE_KEY.gap, { value: props.spacing, unit: UNIT_POINT });
    if (props.alignment === 'center') styles.set(STYLE_KEY.alignItems, { value: 3, unit: UNIT_POINT });
    else if (props.alignment === 'trailing') styles.set(STYLE_KEY.alignItems, { value: 2, unit: UNIT_POINT });
  } else if (type === 'swiftui-hstack') {
    styles.set(STYLE_KEY.display, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.flexDirection, { value: 0, unit: UNIT_POINT });
    if (typeof props.spacing === 'number') styles.set(STYLE_KEY.gap, { value: props.spacing, unit: UNIT_POINT });
    if (props.alignment === 'center') styles.set(STYLE_KEY.alignItems, { value: 3, unit: UNIT_POINT });
    else if (props.alignment === 'bottom') styles.set(STYLE_KEY.alignItems, { value: 2, unit: UNIT_POINT });
  } else if (type === 'swiftui-spacer') {
    if (props.minLength === 0) styles.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
    else if (typeof props.minLength === 'number') {
      if (!styles.has(STYLE_KEY.width)) styles.set(STYLE_KEY.width, { value: props.minLength, unit: UNIT_POINT });
      if (!styles.has(STYLE_KEY.height)) styles.set(STYLE_KEY.height, { value: props.minLength, unit: UNIT_POINT });
    }
  } else if (type === 'swiftui-button') {
    bn.attr?.(rec.handle, 'role', 'button');
    const variant = buttonVariant || props.variant || 'borderedProminent';
    const isBordered = variant === 'bordered' || variant === 'outlined';
    const isPlain = variant === 'plain' || variant === 'borderless' || variant === 'text';

    styles.set(STYLE_KEY.display, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.flexDirection, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.alignItems, { value: 3, unit: UNIT_POINT });
    styles.set(STYLE_KEY.justifyContent, { value: 2, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.paddingTop)) styles.set(STYLE_KEY.paddingTop, { value: 10, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.paddingBottom)) styles.set(STYLE_KEY.paddingBottom, { value: 10, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.paddingLeft)) styles.set(STYLE_KEY.paddingLeft, { value: 16, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.paddingRight)) styles.set(STYLE_KEY.paddingRight, { value: 16, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.borderRadius)) styles.set(STYLE_KEY.borderRadius, { value: 10, unit: UNIT_POINT });

    let labelColor = 0xffffffff;
    if (isBordered) {
      if (!styles.has(STYLE_KEY.backgroundColor))
        styles.set(STYLE_KEY.backgroundColor, { value: 0x00000000, unit: UNIT_POINT });
      styles.set(STYLE_KEY.borderWidth, { value: 1, unit: UNIT_POINT });
      styles.set(STYLE_KEY.borderStyle, { value: 0, unit: UNIT_POINT }); // solid
      styles.set(STYLE_KEY.borderColor, { value: 0xff007aff, unit: UNIT_POINT });
      labelColor = 0xff007aff;
    } else if (isPlain) {
      if (!styles.has(STYLE_KEY.backgroundColor))
        styles.set(STYLE_KEY.backgroundColor, { value: 0x00000000, unit: UNIT_POINT });
      styles.set(STYLE_KEY.borderWidth, { value: 0, unit: UNIT_POINT });
      labelColor = 0xff007aff;
    } else {
      if (!styles.has(STYLE_KEY.backgroundColor))
        styles.set(STYLE_KEY.backgroundColor, { value: 0xff007aff, unit: UNIT_POINT });
      labelColor = 0xffffffff;
    }
    if (explicitFgColor !== null) labelColor = explicitFgColor;
    if (isDisabled && !explicitOpacity) {
      styles.set(STYLE_KEY.opacity, { value: 0.45, unit: UNIT_POINT });
    }

    // Create/maintain child TAG_ID.Text node for props.label inside the interactive View
    if (props.label != null && String(props.label).length > 0) {
      if (!rec.buttonLabelHandle) {
        const claimed = adoption?.tryClaim(rec.handle, TAG_ID.Text);
        if (claimed) {
          rec.buttonLabelHandle = claimed;
        } else {
          rec.buttonLabelHandle = bn.create(TAG_ID.Text);
          bn.insert(rec.handle, rec.buttonLabelHandle, adoption?.nextUnclaimedHandle(rec.handle));
        }
      }
      const labelText = String(props.label);
      adoption?.recordText?.(rec.buttonLabelHandle, labelText);
      bn.text(rec.buttonLabelHandle, labelText);
      bn.style(rec.buttonLabelHandle, STYLE_KEY.color, labelColor, UNIT_POINT);
      bn.style(rec.buttonLabelHandle, STYLE_KEY.textAlign, 1, UNIT_POINT);
      bn.style(rec.buttonLabelHandle, STYLE_KEY.fontSize, explicitFontSize ?? 16, UNIT_POINT);
      bn.style(rec.buttonLabelHandle, STYLE_KEY.fontWeight, explicitFontWeight ?? 600, UNIT_POINT);
    } else if (rec.buttonLabelHandle) {
      bn.remove(rec.handle, rec.buttonLabelHandle);
      rec.buttonLabelHandle = null;
    }
  } else if (type === 'swiftui-toggle') {
    // Horizontal flex row: label text on left, native TAG_ID.Switch control on right
    styles.set(STYLE_KEY.display, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.flexDirection, { value: 0, unit: UNIT_POINT });
    styles.set(STYLE_KEY.justifyContent, { value: 3, unit: UNIT_POINT }); // space-between
    styles.set(STYLE_KEY.alignItems, { value: 3, unit: UNIT_POINT }); // center
    styles.set(STYLE_KEY.gap, { value: 12, unit: UNIT_POINT });
    if (!styles.has(STYLE_KEY.alignSelf)) {
      styles.set(STYLE_KEY.alignSelf, { value: 1, unit: UNIT_POINT }); // stretch across VStack
    }

    // Claim/create label Text first, then Switch second, matching baked child order [Text, Switch]
    const labelStr = props.label != null ? String(props.label) : '';
    if (!hasLabelsHidden && labelStr.length > 0) {
      if (!rec.toggleLabelHandle) {
        const claimedLabel = adoption?.tryClaim(rec.handle, TAG_ID.Text);
        if (claimedLabel) {
          rec.toggleLabelHandle = claimedLabel;
        } else {
          rec.toggleLabelHandle = bn.create(TAG_ID.Text);
          bn.insert(
            rec.handle,
            rec.toggleLabelHandle,
            rec.toggleSwitchHandle ?? adoption?.nextUnclaimedHandle(rec.handle),
          );
        }
      }
      adoption?.recordText?.(rec.toggleLabelHandle, labelStr);
      bn.text(rec.toggleLabelHandle, labelStr);
      bn.style(rec.toggleLabelHandle, STYLE_KEY.fontSize, explicitFontSize ?? 16, UNIT_POINT);
      bn.style(rec.toggleLabelHandle, STYLE_KEY.flexShrink, 1, UNIT_POINT);
      if (explicitFgColor !== null) bn.style(rec.toggleLabelHandle, STYLE_KEY.color, explicitFgColor, UNIT_POINT);
    } else if (rec.toggleLabelHandle) {
      bn.remove(rec.handle, rec.toggleLabelHandle);
      rec.toggleLabelHandle = null;
    }

    if (!rec.toggleSwitchHandle) {
      const claimedSwitch = adoption?.tryClaim(rec.handle, TAG_ID.Switch);
      bindToggle(rec, claimedSwitch || bn.create(TAG_ID.Switch));
      if (!claimedSwitch) bn.insert(rec.handle, rec.toggleSwitchHandle, adoption?.nextUnclaimedHandle(rec.handle));
    }

    if (typeof bn.attr === 'function') {
      bn.attr(rec.toggleSwitchHandle, 'checked', props.isOn ? 'true' : 'false');
      bn.attr(rec.toggleSwitchHandle, 'disabled', isDisabled ? 'true' : null);
      if (labelStr) bn.attr(rec.toggleSwitchHandle, 'aria-label', labelStr);
    }
    if (rec.handlerMask) bn.handlers(rec.toggleSwitchHandle, rec.handlerMask);
  } else if (type === 'swiftui-slider') {
    applyInputPropsPayload(bn, rec, props, isInitial);
  } else if (type === 'swiftui-textfield' || type === 'swiftui-securefield') {
    if (typeof bn.attr === 'function') {
      if (props.text !== undefined) bn.attr(rec.handle, 'value', String(props.text));
      if (props.placeholder !== undefined) bn.attr(rec.handle, 'placeholder', String(props.placeholder));
      if (type === 'swiftui-securefield') bn.attr(rec.handle, 'secureTextEntry', 'true');
    }
    applyInputPropsPayload(bn, rec, props, isInitial);
  } else if (type === 'swiftui-picker') {
    if (props.selection !== undefined && typeof bn.attr === 'function') {
      bn.attr(rec.handle, 'value', String(props.selection));
    }
  } else if (type === 'swiftui-contextmenuitems' || type === 'swiftui-contextmenupreview') {
    // Non-native SwiftUI fallback (e.g. macOS GPUI) renders only the trigger inline.
    styles.set(STYLE_KEY.display, { value: 3, unit: UNIT_POINT });
  }

  // Forward disabled attribute on non-toggle SwiftUI controls
  if (type !== 'swiftui-toggle' && typeof bn.attr === 'function') {
    if (isDisabled) {
      bn.attr(rec.handle, 'disabled', 'true');
      rec.swiftDisabled = true;
    } else if (rec.swiftDisabled) {
      bn.attr(rec.handle, 'disabled', null);
      rec.swiftDisabled = false;
    }
  }

  for (const [k, e] of styles) {
    bn.style(rec.handle, k, e.value, e.unit);
  }
  if (prevStyleMap) {
    for (const k of prevStyleMap.keys()) {
      if (!styles.has(k)) bn.style(rec.handle, k, 0, UNIT_UNSET);
    }
  }
  return styles;
}

export function dispatchSwiftUiEvent(host, suiTarget, parsedPayload, root, elementFn, externalRefListenerRunner) {
  if (host?.type !== 'swiftui-host' || (suiTarget.subtreeRoot || suiTarget) !== host) return 0;
  const evName = String(parsedPayload?.event || '').toLowerCase();
  if (!evName) return 0;
  const evPayload =
    parsedPayload && typeof parsedPayload.payload === 'object' && parsedPayload.payload !== null
      ? parsedPayload.payload
      : {};
  const matchTypes = [evName];
  if (evName === 'click') matchTypes.push('press');
  else if (evName === 'press') matchTypes.push('click');
  else if (evName === 'focus') matchTypes.push('focusin');
  else if (evName === 'blur') matchTypes.push('focusout');
  const targetEl = elementFn(suiTarget.id);
  let stopped = false;
  let immediate = false;
  let prevented = false;
  let handledSui = false;
  const event = {
    ...evPayload,
    type: evName === 'press' ? 'click' : evName,
    target: targetEl,
    currentTarget: targetEl,
    eventPhase: 2,
    timeStamp: Date.now(),
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      immediate = true;
      event.__immediate = true;
    },
    persist() {},
    nativeEvent: null,
  };
  event.nativeEvent = event;
  const runSwiftUi = () => {
    const fired = new Set();
    if (suiTarget.listeners) {
      for (let t = 0; t < matchTypes.length; t++) {
        const set = suiTarget.listeners.get(matchTypes[t]);
        if (!set) continue;
        for (const lid of [...set]) {
          if (immediate) break;
          if (fired.has(lid)) continue;
          fired.add(lid);
          handledSui = true;
          root.dispatchEvent(lid, event);
        }
      }
    }
    if (suiTarget.refListeners && !immediate) {
      for (let t = 0; t < matchTypes.length; t++) {
        const set = suiTarget.refListeners.get(matchTypes[t]);
        if (!set) continue;
        for (const fn of [...set]) {
          if (immediate) break;
          handledSui = true;
          if (typeof fn === 'function') fn.call(targetEl, event);
          else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
        }
      }
    }
    if (externalRefListenerRunner && !immediate) {
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        if (suiTarget.refListenerKeys?.has(matchTypes[t])) handledSui = true;
        externalRefListenerRunner(suiTarget.id, matchTypes[t], event);
      }
    }
  };
  try {
    if (root?.eventScope) root.eventScope('discrete', runSwiftUi);
    else runSwiftUi();
  } finally {
    event.currentTarget = null;
    event.eventPhase = 0;
  }
  return (handledSui ? 1 : 0) | (prevented ? 2 : 0);
}

function serializeSwiftUiProps(props) {
  const out = {};
  if (!props) return out;
  for (const k in props) {
    if (k === 'style' || k === 'class' || k === 'className' || k === 'children' || k === 'key' || k === 'ref') {
      continue;
    }
    const v = props[k];
    if (v === undefined || v === null || typeof v === 'function' || typeof v === 'symbol') continue;
    out[k] = v;
  }
  return out;
}

function isExplicitFixedDim(entry) {
  return entry != null && entry.unit !== UNIT_AUTO && entry.unit !== UNIT_PERCENT && entry.unit !== UNIT_UNSET;
}

function serializeSwiftUiNode(rec) {
  const kind = rec.type.startsWith('swiftui-') ? rec.type.slice(8) : rec.type;
  const props = serializeSwiftUiProps(rec.props);
  if (kind === 'bakeview') {
    const contentChild = rec.children.length === 1 && rec.children[0].type !== '#text' ? rec.children[0] : null;
    if (
      isExplicitFixedDim(rec.styleMap?.get(STYLE_KEY.width)) ||
      isExplicitFixedDim(contentChild?.styleMap?.get(STYLE_KEY.width))
    ) {
      props.hasExplicitWidth = true;
    }
    return { id: rec.id, kind, props, text: '', children: [] };
  }
  let text = '';
  const children = [];
  for (let i = 0; i < rec.children.length; i++) {
    const child = rec.children[i];
    if (child.destroyed || child.hiddenState) continue;
    if (child.type === '#text') {
      text += child.textValue || '';
    } else {
      children.push(serializeSwiftUiNode(child));
    }
  }
  if (kind === 'host') text = '';
  return { id: rec.id, kind, props, text, children };
}

export function flushDirtySwiftUis(bn, dirtySwiftUis) {
  if (dirtySwiftUis.size === 0) return;
  for (const suiRec of dirtySwiftUis) {
    if (!suiRec.handle || suiRec.destroyed) continue;
    const tree = serializeSwiftUiNode(suiRec);
    const json = JSON.stringify(tree);
    if (json !== suiRec.lastSwiftUiPayload) {
      bn.customPayload(suiRec.handle, json);
      suiRec.lastSwiftUiPayload = json;
    }
  }
  dirtySwiftUis.clear();
}
