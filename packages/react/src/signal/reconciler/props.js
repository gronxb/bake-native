// Prop, attribute, style, media, chart, modal, and input payload synchronization.

import { Keyboard } from '@bake-native/core';
import {
  CUSTOM_TYPE,
  STYLE_KEY,
  TAG_ID,
  TEXT_TAG_SET,
  UNIT_UNSET,
  encodeExtraInlineCss,
  encodePropsStyles,
  isDataOrAriaAttr,
  parseDim,
} from '@bake-native/core/host';
import {
  PASSTHROUGH_ATTR_SET,
  extractTextContent,
  float32Equal,
  isFlatTextChildren,
  resolveImageSource,
  toFloat32Array,
} from './constants.js';
import { svgPayload } from './svg.js';
import { registerHandlers } from './handlers.js';

export function buildRangePayload(props, isInitial) {
  const min = props.min !== undefined ? Number(props.min) : 0;
  const max = props.max !== undefined ? Number(props.max) : 1;
  const rawVal =
    props.value !== undefined
      ? props.value
      : isInitial && props.defaultValue !== undefined
        ? props.defaultValue
        : undefined;
  const value = rawVal !== undefined ? Number(rawVal) : min;
  const payload = { min, max, value };
  if (props.step !== undefined) payload.step = Number(props.step);
  return payload;
}

export function buildTextInputPayload(props, isInitial, inputType) {
  const secure = Boolean(props.secureTextEntry || inputType === 'password');
  const payload = {};
  if (props.multiline !== undefined) payload.multiline = Boolean(props.multiline);
  if (props.numberOfLines !== undefined) payload.numberOfLines = Number(props.numberOfLines);
  if (props.placeholder !== undefined) payload.placeholder = String(props.placeholder);
  if (props.value !== undefined) payload.value = String(props.value);
  else if (isInitial && props.defaultValue !== undefined) payload.value = String(props.defaultValue);
  if (props.defaultValue !== undefined) payload.defaultValue = String(props.defaultValue);
  if (secure || props.secureTextEntry !== undefined) payload.secureTextEntry = secure;
  if (props.type !== undefined) payload.type = String(props.type);
  if (props.min !== undefined) payload.min = props.min;
  if (props.max !== undefined) payload.max = props.max;
  if (props.step !== undefined) payload.step = props.step;
  if (props.readOnly !== undefined) payload.readOnly = Boolean(props.readOnly);
  if (props.maxLength !== undefined) payload.maxLength = Number(props.maxLength);
  const inputMode = props.inputMode ?? props.inputmode;
  const enterKeyHint = props.enterKeyHint ?? props.enterkeyhint;
  const autoCapitalize = props.autoCapitalize ?? props.autocapitalize;
  const autoCorrect = props.autoCorrect ?? props.autocorrect;
  const spellCheck = props.spellCheck ?? props.spellcheck;
  const autoComplete = props.autoComplete ?? props.autocomplete;
  if (inputMode !== undefined) payload.inputMode = String(inputMode);
  if (enterKeyHint !== undefined) payload.enterKeyHint = String(enterKeyHint);
  if (props.keyboardType !== undefined) {
    payload.keyboardType = String(props.keyboardType);
  } else {
    const mode = String(inputMode ?? props.type ?? '').toLowerCase();
    if (mode === 'email') payload.keyboardType = 'email-address';
    else if (mode === 'numeric' || mode === 'number') payload.keyboardType = 'number-pad';
    else if (mode === 'decimal') payload.keyboardType = 'decimal-pad';
    else if (mode === 'tel') payload.keyboardType = 'phone-pad';
    else if (mode === 'url') payload.keyboardType = 'url';
  }
  if (autoCapitalize !== undefined) payload.autoCapitalize = String(autoCapitalize);
  if (autoCorrect !== undefined) payload.autoCorrect = autoCorrect;
  if (spellCheck !== undefined) payload.spellCheck = spellCheck === 'false' ? false : Boolean(spellCheck);
  if (autoComplete !== undefined) payload.autoComplete = String(autoComplete);
  const retKey = props.returnKeyType ?? enterKeyHint;
  if (retKey !== undefined) payload.returnKeyType = String(retKey);
  return { payload, secure };
}

export function syncInputPayload(bn, handle, meta, type, props, isInitial) {
  const inputType = String(props.type || '').toLowerCase();
  if (TAG_ID[type] === TAG_ID.Slider) {
    const payload = buildRangePayload(props, isInitial);
    const json = JSON.stringify(payload);
    if (json !== meta.customPayload && typeof bn.customPayload === 'function') {
      bn.customPayload(handle, json);
      meta.customPayload = json;
    }
    return;
  }
  if (TAG_ID[type] !== TAG_ID.TextInput) return;
  if (isInitial && props.value === undefined && props.defaultValue !== undefined && typeof bn.attr === 'function') {
    bn.attr(handle, 'value', String(props.defaultValue));
  }
  const { payload, secure } = buildTextInputPayload(props, isInitial, inputType);
  if (secure && typeof bn.attr === 'function') {
    bn.attr(handle, 'secureTextEntry', 'true');
  }
  if (Object.keys(payload).length > 0 && typeof bn.customPayload === 'function') {
    const json = JSON.stringify(payload);
    if (json !== meta.customPayload) {
      bn.customPayload(handle, json);
      meta.customPayload = json;
    }
  }
}

const SVG_STRUCTURAL_ATTR_SET = new Set(['viewBox', 'preserveAspectRatio', 'width', 'height']);

// Other nodes have a `size` of their own (a spinner's, a custom view's), which is no attribute.
function isInputSize(meta, k) {
  return k === 'size' && meta.kind === TAG_ID.TextInput;
}

export function syncAttributes(bn, handle, meta, props) {
  const canAttr = typeof bn.attr === 'function';
  const prevAttrs = meta.attrs.size > 0 ? meta.attrs : null;
  let seenExisting = 0;
  const isSvg = meta.kind === TAG_ID.Svg;
  const propKeys = Object.keys(props);
  for (let i = 0; i < propKeys.length; i++) {
    const k = propKeys[i];
    const dataOrAria = isDataOrAriaAttr(k);
    if (isSvg) {
      if (!SVG_STRUCTURAL_ATTR_SET.has(k) && !PASSTHROUGH_ATTR_SET.has(k) && !dataOrAria) continue;
    } else if (!PASSTHROUGH_ATTR_SET.has(k) && !dataOrAria && !isInputSize(meta, k)) {
      continue;
    }
    const next = props[k];
    if (next === undefined || next === null || (!dataOrAria && next === false)) continue;
    if (prevAttrs !== null && prevAttrs.has(k)) seenExisting++;
    const prev = meta.attrs.get(k);
    if (next !== prev) {
      const strVal =
        k === 'open' && meta.kind === TAG_ID.Modal && next === true
          ? ''
          : next === true
            ? 'true'
            : next === false
              ? 'false'
              : String(next);
      if (k === 'data-bake-ime' && bn.bindKeyboard) {
        const [kind, offset, closed] = Keyboard._parseBinding(strVal);
        bn.bindKeyboard(handle, kind, offset, closed);
      } else if (canAttr) bn.attr(handle, k, strVal);
      meta.attrs.set(k, next);
    }
  }
  if (prevAttrs !== null) {
    const expected = prevAttrs.has('__switchChecked') ? prevAttrs.size - 1 : prevAttrs.size;
    if (seenExisting < expected) {
      for (const k of [...prevAttrs.keys()]) {
        if (k === '__switchChecked') continue;
        const dataOrAria = isDataOrAriaAttr(k);
        const eligible = isSvg
          ? SVG_STRUCTURAL_ATTR_SET.has(k) || PASSTHROUGH_ATTR_SET.has(k) || dataOrAria
          : PASSTHROUGH_ATTR_SET.has(k) || dataOrAria || isInputSize(meta, k);
        const next = props[k];
        const keep = eligible && next !== undefined && next !== null && (dataOrAria || next !== false);
        if (!keep) {
          if (k === 'data-bake-ime' && bn.bindKeyboard) bn.bindKeyboard(handle, 0, 0, 0);
          else if (canAttr) bn.attr(handle, k, null);
          meta.attrs.delete(k);
        }
      }
    }
  }
  // RN Switch `value` boolean maps to `checked`
  if (meta.kind === TAG_ID.Switch && props.value !== undefined) {
    const chk = Boolean(props.value);
    if (meta.attrs.get('__switchChecked') !== chk) {
      if (canAttr) bn.attr(handle, 'checked', chk ? 'true' : 'false');
      meta.attrs.set('__switchChecked', chk);
    }
  }
}

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
const EXTRA_WIDTH_RE = /(?:^|;)\s*(?:width|inline-size)\s*:/i;
const EXTRA_HEIGHT_RE = /(?:^|;)\s*(?:height|block-size)\s*:/i;

export function applyHtmlSizeAttrs(type, props, styleMap, extraCss = undefined) {
  if (TAG_ID[type] !== TAG_ID.Image && TAG_ID[type] !== TAG_ID.Svg) return styleMap;
  // The reconciler passes precomputed CSS. Standalone callers supply the host as a fifth
  // argument so the checked fallback can validate without adding a release parameter.
  const extra =
    extraCss ??
    (IS_DEV
      ? encodeExtraInlineCss(props.style, { host: arguments[4], svg: TAG_ID[type] === TAG_ID.Svg })
      : encodeExtraInlineCss(props.style));
  const hasInlineWidth = styleMap.has(STYLE_KEY.width) || (extra.length > 0 && EXTRA_WIDTH_RE.test(extra));
  const hasInlineHeight = styleMap.has(STYLE_KEY.height) || (extra.length > 0 && EXTRA_HEIGHT_RE.test(extra));
  if (!hasInlineWidth && props.width !== undefined && props.width !== null) {
    const d = parseDim(props.width);
    if (d && Number.isFinite(d.value) && d.value > 0) styleMap.set(STYLE_KEY.width, d);
  }
  if (!hasInlineHeight && props.height !== undefined && props.height !== null) {
    const d = parseDim(props.height);
    if (d && Number.isFinite(d.value) && d.value > 0) styleMap.set(STYLE_KEY.height, d);
  }
  return styleMap;
}

function resolveStyleMapWithHtmlSizeAttrs(type, props, extraCss) {
  const isSvg = TAG_ID[type] === TAG_ID.Svg;
  const encoded = encodePropsStyles(props, isSvg ? { checked: false } : undefined);
  if ((TAG_ID[type] !== TAG_ID.Image && !isSvg) || (props.width == null && props.height == null)) {
    return encoded;
  }
  return applyHtmlSizeAttrs(type, props, new Map(encoded), extraCss);
}

export function applyInitialOrHydratedProps(state, bn, handle, type, props) {
  const meta = state.getMeta(handle);
  meta.tagName = type;
  state.ensureKey(bn, handle, meta);

  if (props.value !== undefined) {
    meta.value = String(props.value);
  } else if (props.defaultValue !== undefined) {
    meta.value = String(props.defaultValue);
  }
  if (props.checked !== undefined) {
    meta.checked = Boolean(props.checked);
  } else if (props.defaultChecked !== undefined) {
    meta.checked = Boolean(props.defaultChecked);
  } else if (meta.kind === TAG_ID.Switch && props.value !== undefined) {
    meta.checked = Boolean(props.value);
  }

  const cls = props.className ?? props.class ?? '';
  if (cls && typeof bn.className === 'function') {
    const s = String(cls);
    bn.className(handle, s);
    meta.className = s;
  }

  const extraCss = IS_DEV
    ? encodeExtraInlineCss(props.style, { host: bn, svg: meta.kind === TAG_ID.Svg })
    : encodeExtraInlineCss(props.style);
  const styleMap = resolveStyleMapWithHtmlSizeAttrs(type, props, extraCss);
  for (const [keyId, entry] of styleMap.entries()) {
    bn.style(handle, keyId, entry.value, entry.unit);
  }
  meta.styleMap = styleMap;

  if (extraCss !== meta.extraStyle) {
    if (typeof bn.attr === 'function') bn.attr(handle, 'style', extraCss || null);
    meta.extraStyle = extraCss;
  }

  if (TEXT_TAG_SET.has(type) && isFlatTextChildren(props.children)) {
    const text = extractTextContent(props.children);
    bn.text(handle, text);
    meta.text = text;
  }

  const imgSrc = resolveImageSource(props);
  if (TAG_ID[type] === TAG_ID.Image && imgSrc !== null && typeof bn.image === 'function') {
    bn.image(handle, imgSrc);
    meta.imageSrc = imgSrc;
  }

  if (meta.kind === TAG_ID.Custom && meta.customType === CUSTOM_TYPE.Chart && props.points != null) {
    const pts = toFloat32Array(props.points);
    bn.chart(handle, pts);
    meta.floats = pts;
  }

  if (meta.kind === TAG_ID.Svg) {
    meta.customPayload = svgPayload(props);
    bn.customPayload(handle, meta.customPayload);
  } else if (props.customPayload != null && typeof bn.customPayload === 'function') {
    const p = typeof props.customPayload === 'string' ? props.customPayload : JSON.stringify(props.customPayload);
    bn.customPayload(handle, p);
    meta.customPayload = p;
  } else {
    syncInputPayload(bn, handle, meta, type, props, true);
  }

  if (TAG_ID[type] === TAG_ID.Modal && (props.visible || props.open) && typeof bn.showModal === 'function') {
    bn.showModal(handle);
    meta.modalOpen = true;
  }

  syncAttributes(bn, handle, meta, props);
  registerHandlers(state, bn, handle, meta, props);
}

export function applyUpdatedProps(state, bn, handle, type, prevProps, nextProps) {
  const meta = state.getMeta(handle);
  meta.tagName = type;
  state.ensureKey(bn, handle, meta);

  if (nextProps.value !== undefined) {
    meta.value = String(nextProps.value);
    if (meta.lastChangeDispatchedValue !== undefined) {
      meta.lastChangeDispatchedValue = meta.value;
    }
  }
  if (nextProps.checked !== undefined) {
    meta.checked = Boolean(nextProps.checked);
  } else if (meta.kind === TAG_ID.Switch && nextProps.value !== undefined) {
    meta.checked = Boolean(nextProps.value);
  }

  const nextCls =
    nextProps.className != null ? String(nextProps.className) : nextProps.class != null ? String(nextProps.class) : '';
  if (nextCls !== meta.className && typeof bn.className === 'function') {
    bn.className(handle, nextCls);
    meta.className = nextCls;
  }

  const prevMap =
    meta.styleMap || encodePropsStyles(prevProps, TAG_ID[type] === TAG_ID.Svg ? { checked: false } : undefined);
  const nextExtraCss = IS_DEV
    ? encodeExtraInlineCss(nextProps.style, { host: bn, svg: meta.kind === TAG_ID.Svg })
    : encodeExtraInlineCss(nextProps.style);
  const nextMap = resolveStyleMapWithHtmlSizeAttrs(type, nextProps, nextExtraCss);

  for (const [keyId, nextEntry] of nextMap.entries()) {
    const prevEntry = prevMap.get(keyId);
    if (!prevEntry || prevEntry.value !== nextEntry.value || prevEntry.unit !== nextEntry.unit) {
      bn.style(handle, keyId, nextEntry.value, nextEntry.unit);
    }
  }
  for (const keyId of prevMap.keys()) {
    if (!nextMap.has(keyId)) {
      bn.style(handle, keyId, 0, UNIT_UNSET);
    }
  }
  meta.styleMap = nextMap;

  if (nextExtraCss !== meta.extraStyle) {
    if (typeof bn.attr === 'function') bn.attr(handle, 'style', nextExtraCss || null);
    meta.extraStyle = nextExtraCss;
  }

  if (TEXT_TAG_SET.has(type) && isFlatTextChildren(nextProps.children)) {
    const nextText = extractTextContent(nextProps.children);
    if (nextText !== meta.text) {
      bn.text(handle, nextText);
      meta.text = nextText;
    }
  }

  if (TAG_ID[type] === TAG_ID.Image) {
    const nextSrc = resolveImageSource(nextProps);
    if (nextSrc !== meta.imageSrc && typeof bn.image === 'function') {
      bn.image(handle, nextSrc || '');
      meta.imageSrc = nextSrc;
    }
  }

  if (meta.kind === TAG_ID.Svg) {
    const xml = svgPayload(nextProps);
    if (xml !== meta.customPayload) bn.customPayload(handle, xml);
    meta.customPayload = xml;
  } else if (meta.kind === TAG_ID.Custom) {
    if (meta.customType === CUSTOM_TYPE.Chart && nextProps.points !== undefined) {
      const nextPts = nextProps.points != null ? toFloat32Array(nextProps.points) : new Float32Array(0);
      if (!float32Equal(meta.floats, nextPts)) {
        bn.chart(handle, nextPts);
        meta.floats = nextPts;
      }
    }
    if (nextProps.customPayload !== undefined && typeof bn.customPayload === 'function') {
      const p =
        nextProps.customPayload == null
          ? ''
          : typeof nextProps.customPayload === 'string'
            ? nextProps.customPayload
            : JSON.stringify(nextProps.customPayload);
      if (p !== meta.customPayload) {
        bn.customPayload(handle, p);
        meta.customPayload = p;
      }
    }
  } else if (nextProps.customPayload == null) {
    syncInputPayload(bn, handle, meta, type, nextProps, false);
  }

  if (TAG_ID[type] === TAG_ID.Modal) {
    const wantOpen = Boolean(nextProps.visible || nextProps.open);
    if (wantOpen !== meta.modalOpen) {
      if (wantOpen && typeof bn.showModal === 'function') bn.showModal(handle);
      else if (!wantOpen && typeof bn.hideOverlay === 'function') bn.hideOverlay(handle);
      meta.modalOpen = wantOpen;
    }
  }

  syncAttributes(bn, handle, meta, nextProps);
  registerHandlers(state, bn, handle, meta, nextProps);
}
