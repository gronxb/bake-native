import { Modal } from '../components.js';
import { useNativeHost } from '../host-target.js';
import { createContext, createElement as h, useContext, useRef } from 'react';
import { CUSTOM_TYPE, submitOnKey, viewRefCallback } from '@bake-native/core/host';
import { sliderKeyValue, snap } from './slider-values.js';

const PickerContext = createContext(null);
const align = { start: 'flex-start', center: 'center', end: 'flex-end' };
const px = (value) => (typeof value === 'number' ? value + 'px' : value);
const rem = (value) => (typeof value === 'number' ? value / 16 + 'rem' : value);
// A textStyle that sets only fontSize gets a line 4/3 of that size, as the default label has (15px
// on a 20px line), not the default's fixed 20px: a large label's box then fits its text, and a Row
// can line it up with its siblings.
const lineHeight = (t) => rem(t.lineHeight ?? (t.fontSize != null ? (t.fontSize * 4) / 3 : undefined));
const common = (p) => ({ hidden: p.hidden, 'data-testid': p.testID, style: p.style });
const cls = (...names) => names.filter(Boolean).join(' ');

export function Host(p) {
  const web = !useNativeHost();
  return h(
    web ? 'div' : 'bake-container',
    {
      ...common(p),
      className: cls('bake-ui-host', p.matchContents && 'bake-ui-fit', p.colorScheme && 'bake-ui-' + p.colorScheme),
    },
    p.children,
  );
}

function stack(p, name) {
  const web = !useNativeHost();
  return h(
    web ? 'div' : 'bake-container',
    {
      ...common(p),
      className: 'bake-ui-' + name,
      style: { gap: px(p.spacing ?? 0), alignItems: align[p.alignment ?? 'start'], ...p.style },
    },
    p.children,
  );
}
export function Column(p) {
  return stack(p, 'column');
}
export function Row(p) {
  return stack(p, 'row');
}

export function Spacer(p) {
  const web = !useNativeHost();
  return h(web ? 'div' : 'bake-container', {
    className: 'bake-ui-spacer',
    'data-testid': p.testID,
    style: { flex: p.flexible ? '1 1 0px' : '0 0 ' + px(p.size ?? 0) },
  });
}

export function Text(p) {
  const web = !useNativeHost();
  const t = p.textStyle ?? {};
  const lines = p.numberOfLines;
  return h(
    web ? 'div' : 'bake-text',
    {
      ...common(p),
      className: cls('bake-ui-text', lines === 1 && 'bake-ui-line'),
      style: {
        color: t.color,
        fontFamily: t.fontFamily,
        fontSize: rem(t.fontSize),
        fontWeight: t.fontWeight,
        letterSpacing: px(t.letterSpacing),
        lineHeight: lineHeight(t),
        textAlign: t.textAlign,
        ...(lines > 1 && {
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: lines,
          overflow: 'hidden',
        }),
        ...p.style,
      },
    },
    p.children,
  );
}

export function Button(p) {
  const web = !useNativeHost();
  return h(
    web ? 'button' : 'bake-container',
    {
      role: web ? undefined : 'button',
      ...common(p),
      className: cls('bake-ui-button', 'bake-ui-button-' + (p.variant ?? 'filled'), p.disabled && 'bake-ui-disabled'),
      disabled: p.disabled ?? false,
      onClick: !p.disabled && p.onPress ? () => p.onPress() : undefined,
    },
    p.children ?? p.label,
  );
}

function toggle(p, checkbox) {
  const web = !useNativeHost();
  const on = p.value ?? false;
  const label = p.label != null && h(web ? 'span' : 'bake-text', { className: 'bake-ui-label' }, p.label);
  const control = h(
    web ? 'div' : 'bake-container',
    {
      className: cls(checkbox ? 'bake-ui-checkbox' : 'bake-ui-switch', on && 'bake-ui-on'),
      role: checkbox ? 'checkbox' : 'switch',
      'aria-checked': String(on),
      'aria-disabled': String(!!p.disabled),
      'aria-label': p.label,
      onClick: !p.disabled && p.onValueChange ? () => p.onValueChange(!on) : undefined,
    },
    checkbox
      ? on &&
          h(
            'svg',
            { className: 'bake-ui-check', width: 14, height: 14, viewBox: '0 0 14 14' },
            h('path', {
              d: 'M2.5 7.5 5.5 10.5 11.5 3.5',
              fill: 'none',
              stroke: '#ffffff',
              strokeWidth: 2,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
          )
      : h(web ? 'div' : 'bake-container', { className: 'bake-ui-thumb' }),
  );
  return h(
    web ? 'div' : 'bake-container',
    { className: cls('bake-ui-toggle', p.disabled && 'bake-ui-disabled'), 'data-testid': p.testID },
    checkbox ? control : label,
    checkbox ? label : control,
  );
}
export function Checkbox(p) {
  return toggle(p, true);
}
export function Switch(p) {
  return toggle(p, false);
}

function RangeSlider(p) {
  return h('bake-slider', {
    className: cls('bake-ui-range', p.className, p.class),
    style: p.style,
    'aria-label': p.accessibilityLabel,
    min: String(p.min ?? 0),
    max: String(p.max ?? 1),
    step: p.step == null ? 'any' : String(p.step),
    value: String(p.value ?? p.min ?? 0),
    disabled: p.disabled ?? false,
    'data-testid': p.testID,
    onInput: (e) => p.onValueChange?.(Number(e.target.value)),
  });
}

const target = typeof __BAKE_TARGET__ === 'undefined' ? undefined : __BAKE_TARGET__;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function CssSlider(p) {
  const web = !useNativeHost();
  const min = p.min ?? 0,
    max = p.max ?? 1;
  const value = clamp(p.value ?? min, min, max);
  const fraction = max > min ? (value - min) / (max - min) : 0;
  const trackRef = useRef(null);
  const trackRefCb = useRef(null);
  if (!trackRefCb.current) trackRefCb.current = viewRefCallback(trackRef);
  const box = useRef();
  function measure(event) {
    let measured = false;
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (width > 0) {
        box.current = { x, width };
        measured = true;
      }
    });
    if (!measured) {
      const rect = event.currentTarget?.getBoundingClientRect?.();
      if (rect && rect.width > 0) box.current = { x: rect.left, width: rect.width };
    }
  }
  function move(event) {
    if (!box.current || box.current.width <= 0) measure(event);
    const bounds = box.current;
    if (!bounds || bounds.width <= 0) return;
    const pointerX = typeof event.clientX === 'number' ? event.clientX : event.pageX;
    const next = snap(min + ((pointerX - bounds.x) / bounds.width) * (max - min), min, max, p.step);
    if (next !== value) p.onValueChange?.(next);
  }
  return h(
    web ? 'div' : 'bake-container',
    {
      ref: trackRefCb.current,
      className: cls('bake-ui-slider', p.disabled && 'bake-ui-disabled', p.className, p.class),
      style: p.style,
      role: 'slider',
      'aria-label': p.accessibilityLabel,
      // The value a range input has of its own: read by assistive technology, moved by its keys.
      'aria-valuemin': min,
      'aria-valuemax': max,
      'aria-valuenow': value,
      'aria-disabled': String(!!p.disabled),
      tabIndex: p.disabled ? -1 : 0,
      'data-testid': p.testID,
      onKeyDown: (e) => {
        if (p.disabled) return;
        const next = sliderKeyValue(e.key, value, min, max, p.step);
        if (next === undefined) return;
        e.preventDefault();
        if (next !== value) p.onValueChange?.(next);
      },
      onPointerDown: (e) => {
        if (p.disabled) return;
        measure(e);
        e.currentTarget?.setPointerCapture?.(e.pointerId);
        move(e);
      },
      onPointerMove: (e) => {
        if (!p.disabled && e.buttons) move(e);
      },
    },
    h(web ? 'div' : 'bake-container', { className: 'bake-ui-slider-track' }),
    h(web ? 'div' : 'bake-container', { className: 'bake-ui-slider-fill', style: { width: fraction * 100 + '%' } }),
    h(web ? 'div' : 'bake-container', { className: 'bake-ui-slider-thumb', style: { left: fraction * 100 + '%' } }),
  );
}
export function Slider(p) {
  return h(!useNativeHost() || target === 'windows' || target === 'mac' ? CssSlider : RangeSlider, p);
}

export function Picker(p) {
  const web = !useNativeHost();
  const selected = p.selectedValue == null ? '' : String(p.selectedValue);
  const values = new Map();
  return h(
    web ? 'div' : 'bake-container',
    { className: cls('bake-ui-picker', p.enabled === false && 'bake-ui-disabled'), 'data-testid': p.testID },
    h(
      web ? 'span' : 'bake-text',
      { className: 'bake-ui-picker-label' },
      h(PickerContext.Provider, { value: { label: true, selected, values } }, p.children),
    ),
    h(
      'svg',
      { className: 'bake-ui-chevron', width: 10, height: 6, viewBox: '0 0 10 6' },
      h('path', {
        d: 'M1 1 5 5 9 1',
        fill: 'none',
        stroke: '#8e8e93',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    ),
    h(
      web ? 'select' : 'bake-custom',
      {
        customTypeId: web ? undefined : CUSTOM_TYPE.Select,
        className: 'bake-ui-picker-menu',
        disabled: p.enabled === false,
        value: selected,
        'aria-label': p.accessibilityLabel,
        onChange: (e) => p.onValueChange?.(values.get(e.target.value) ?? e.target.value),
      },
      h(PickerContext.Provider, { value: { label: false, selected, values } }, p.children),
    ),
  );
}

export function PickerItem(p) {
  const web = !useNativeHost();
  const ctx = useContext(PickerContext);
  const key = String(p.value);
  if (ctx?.label) return ctx.selected === key ? p.label : null;
  ctx?.values.set(key, p.value);
  return web ? h('option', { value: key }, p.label) : h('bake-text', { 'data-value': key }, p.label);
}

export function TextInput(p) {
  const web = !useNativeHost();
  const props = {
    ...common(p),
    className: 'bake-ui-textinput',
    value: p.value,
    defaultValue: p.defaultValue,
    placeholder: p.placeholder,
    maxLength: p.maxLength,
    autoCapitalize: p.autoCapitalize,
    autoCorrect: p.autoCorrect == null ? undefined : p.autoCorrect ? 'on' : 'off',
    inputMode: p.inputMode,
    enterKeyHint: p.enterKeyHint,
    autoComplete: p.autoComplete,
    'aria-label': p.accessibilityLabel,
    onInput: (e) => p.onChangeText?.(e.target.value),
    onFocus: p.onFocus && (() => p.onFocus()),
    onBlur: p.onBlur && (() => p.onBlur()),
  };
  if (p.multiline)
    return web
      ? h('textarea', { ...props, rows: p.rows })
      : h('bake-textinput', { ...props, multiline: true, numberOfLines: p.rows });
  const submit = p.onSubmitEditing;
  return h(web ? 'input' : 'bake-textinput', {
    ...props,
    ...(web
      ? { type: p.secureTextEntry ? 'password' : 'text' }
      : { multiline: false, secureTextEntry: p.secureTextEntry }),
    // Native hosts send `submit` for the keyboard's return key and a hardware Enter, also while
    // an IME word is unfinished (Android sends keydown as `Process` then); the web has keydown.
    onKeyDown:
      web && submit
        ? (e) => {
            submitOnKey(e, (text) => submit({ text }));
          }
        : undefined,
    onSubmit: !web && submit ? (e) => submit({ text: e?.target?.value ?? e?.nativeEvent?.text ?? '' }) : undefined,
  });
}

export function BottomSheet(props) {
  const web = !useNativeHost();
  const dismiss = () => props.onIsPresentedChange(false);
  return h(
    Modal,
    {
      visible: props.isPresented,
      backdropColor: web ? 'rgba(0, 0, 0, 0.1)' : 'rgba(0, 0, 0, 0.2)',
      onRequestClose: dismiss,
      onPressOutside: dismiss,
      style: { justifyContent: 'flex-end' },
    },
    web
      ? h(
          'div',
          {
            role: 'dialog',
            className: 'bake-ui-sheet',
            'aria-label': props.accessibilityLabel,
            style: { backgroundColor: 'Canvas' },
          },
          props.children,
        )
      : h(
          'bake-container',
          {
            role: 'dialog',
            className: 'bake-ui-sheet',
            'aria-modal': 'true',
            'aria-label': props.accessibilityLabel,
          },
          h('bake-scroll', { className: 'bake-ui-sheet-body' }, props.children),
        ),
  );
}
