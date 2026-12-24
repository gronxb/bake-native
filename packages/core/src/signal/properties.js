// Translate renderer props and style updates into native operations for one Signal session.
import { parseKeyboardBinding } from '../keyboard-frame.js';
import { getStyleOverlay } from '../direct-style.js';
import {
  TAG_ID,
  CUSTOM_TYPE,
  CUSTOM_VIEW_POINTS,
  STYLE_KEY,
  UNIT_AUTO,
  UNIT_POINT,
  UNIT_UNSET,
  encodeExtraInlineCss,
  encodePropsStyles,
} from './style-keys.js';
import { encodeColorEntry } from './style-color.js';
import { applyInputPropsPayload } from './input-props.js';
import { parseCssInlineString } from './style-values.js';
import { parseCssStyleObject } from './svg.js';
import { noticeSvgText } from './svg-text-notice.js';
import { applySwiftUiProps, extractSwiftTag } from './swift-ui.js';

function parseInlineStyleText(raw) {
  if (raw.includes('/*') || raw.includes('(') || raw.includes('"') || raw.includes("'")) {
    return parseCssStyleObject(raw);
  }
  return parseCssInlineString(raw);
}

function assignStyleOrder(out, src) {
  const keys = Object.keys(src);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = src[k];
    if (v !== undefined) {
      if (k in out) delete out[k];
      out[k] = v;
    }
  }
}

function flattenInlineStyle(input, out) {
  if (!input) return;
  if (typeof input === 'string') {
    assignStyleOrder(out, parseInlineStyleText(input));
  } else if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) flattenInlineStyle(input[i], out);
  } else if (typeof input === 'object') {
    assignStyleOrder(out, input);
  }
}

const PASSTHROUGH_ATTRS = new Set([
  'id',
  // Explicit control associations for labels.
  'htmlFor',
  'for',
  'hidden',
  'role',
  'tabIndex',
  'tabindex',
  'type',
  'value',
  'defaultValue',
  'placeholder',
  'rows',
  'disabled',
  'checked',
  'defaultChecked',
  'readOnly',
  'maxLength',
  'secureTextEntry',
  'keyboardType',
  'returnKeyType',
  'inputMode',
  'inputmode',
  'enterKeyHint',
  'enterkeyhint',
  'autoComplete',
  'autocomplete',
  'autoCapitalize',
  'autocapitalize',
  'autoCorrect',
  'autocorrect',
  'spellCheck',
  'spellcheck',
  'accessibilityRole',
  'accessibilityLabel',
  'accessibilityHint',
  'testID',
  'data-testid',
  'aria-label',
  'aria-hidden',
  'aria-disabled',
  'aria-checked',
  'aria-expanded',
  'aria-selected',
  'aria-pressed',
  'aria-modal',
  'href',
  'name',
  'min',
  'max',
  'step',
  'open',
  'dir',
  'data-bake-virtual',
  'data-bake-slot',
  'data-bake-recycle',
  'data-bake-row-change',
  'data-bake-list-prepend',
  'data-bake-scroll-index',
  'data-state',
  'data-side',
  'data-align',
  'data-orientation',
  'src',
  'alt',
  'poster',
  'muted',
  'loop',
  'autoplay',
  'controls',
  'playsInline',
]);

const mapPairDiffCache = new WeakMap(); // prevMap -> WeakMap<nextMap, flatTriples[]>
export const SIMPLE_STYLE_TAGS = new Set(['bake-container', 'bake-text', 'View', 'Text']);
const FAST_COLOR_OVERLAY_KEYS = Object.assign(Object.create(null), {
  backgroundColor: STYLE_KEY.backgroundColor,
  color: STYLE_KEY.color,
  borderColor: STYLE_KEY.borderColor,
});
export const SPECIAL_PROP_KINDS = new Set([
  TAG_ID.Custom,
  TAG_ID.Image,
  TAG_ID.TextInput,
  TAG_ID.Slider,
  TAG_ID.Modal,
  TAG_ID.Svg,
]);
const STYLE_ONLY_PROPS = { style: null };

function isDataOrAriaAttr(k) {
  const c0 = k.charCodeAt(0);
  return (c0 === 100 && k.startsWith('data-')) || (c0 === 97 && k.startsWith('aria-'));
}

function writeSingleAttr(bn, h, rec, prevAttrs, attrName, rawVal) {
  const s =
    attrName === 'open' && rec.isSheet && rawVal === true
      ? ''
      : rawVal === true
        ? 'true'
        : rawVal === false
          ? 'false'
          : String(rawVal);
  const map = rec.attrs || (rec.attrs = new Map());
  const prev = prevAttrs !== null ? prevAttrs.get(attrName) : undefined;
  if (prev !== s) {
    if (attrName === 'data-bake-ime' && bn.bindKeyboard) {
      const [kind, offset, closed] = parseKeyboardBinding(s);
      bn.bindKeyboard(h, kind, offset, closed);
    } else bn.attr(h, attrName, s);
    map.set(attrName, s);
  }
  return prev !== undefined ? 1 : 0;
}

// Other nodes have a `size` of their own (a spinner's, a custom view's), which is no attribute.
function isInputSize(rec, k) {
  return k === 'size' && rec.kind === TAG_ID.TextInput;
}

function removeStaleAttrs(bn, h, rec, props, prevAttrs, isSvgRoot) {
  const bag = props['data-bake-attrs'];
  const hasBag = bag !== null && bag !== undefined && typeof bag === 'object';
  for (const k of prevAttrs.keys()) {
    if (k === 'checked' && rec.kind === TAG_ID.Switch && props.value != null) continue;
    let keep = false;
    const dataOrAria = isDataOrAriaAttr(k);
    if (Object.hasOwn(props, k)) {
      const v = props[k];
      const eligible = isSvgRoot
        ? k === 'preserveAspectRatio' || k === 'width' || k === 'height' || PASSTHROUGH_ATTRS.has(k) || dataOrAria
        : ((k === 'width' || k === 'height') &&
            (rec.customTypeId === CUSTOM_TYPE.Canvas || rec.kind === TAG_ID.Image)) ||
          PASSTHROUGH_ATTRS.has(k) ||
          isInputSize(rec, k) ||
          dataOrAria;
      keep = eligible && v !== undefined && v !== null && (dataOrAria || v !== false);
    }
    if (!keep && hasBag && dataOrAria && Object.hasOwn(bag, k)) {
      const bv = bag[k];
      keep = bv !== undefined && bv !== null;
    }
    if (!keep) {
      if (k === 'data-bake-ime' && bn.bindKeyboard) bn.bindKeyboard(h, 0, 0, 0);
      else bn.attr(h, k, null);
      prevAttrs.delete(k);
    }
  }
}

export function resolveImageUrl(props) {
  if (!props) return null;
  if (typeof props.src === 'string') return props.src;
  if (typeof props.source === 'string') return props.source;
  if (props.source && typeof props.source === 'object' && typeof props.source.uri === 'string') {
    return props.source.uri;
  }
  return null;
}

export function collectText(rec) {
  if (rec.type === '#text') return rec.textValue || '';
  let s = '';
  for (let i = 0; i < rec.children.length; i++) {
    s += collectText(rec.children[i]);
  }
  return s;
}

// A node entering a serialized subtree loses its native view. A future view must
// receive all its properties even when the renderer keeps the same props object.
export function resetHandleProps(rec) {
  rec.styleMap = null;
  rec.styleMapShared = false;
  rec.attrs = null;
  rec.lastViewBox = null;
  rec.lastClass = '';
  rec.lastExtraStyle = '';
  rec.lastCustomPayload = undefined;
  rec.lastSwiftUiPayload = undefined;
  rec.lastInlineText = undefined;
  rec.lastInputPayload = '';
  rec.multiline = false;
  rec.lastImageSrc = null;
  rec.lastChartPts = null;
  rec.lastLayout = null;
  rec.lastParentLayout = null;
  rec.scrollLeft = 0;
  rec.scrollTop = 0;
  rec.buttonLabelHandle = null;
  rec.toggleLabelHandle = null;
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

/** `onModalOpen(rec, open)`: a `<bake-modal>` opened or closed (its close-request entry). */
export function createPropertyWriter(bn, bindToggle, subtrees, onModalOpen = null, activeHandle) {
  const dirtySelects = new Set();
  const stylePropsBox = {
    style: null,
    numberOfLines: undefined,
    lineColor: undefined,
    resizeMode: undefined,
    listItemCount: undefined,
    listItemHeight: undefined,
    listHorizontal: undefined,
    listFlags: undefined,
  };
  const styleMeta = { mayHaveExtra: false, checked: undefined };

  function collectPickerOptions(children, options) {
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      if (c.kind === TAG_ID.Text && c.type !== '#text') {
        const label =
          collectText(c) ||
          (c.props?.label != null ? String(c.props.label) : c.props?.text != null ? String(c.props.text) : '');
        const tagVal = extractSwiftTag(c);
        const value =
          tagVal !== undefined ? tagVal : c.props?.value !== undefined ? c.props.value : c.props?.['data-value'];
        options.push({ value: value !== undefined ? String(value) : label, label });
      } else if (c.children && c.children.length > 0) {
        collectPickerOptions(c.children, options);
      }
    }
  }

  function flushDirtySelects() {
    if (dirtySelects.size === 0) return;
    for (const selRec of dirtySelects) {
      if (!selRec.handle || selRec.destroyed) continue;
      const options = [];
      collectPickerOptions(selRec.children, options);
      const rawValue = selRec.props?.value ?? selRec.props?.selection ?? options[0]?.value ?? '';
      if (selRec.type === 'swiftui-picker') {
        let appearance = selRec.props?.appearance;
        if (!appearance && Array.isArray(selRec.props?.modifiers)) {
          for (let i = 0; i < selRec.props.modifiers.length; i++) {
            const m = selRec.props.modifiers[i];
            if (m && (m.$type === 'pickerStyle' || m.type === 'pickerStyle') && m.style) {
              appearance = m.style;
              break;
            }
          }
        }
        bn.customPayload(
          selRec.handle,
          JSON.stringify({ options, value: String(rawValue), appearance: appearance || 'menu' }),
        );
      } else {
        bn.customPayload(selRec.handle, JSON.stringify({ options, value: String(rawValue) }));
      }
    }
    dirtySelects.clear();
  }

  function applyStyleMapDiff(h, rec, nextMap, cacheablePair = false) {
    const prevMap = rec.styleMap;
    if (prevMap === nextMap) return;
    if (cacheablePair && prevMap && nextMap && rec.styleMapShared) {
      let byNext = mapPairDiffCache.get(prevMap);
      let diff = byNext?.get(nextMap);
      if (diff === undefined) {
        diff = [];
        for (const key of prevMap.keys()) {
          if (!nextMap.has(key)) diff.push(key, 0, UNIT_UNSET);
        }
        for (const [key, entry] of nextMap) {
          const prev = prevMap.get(key);
          if (!prev || prev.value !== entry.value || prev.unit !== entry.unit) {
            diff.push(key, entry.value, entry.unit);
          }
        }
        if (byNext === undefined) mapPairDiffCache.set(prevMap, (byNext = new WeakMap()));
        byNext.set(nextMap, diff);
      }
      for (let i = 0; i < diff.length; i += 3) {
        bn.style(h, diff[i], diff[i + 1], diff[i + 2]);
      }
      rec.styleMap = nextMap.size > 0 ? nextMap : null;
      return;
    }
    if (prevMap) {
      for (const key of prevMap.keys()) {
        if (!nextMap || !nextMap.has(key)) bn.style(h, key, 0, UNIT_UNSET);
      }
    }
    if (nextMap) {
      for (const [key, entry] of nextMap) {
        const prev = prevMap ? prevMap.get(key) : undefined;
        if (!prev || prev.value !== entry.value || prev.unit !== entry.unit) {
          bn.style(h, key, entry.value, entry.unit);
        }
      }
    }
    rec.styleMap = nextMap && nextMap.size > 0 ? nextMap : null;
    rec.styleMapShared = cacheablePair;
  }

  function tryApplyOverlayFast(h, rec, rawStyle, overlay) {
    if (
      rec.lastStyleBase !== overlay.base ||
      rec.lastOverlayKey !== overlay.key ||
      rec.lastExtraStyle ||
      !rec.styleMap ||
      rec.styleMapShared
    ) {
      return false;
    }
    if (overlay.val === rec.lastOverlayVal) {
      rec.lastStyleRef = rawStyle;
      return true;
    }
    const colorKeyId = FAST_COLOR_OVERLAY_KEYS[overlay.key];
    if (colorKeyId !== undefined) {
      const entry = encodeColorEntry(overlay.val, UNIT_POINT, UNIT_AUTO);
      if (entry === null) return false;
      rec.lastStyleRef = rawStyle;
      rec.lastOverlayVal = overlay.val;
      const prev = rec.styleMap.get(colorKeyId);
      if (!prev || prev.value !== entry.value || prev.unit !== entry.unit) {
        bn.style(h, colorKeyId, entry.value, entry.unit);
        if (prev) {
          prev.value = entry.value;
          prev.unit = entry.unit;
        } else rec.styleMap.set(colorKeyId, entry);
      }
      return true;
    }
    if (overlay.key === 'opacity' && typeof overlay.val === 'number' && Number.isFinite(overlay.val)) {
      const v = overlay.val;
      rec.lastStyleRef = rawStyle;
      rec.lastOverlayVal = v;
      const prev = rec.styleMap.get(STYLE_KEY.opacity);
      if (!prev || prev.value !== v || prev.unit !== UNIT_POINT) {
        bn.style(h, STYLE_KEY.opacity, v, UNIT_POINT);
        if (prev) {
          prev.value = v;
          prev.unit = UNIT_POINT;
        } else rec.styleMap.set(STYLE_KEY.opacity, { value: v, unit: UNIT_POINT });
      }
      return true;
    }
    return false;
  }

  function applyProps(rec, props, isInitial, adoption) {
    rec.translationBinding = null;
    rec.props = props || {};
    const special = rec.isSpecialType;
    if (rec.subtreeRoot || special) subtrees.invalidate(rec);
    if (rec.parent?.customTypeId === CUSTOM_TYPE.Select) dirtySelects.add(rec.parent);
    const h = rec.handle;
    if (!h) return;

    // Class name
    const cls = props.className ?? props.class ?? '';
    const clsStr = typeof cls === 'string' ? cls : '';
    if (clsStr !== rec.lastClass) {
      bn.className(h, clsStr);
      rec.lastClass = clsStr;
    }

    if (special) {
      // Native Header / TabBar / Video / Select / Chart structured payloads
      if (rec.customTypeId === CUSTOM_TYPE.Header) {
        const payload = {
          title: props.title ?? '',
          subtitle: props.subtitle ?? null,
          largeTitle: !!props.largeTitle,
          transparent: !!props.transparent,
          blurEffect: props.blurEffect ?? null,
          backgroundColor: props.backgroundColor ?? null,
          tintColor: props.tintColor ?? null,
          titleColor: props.titleColor ?? null,
          shadowVisible: props.shadowVisible !== false,
          backTitle: props.backTitle ?? null,
          hidden: !!props.hidden,
          leftItems: props.leftItems ?? [],
          rightItems: props.rightItems ?? [],
        };
        bn.customPayload(h, JSON.stringify(payload));
      } else if (rec.customTypeId === CUSTOM_TYPE.TabBar) {
        const payload = {
          items: props.items ?? [],
          selected: props.selected ?? '',
          tintColor: props.tintColor ?? null,
          inactiveTintColor: props.inactiveTintColor ?? null,
          backgroundColor: props.backgroundColor ?? null,
          labeled: props.labeled !== false,
          hidden: !!props.hidden,
          minimizeBehavior: props.minimizeBehavior ?? null,
        };
        bn.customPayload(h, JSON.stringify(payload));
      } else if (rec.customTypeId === CUSTOM_TYPE.Video) {
        const payload = {
          src: props.src ?? '',
          poster: props.poster ?? '',
          muted: !!props.muted,
          loop: !!props.loop,
          autoplay: !!(props.autoplay || props.autoPlay),
          controls: props.controls !== false,
          playsInline: props.playsInline !== false,
        };
        bn.customPayload(h, JSON.stringify(payload));
      } else if (rec.customTypeId === CUSTOM_TYPE.Select) {
        dirtySelects.add(rec);
      } else if (rec.customTypeId === CUSTOM_TYPE.Chart && props.points != null && typeof bn.chart === 'function') {
        if (props.points !== rec.lastChartPts) {
          const pts =
            props.points instanceof Float32Array
              ? props.points
              : Array.isArray(props.points) || ArrayBuffer.isView(props.points)
                ? new Float32Array(props.points)
                : null;
          if (pts) {
            bn.chart(h, pts);
            rec.lastChartPts = props.points;
          }
        }
      }

      // Images
      if (rec.kind === TAG_ID.Image) {
        const imgSrc = resolveImageUrl(props);
        if (imgSrc !== null && imgSrc !== rec.lastImageSrc) {
          if (IS_DEV) noticeSvgText(rec, imgSrc);
          bn.image(h, imgSrc);
          rec.lastImageSrc = imgSrc;
        }
      }
    }

    // App-registered custom view payload (`customTypeId >= 100`)
    if (IS_DEV && rec.customTypeId >= 100 && props.points != null) {
      const { what, why, instead } = CUSTOM_VIEW_POINTS;
      throw new Error(`BakeNative fail-closed: ${what} is not supported: ${why}. Instead: ${instead}.`);
    }
    if (rec.customTypeId >= 100 && props.customPayload !== undefined && typeof bn.customPayload === 'function') {
      const payloadStr =
        typeof props.customPayload === 'string'
          ? props.customPayload
          : props.customPayload === null
            ? ''
            : JSON.stringify(props.customPayload);
      if (payloadStr !== rec.lastCustomPayload) {
        bn.customPayload(h, payloadStr);
        rec.lastCustomPayload = payloadStr;
      }
    }

    // SwiftUI Universal UI bridge (fallback layout on non-iOS platforms; iOS hosts native SwiftUI)
    if (special && rec.type.startsWith('swiftui-') && !subtrees.useNativeSwiftUi) {
      rec.styleMap = applySwiftUiProps(bn, rec, props, rec.styleMap, bindToggle, isInitial, adoption);
    } else {
      // Standard CSS / RN inline style
      const rawStyle = props.style;
      // Fast O(1) style skip when style reference & top-level style props are unchanged
      const sameStyleInputs =
        !isInitial &&
        rawStyle === rec.lastStyleRef &&
        props.numberOfLines === rec.lastNumLines &&
        props.lineColor === rec.lastLineColor &&
        props.resizeMode === rec.lastResizeMode &&
        props.listItemCount === rec.lastListCount &&
        props.listItemHeight === rec.lastListHeight &&
        props.listHorizontal === rec.lastListHoriz &&
        props.listFlags === rec.lastListFlags &&
        props.width === rec.lastAttrW &&
        props.height === rec.lastAttrH;
      if (!sameStyleInputs) {
        const onlyLineColorChanged =
          !isInitial &&
          rawStyle === rec.lastStyleRef &&
          rec.lastLineColor != null &&
          props.lineColor !== rec.lastLineColor &&
          props.lineColor != null &&
          props.numberOfLines === rec.lastNumLines &&
          props.resizeMode === rec.lastResizeMode &&
          props.listItemCount === rec.lastListCount &&
          props.listItemHeight === rec.lastListHeight &&
          props.listHorizontal === rec.lastListHoriz &&
          props.listFlags === rec.lastListFlags &&
          props.width === rec.lastAttrW &&
          props.height === rec.lastAttrH;
        const overlay = !isInitial && rawStyle && typeof rawStyle === 'object' ? getStyleOverlay(rawStyle) : undefined;
        const fastLineColor = onlyLineColorChanged ? encodeColorEntry(props.lineColor, UNIT_POINT, UNIT_AUTO) : null;
        if (fastLineColor !== null) {
          rec.lastLineColor = props.lineColor;
          bn.style(h, STYLE_KEY.lineColor, fastLineColor.value, fastLineColor.unit);
          if (rec.styleMap) {
            rec.styleMap.set(STYLE_KEY.lineColor, fastLineColor);
          }
        } else if (
          overlay &&
          props.numberOfLines === rec.lastNumLines &&
          props.lineColor === rec.lastLineColor &&
          props.resizeMode === rec.lastResizeMode &&
          props.listItemCount === rec.lastListCount &&
          props.listItemHeight === rec.lastListHeight &&
          props.listHorizontal === rec.lastListHoriz &&
          props.listFlags === rec.lastListFlags &&
          props.width === rec.lastAttrW &&
          props.height === rec.lastAttrH &&
          tryApplyOverlayFast(h, rec, rawStyle, overlay)
        ) {
          // Single-property overlay updated in place
        } else {
          rec.lastStyleRef = rawStyle;
          rec.lastNumLines = props.numberOfLines;
          rec.lastLineColor = props.lineColor;
          rec.lastResizeMode = props.resizeMode;
          rec.lastListCount = props.listItemCount;
          rec.lastListHeight = props.listItemHeight;
          rec.lastListHoriz = props.listHorizontal;
          rec.lastListFlags = props.listFlags;
          rec.lastAttrW = props.width;
          rec.lastAttrH = props.height;

          let styleObj = null;
          if (typeof rawStyle === 'string') {
            styleObj = parseInlineStyleText(rawStyle);
          } else if (rawStyle && typeof rawStyle === 'object') {
            if (Array.isArray(rawStyle)) {
              styleObj = {};
              flattenInlineStyle(rawStyle, styleObj);
            } else {
              styleObj = rawStyle;
            }
          }
          const hasStyleProps =
            styleObj !== null ||
            props.numberOfLines != null ||
            props.lineColor != null ||
            props.resizeMode != null ||
            props.listItemCount != null ||
            props.listItemHeight != null ||
            props.listHorizontal != null ||
            props.listFlags != null;
          let nextMap = null;
          let mayHaveExtra = false;
          if (hasStyleProps) {
            stylePropsBox.style = styleObj;
            stylePropsBox.numberOfLines = props.numberOfLines;
            stylePropsBox.lineColor = props.lineColor;
            stylePropsBox.resizeMode = props.resizeMode;
            stylePropsBox.listItemCount = props.listItemCount;
            stylePropsBox.listItemHeight = props.listItemHeight;
            stylePropsBox.listHorizontal = props.listHorizontal;
            stylePropsBox.listFlags = props.listFlags;
            styleMeta.mayHaveExtra = false;
            styleMeta.checked = rec.kind === TAG_ID.Svg ? false : undefined;
            nextMap = encodePropsStyles(stylePropsBox, styleMeta);
            stylePropsBox.style = null;
            mayHaveExtra = styleMeta.mayHaveExtra;
          }

          // Pass inline CSS functions (env/var/calc/max/min/clamp/anchor), gradient/url backgrounds,
          // custom properties, transitions & animations through the `style` attribute for bake-css
          const extraCss =
            styleObj && mayHaveExtra
              ? encodeExtraInlineCss(styleObj, rec.kind === TAG_ID.Svg ? { svg: true } : null)
              : '';
          if (extraCss !== (rec.lastExtraStyle || '')) {
            if (IS_DEV && extraCss && rec.kind !== TAG_ID.Svg && typeof bn.lintInlineStyle === 'function') {
              const lintErr = bn.lintInlineStyle(extraCss);
              if (lintErr) {
                throw new Error(`Invalid inline style \`${extraCss}\` on native targets: ${lintErr}`);
              }
            }
            if (typeof bn.attr === 'function') bn.attr(h, 'style', extraCss || null);
            rec.lastExtraStyle = extraCss;
          }
          const ov = styleObj ? getStyleOverlay(styleObj) : undefined;
          const isSharedMap =
            !ov &&
            props.numberOfLines == null &&
            props.lineColor == null &&
            props.resizeMode == null &&
            props.listItemCount == null &&
            props.listItemHeight == null &&
            props.listHorizontal == null &&
            props.listFlags == null &&
            styleObj != null &&
            Object.isFrozen(styleObj);
          applyStyleMapDiff(h, rec, nextMap, isSharedMap);
          if (ov && !extraCss) {
            rec.lastStyleBase = ov.base;
            rec.lastOverlayKey = ov.key;
            rec.lastOverlayVal = ov.val;
          } else {
            rec.lastStyleBase = null;
            rec.lastOverlayKey = '';
            rec.lastOverlayVal = undefined;
          }
        }
      }

      if (rec.kind === TAG_ID.Slider || rec.kind === TAG_ID.TextInput) {
        applyInputPropsPayload(bn, rec, props, isInitial);
      }
    }

    // Passthrough attributes (value, placeholder, checked, disabled, min/max/step, aria-*, data-*, viewBox, etc.)
    if (typeof bn.attr === 'function') {
      const isSvgRoot = rec.kind === TAG_ID.Svg;
      // Fast O(1) cached path for `<svg viewBox>`: avoids allocating `rec.attrs` Map on icon lists
      // and avoids Map lookups/diffing on animated SVG frames.
      if (isSvgRoot) {
        const rawVb = props.viewBox;
        const nextVb = rawVb === undefined || rawVb === null || rawVb === false ? null : String(rawVb);
        if (nextVb !== (rec.lastViewBox ?? null)) {
          bn.attr(h, 'viewBox', nextVb);
          rec.lastViewBox = nextVb;
        }
      }
      const prevAttrs = !isInitial && rec.attrs && rec.attrs.size > 0 ? rec.attrs : null;
      // Switch value owns checked, including an explicit false that overrides aria-checked.
      const switchValue = rec.kind === TAG_ID.Switch ? props.value : undefined;
      let seenExisting = 0;
      for (const k in props) {
        const v = props[k];
        if (v === undefined || v === null) continue;
        // Sent as HANDLER_BUTTON in the handler mask.
        if (k === 'data-bake-button') continue;
        if (
          k === 'style' ||
          k === 'children' ||
          k === 'className' ||
          k === 'class' ||
          (k === 'checked' && switchValue != null) ||
          k === 'points' ||
          k === 'lineColor' ||
          k === 'viewBox'
        )
          continue;
        const c0 = k.charCodeAt(0);
        if (c0 === 100 && k === 'data-bake-attrs') {
          if (typeof v === 'object') {
            for (const bk in v) {
              const bv = v[bk];
              if (bv === undefined || bv === null || Object.hasOwn(props, bk) || !isDataOrAriaAttr(bk)) continue;
              seenExisting += writeSingleAttr(bn, h, rec, prevAttrs, bk, bv);
            }
          }
          continue;
        }
        const dataOrAria = (c0 === 100 && k.startsWith('data-')) || (c0 === 97 && k.startsWith('aria-'));
        if (!dataOrAria) {
          if (v === false) continue;
          if (
            !PASSTHROUGH_ATTRS.has(k) &&
            !isInputSize(rec, k) &&
            !(isSvgRoot
              ? k === 'preserveAspectRatio' || k === 'width' || k === 'height'
              : (k === 'width' || k === 'height') &&
                (rec.customTypeId === CUSTOM_TYPE.Canvas || rec.kind === TAG_ID.Image))
          )
            continue;
        }
        seenExisting += writeSingleAttr(bn, h, rec, prevAttrs, k, v);
      }
      if (switchValue != null) {
        seenExisting += writeSingleAttr(bn, h, rec, prevAttrs, 'checked', Boolean(switchValue));
      }
      if (prevAttrs !== null && seenExisting < prevAttrs.size) {
        removeStaleAttrs(bn, h, rec, props, prevAttrs, isSvgRoot);
      }
    }

    if (special && rec.kind === TAG_ID.Modal && !rec.isSheet && Boolean(props.visible) !== rec.modalOpen) {
      rec.modalOpen = Boolean(props.visible);
      if (rec.modalOpen && typeof bn.showModal === 'function') bn.showModal(h, activeHandle?.());
      else if (!rec.modalOpen && typeof bn.hideOverlay === 'function') bn.hideOverlay(h);
      onModalOpen?.(rec, rec.modalOpen, props);
    } else if (rec.modalOpen) {
      onModalOpen?.(rec, true, props);
    }

    // Inline text prop (some compiled templates pass `text` directly)
    if (typeof props.text === 'string' && props.text !== rec.lastInlineText && rec.kind === TAG_ID.Text) {
      adoption?.recordText?.(h, props.text);
      bn.text(h, props.text);
      rec.lastInlineText = props.text;
    }
  }

  function applySimpleStyleDirect(rec, type, rawStyle) {
    if (!SIMPLE_STYLE_TAGS.has(type) || rawStyle == null || typeof rawStyle !== 'object') return 0;
    const h = rec?.handle;
    if (!h || rec.destroyed) return 0;
    if (
      rec.lastNumLines != null ||
      rec.lastLineColor != null ||
      rec.lastResizeMode != null ||
      rec.lastListCount != null ||
      rec.lastListHeight != null ||
      rec.lastListHoriz != null ||
      rec.lastAttrW != null ||
      rec.lastAttrH != null
    ) {
      return 0;
    }
    rec.translationBinding = null;
    if (rawStyle === rec.lastStyleRef) return 2;
    const overlay = getStyleOverlay(rawStyle);
    if (overlay && tryApplyOverlayFast(h, rec, rawStyle, overlay)) return 1;
    rec.lastStyleRef = rawStyle;
    let styleObj = rawStyle;
    if (Array.isArray(rawStyle)) {
      styleObj = {};
      flattenInlineStyle(rawStyle, styleObj);
    }
    STYLE_ONLY_PROPS.style = styleObj;
    const nextMap = encodePropsStyles(STYLE_ONLY_PROPS);
    STYLE_ONLY_PROPS.style = null;
    const extraCss = encodeExtraInlineCss(styleObj);
    if (extraCss !== (rec.lastExtraStyle || '')) {
      if (typeof bn.attr === 'function') bn.attr(h, 'style', extraCss || null);
      rec.lastExtraStyle = extraCss;
    }
    const isSharedMap = !overlay && styleObj === rawStyle && !Array.isArray(styleObj) && Object.isFrozen(styleObj);
    applyStyleMapDiff(h, rec, nextMap, isSharedMap);
    if (overlay && !extraCss) {
      rec.lastStyleBase = overlay.base;
      rec.lastOverlayKey = overlay.key;
      rec.lastOverlayVal = overlay.val;
    } else {
      rec.lastStyleBase = null;
      rec.lastOverlayKey = '';
      rec.lastOverlayVal = undefined;
    }
    return 1;
  }

  return {
    dirtySelects,
    flushDirtySelects,
    applyProps,
    applySimpleStyleDirect,
  };
}
