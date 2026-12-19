// Translate renderer props and style updates into native operations for one Signal session.
import { getStyleOverlay } from '../direct-style.js';
import { STYLE_KEY, UNIT_AUTO, UNIT_POINT, UNIT_UNSET, encodeExtraInlineCss, encodePropsStyles } from './style-keys.js';
import { encodeColorEntry } from './style-color.js';
import { applyInputPropsPayload } from './input-props.js';
import { normalizeTransformProp, parseCssInlineString } from './style-values.js';
import { parseCssStyleObject } from './svg.js';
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
  // <td colSpan> / <th colSpan>: bake-core's table layout spans the cell over columns (and
  // fails closed on rowSpan).
  'colSpan',
  'colspan',
  'rowSpan',
  'rowspan',
  // <label for> (React: htmlFor): bake-core names the labelable element it points at.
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
  'popover',
  'open',
  'dir',
  'data-bake-virtual',
  'data-bake-slot',
  'data-bake-recycle',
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
export const SIMPLE_STYLE_TAGS = new Set(['bake-container', 'bake-text', 'div', 'span', 'p']);
const FAST_COLOR_OVERLAY_KEYS = Object.assign(Object.create(null), {
  backgroundColor: STYLE_KEY.backgroundColor,
  color: STYLE_KEY.color,
  borderColor: STYLE_KEY.borderColor,
});
export const SPECIAL_PROP_TYPES = new Set([
  'bake-header',
  'NativeHeader',
  'bake-tabbar',
  'NativeTabBar',
  'video',
  'bake-view-video',
  'select',
  'Chart',
  'bake-chart',
  'Custom',
  'bake-custom',
  'img',
  'Image',
  'bake-image',
  'input',
  'textarea',
  'TextInput',
  'bake-textinput',
  'dialog',
  'Modal',
  'bake-modal',
  'option',
  'svg',
]);
const STYLE_ONLY_PROPS = { style: null };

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
  rec.lastClass = '';
  rec.lastExtraStyle = '';
  rec.lastCustomPayload = undefined;
  rec.lastSwiftUiPayload = undefined;
  rec.lastInlineText = undefined;
  rec.lastInputPayload = '';
  rec.lastImageSrc = null;
  rec.lastChartPts = null;
  rec.lastLayout = null;
  rec.buttonLabelHandle = null;
  rec.toggleLabelHandle = null;
}

/** `onModalOpen(rec, open)`: a `<bake-modal>` opened or closed (its close-request entry). */
export function createPropertyWriter(bn, bindToggle, subtrees, onModalOpen = null) {
  const dirtySelects = new Set();

  function collectPickerOptions(children, options) {
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      if (c.type === 'option') {
        const label = collectText(c) || (c.props?.label != null ? String(c.props.label) : '');
        const val = c.props?.value !== undefined ? String(c.props.value) : label;
        options.push({ value: val, label });
      } else if (c.type === 'swiftui-text') {
        const label =
          collectText(c) ||
          (c.props?.label != null ? String(c.props.label) : c.props?.text != null ? String(c.props.text) : '');
        const tagVal = extractSwiftTag(c);
        const val =
          tagVal !== undefined ? String(tagVal) : c.props?.value !== undefined ? String(c.props.value) : label;
        options.push({ value: val, label });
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

  // A <label> holding elements lays them out in a row, like the inline flow it has on the web, as
  // a rule of no specificity: the app's stylesheets and inline style win over it. Only a label
  // without a class gets it: a class lays the label out by the app's CSS alone (`.field {
  // display: flex; flex-direction: column }` stretches its children, as in Chromium, with no
  // centering or gap of this emulation mixed in).
  const MIXED_LABEL_ATTR = 'data-bake-mixed-label';
  const MIXED_LABEL_SHEET = `:where(label[${MIXED_LABEL_ATTR}]) { display: flex; flex-direction: row; align-items: center; gap: 6px; }`;
  let mixedLabelSheetAdded = false;

  function applyMixedLabelDefaults(rec) {
    if (rec.type !== 'label' || !rec.handle || rec.mixedLabelApplied) return;
    if (typeof bn.stylesheet === 'function' && typeof bn.attr === 'function') {
      if (!mixedLabelSheetAdded) {
        bn.stylesheet(MIXED_LABEL_SHEET, 'bake:mixed-label');
        mixedLabelSheetAdded = true;
      }
      rec.mixedLabelApplied = true;
      syncMixedLabelAttr(rec);
      return;
    }
    const sm = rec.styleMap;
    if (!sm || !sm.has(STYLE_KEY.display)) bn.style(rec.handle, STYLE_KEY.display, 0, UNIT_POINT);
    if (!sm || !sm.has(STYLE_KEY.flexDirection)) bn.style(rec.handle, STYLE_KEY.flexDirection, 0, UNIT_POINT);
    if (!sm || !sm.has(STYLE_KEY.alignItems)) bn.style(rec.handle, STYLE_KEY.alignItems, 3, UNIT_POINT);
    if (!sm || !sm.has(STYLE_KEY.gap)) bn.style(rec.handle, STYLE_KEY.gap, 6, UNIT_POINT);
    rec.mixedLabelApplied = true;
  }

  function syncMixedLabelAttr(rec) {
    if (!rec.mixedLabelApplied || !rec.handle || !mixedLabelSheetAdded) return;
    const on = !rec.lastClass;
    if (on === !!rec.mixedLabelAttr) return;
    bn.attr(rec.handle, MIXED_LABEL_ATTR, on ? '' : null);
    rec.mixedLabelAttr = on;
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
    if (overlay.key === 'opacity' && typeof overlay.val === 'number') {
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
    if (special && rec.type === 'option') {
      if (rec.parent?.type === 'select') dirtySelects.add(rec.parent);
      return;
    }
    const h = rec.handle;
    if (!h) return;

    // Class name
    const cls = props.className ?? props.class ?? '';
    const clsStr = typeof cls === 'string' ? cls : '';
    if (clsStr !== rec.lastClass) {
      bn.className(h, clsStr);
      rec.lastClass = clsStr;
      if (rec.mixedLabelApplied) syncMixedLabelAttr(rec);
    }

    if (special) {
      // Native Header / TabBar / Video / Select / Chart structured payloads
      if (rec.type === 'bake-header' || rec.type === 'NativeHeader') {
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
      } else if (rec.type === 'bake-tabbar' || rec.type === 'NativeTabBar') {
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
      } else if (rec.type === 'video' || rec.type === 'bake-view-video') {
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
      } else if (rec.type === 'select' || rec.type === 'swiftui-picker') {
        dirtySelects.add(rec);
      } else if (
        (rec.type === 'Chart' || rec.type === 'bake-chart' || rec.type === 'Custom' || rec.type === 'bake-custom') &&
        props.points != null &&
        typeof bn.chart === 'function'
      ) {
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
      if (rec.type === 'img' || rec.type === 'Image' || rec.type === 'bake-image') {
        const imgSrc = resolveImageUrl(props);
        if (imgSrc !== null && imgSrc !== rec.lastImageSrc) {
          bn.image(h, imgSrc);
          rec.lastImageSrc = imgSrc;
        }
      }
    }

    // App-registered custom view payload (`customTypeId >= 100`)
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
      if (rec.parent?.type === 'swiftui-picker') dirtySelects.add(rec.parent);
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
        if (onlyLineColorChanged) {
          rec.lastLineColor = props.lineColor;
          const entry = encodeColorEntry(props.lineColor, UNIT_POINT, UNIT_AUTO) ?? { value: 0, unit: UNIT_POINT };
          bn.style(h, STYLE_KEY.lineColor, entry.value, entry.unit);
          if (rec.styleMap) {
            rec.styleMap.set(STYLE_KEY.lineColor, entry);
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
          if (
            styleObj &&
            styleObj.transform &&
            typeof styleObj.transform === 'object' &&
            Array.isArray(styleObj.transform.$$bakeTransform)
          ) {
            styleObj = { ...styleObj, transform: normalizeTransformProp(styleObj.transform) };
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
          let nextMap = hasStyleProps
            ? encodePropsStyles({
                style: styleObj,
                numberOfLines: props.numberOfLines,
                lineColor: props.lineColor,
                resizeMode: props.resizeMode,
                listItemCount: props.listItemCount,
                listItemHeight: props.listItemHeight,
                listHorizontal: props.listHorizontal,
                listFlags: props.listFlags,
              })
            : null;

          // Pass inline CSS functions (env/var/calc/max/min/clamp/anchor), gradient/url backgrounds,
          // custom properties, transitions & animations through the `style` attribute for bake-css
          const extraCss = styleObj ? encodeExtraInlineCss(styleObj) : '';
          if (extraCss !== (rec.lastExtraStyle || '')) {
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

      // Forward input/textarea/TextInput attributes & JSON payload so iOS & Android hosts receive them
      if (
        special &&
        (rec.type === 'input' || rec.type === 'textarea' || rec.type === 'TextInput' || rec.type === 'bake-textinput')
      ) {
        applyInputPropsPayload(bn, rec, props, isInitial);
      }
    }

    // Passthrough attributes (value, placeholder, checked, disabled, min/max/step, aria-*, open, etc.)
    if (typeof bn.attr === 'function') {
      const prevAttrs = rec.attrs;
      const trackRemoval = !isInitial && prevAttrs && prevAttrs.size > 0;
      let nextKeys = null;
      for (const k in props) {
        if (
          k === 'style' ||
          k === 'children' ||
          k === 'className' ||
          k === 'class' ||
          k === 'points' ||
          k === 'lineColor'
        )
          continue;
        const isPresentationalDimAttr =
          (k === 'width' || k === 'height') &&
          (rec.type === 'canvas' ||
            rec.type === 'svg' ||
            rec.type === 'img' ||
            rec.type === 'Image' ||
            rec.type === 'bake-image');
        if (!isPresentationalDimAttr && !PASSTHROUGH_ATTRS.has(k) && !k.startsWith('aria-') && !k.startsWith('data-'))
          continue;
        const v = props[k];
        if (v === undefined || v === null || v === false) continue;
        const s = k === 'open' && rec.type === 'dialog' && v === true ? '' : v === true ? 'true' : String(v);
        if (trackRemoval) {
          if (!nextKeys) nextKeys = new Set();
          nextKeys.add(k);
        }
        const map = rec.attrs || (rec.attrs = new Map());
        if (map.get(k) !== s) {
          bn.attr(h, k, s);
          map.set(k, s);
        }
      }
      if (trackRemoval) {
        for (const k of prevAttrs.keys()) {
          if (k === 'open' && rec.type === 'dialog' && rec.dialogModalOpen) continue;
          if (!nextKeys || !nextKeys.has(k)) {
            bn.attr(h, k, null);
            prevAttrs.delete(k);
          }
        }
      }
    }

    // Dialog sheet (`<dialog open>`) vs RN Modal / `<bake-modal>` top-layer modal prop
    if (special && rec.type === 'dialog') {
      rec.dialogSheetOpen = Boolean(props.open !== undefined && props.open !== false && props.open !== null);
    } else if (
      special &&
      (rec.type === 'Modal' || rec.type === 'bake-modal') &&
      Boolean(props.open ?? props.visible) !== rec.modalOpen
    ) {
      rec.modalOpen = Boolean(props.open ?? props.visible);
      if (rec.modalOpen && typeof bn.showModal === 'function') bn.showModal(h);
      else if (!rec.modalOpen && typeof bn.hideOverlay === 'function') bn.hideOverlay(h);
      onModalOpen?.(rec, rec.modalOpen);
    }

    // Inline text prop (some compiled templates pass `text` directly)
    if (
      typeof props.text === 'string' &&
      props.text !== rec.lastInlineText &&
      rec.type !== 'swiftui-textfield' &&
      rec.type !== 'swiftui-securefield'
    ) {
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
    } else if (
      styleObj.transform &&
      typeof styleObj.transform === 'object' &&
      Array.isArray(styleObj.transform.$$bakeTransform)
    ) {
      styleObj = { ...styleObj, transform: normalizeTransformProp(styleObj.transform) };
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
    applyMixedLabelDefaults,
    syncMixedLabelAttr,
    applyProps,
    applySimpleStyleDirect,
  };
}
