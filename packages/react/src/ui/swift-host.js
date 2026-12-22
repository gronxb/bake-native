import { createContext, createElement as h, useContext, useState } from 'react';
import { swiftHost as S } from '@bake-native/core/host';
import * as E from './elements.js';
import { plainStyle } from '../plain-style.js';
import { InSwiftHost as InHost } from './swift-context.js';

const PickerValues = createContext(null);
const mac = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ === 'mac';
const block = (scope, alignment) => (scope === 'block' ? [S.frame({ maxWidth: 'infinity', alignment })] : []);

export function Host(p) {
  return h(
    E.Host,
    p,
    h(
      'swiftui-host',
      { colorScheme: p.colorScheme },
      h(
        'swiftui-vstack',
        {
          alignment: 'leading',
          spacing: 0,
          modifiers: [S.frame({ maxWidth: 'infinity', maxHeight: 'infinity', alignment: 'topLeading' })],
        },
        h(InHost.Provider, { value: 'block' }, p.children),
      ),
    ),
  );
}

function stack(p, scope, column) {
  if (!scope) return h(column ? E.Column : E.Row, p);
  if (p.hidden) return null;
  const alignment = (column ? S.COLUMN_ALIGN : S.ROW_ALIGN)[p.alignment ?? 'start'];
  return h(
    column ? 'swiftui-vstack' : 'swiftui-hstack',
    {
      alignment,
      spacing: p.spacing ?? 0,
      modifiers: [
        ...S.styleModifiers(plainStyle(p.style)),
        ...block(scope, column ? alignment : 'leading'),
        ...S.common(p),
      ],
    },
    h(InHost.Provider, { value: true }, p.children),
  );
}
export function Column(p) {
  return stack(p, useContext(InHost), true);
}
export function Row(p) {
  return stack(p, useContext(InHost), false);
}

export function Spacer(p) {
  if (!useContext(InHost)) return h(E.Spacer, p);
  const size = p.size ?? 0;
  return h('swiftui-spacer', {
    minLength: p.flexible ? 0 : size,
    modifiers: [...(p.flexible ? [] : [S.frame({ width: size, height: size })]), ...S.common(p)],
  });
}

export function Text(p) {
  const scope = useContext(InHost);
  if (!scope) return h(E.Text, p);
  if (p.hidden) return null;
  return h(
    'swiftui-text',
    {
      modifiers: [
        ...S.textModifiers(p.textStyle, p.numberOfLines),
        ...S.styleModifiers(plainStyle(p.style)),
        ...block(scope, S.TEXT_FRAME_ALIGN[p.textStyle?.textAlign] ?? 'leading'),
        ...S.common(p),
      ],
    },
    p.children,
  );
}

export function Button(p) {
  if (!useContext(InHost)) return h(E.Button, p);
  if (p.hidden) return null;
  const label =
    p.label ?? (typeof p.children === 'string' || typeof p.children === 'number' ? String(p.children) : undefined);
  return h(
    'swiftui-button',
    {
      label,
      onPress: p.onPress && (() => p.onPress()),
      modifiers: [
        S.buttonStyle(S.BUTTON_STYLE[p.variant ?? 'filled']),
        ...S.styleModifiers(plainStyle(p.style)),
        ...S.common(p, p.disabled),
      ],
    },
    label == null ? p.children : undefined,
  );
}

function toggle(p, scope, checkbox) {
  if (!scope) return h(checkbox ? E.Checkbox : E.Switch, p);
  return h('swiftui-toggle', {
    label: p.label ?? '',
    isOn: p.value ?? false,
    modifiers: [
      S.toggleStyle(checkbox && mac ? 'checkbox' : 'switch'),
      ...(p.label == null ? [S.labelsHidden()] : []),
      ...S.common(p, p.disabled),
    ],
    onIsOnChange: p.onValueChange && ((e) => p.onValueChange(e.isOn)),
  });
}
export function Switch(p) {
  return toggle(p, useContext(InHost), false);
}
export function Checkbox(p) {
  return toggle(p, useContext(InHost), true);
}

// macOS GPUI draws no AppKit NSSlider; share CssSlider with Web and Windows.
export function Slider(p) {
  if (mac || !useContext(InHost)) return h(E.Slider, p);
  return h('swiftui-slider', {
    value: p.value ?? p.min ?? 0,
    min: p.min ?? 0,
    max: p.max ?? 1,
    step: p.step,
    modifiers: [
      ...S.styleModifiers(plainStyle(p.style)),
      ...S.common(p, p.disabled),
      ...(p.accessibilityLabel != null ? [S.accessibilityLabel(p.accessibilityLabel)] : []),
    ],
    onValueChange: p.onValueChange && ((e) => p.onValueChange(e.value)),
  });
}

export function Picker(p) {
  if (!useContext(InHost)) return h(E.Picker, p);
  const values = new Map();
  return h(
    'swiftui-picker',
    {
      label: p.accessibilityLabel ?? '',
      selection: p.selectedValue,
      modifiers: [
        S.pickerStyle(p.appearance === 'wheel' && !mac ? 'wheel' : 'menu'),
        S.labelsHidden(),
        ...S.common(p, p.enabled === false),
      ],
      onSelectionChange: p.onValueChange && ((e) => p.onValueChange(values.get(String(e.selection)) ?? e.selection)),
    },
    h(PickerValues.Provider, { value: values }, p.children),
  );
}

export function PickerItem(p) {
  const scope = useContext(InHost);
  const values = useContext(PickerValues);
  if (!scope) return h(E.PickerItem, p);
  values?.set(String(p.value), p.value);
  return h('swiftui-text', { modifiers: [S.tag(p.value)] }, p.label);
}

function SwiftTextInput(p) {
  const [typed, setTyped] = useState(p.defaultValue ?? '');
  if (p.hidden) return null;
  const text = p.value ?? typed;
  return h(p.secureTextEntry ? 'swiftui-securefield' : 'swiftui-textfield', {
    text,
    placeholder: p.placeholder ?? '',
    axis: p.multiline && !p.secureTextEntry ? 'vertical' : undefined,
    maxLength: p.maxLength,
    autoCapitalize: p.autoCapitalize,
    autoCorrect: p.autoCorrect,
    inputMode: p.inputMode,
    enterKeyHint: p.enterKeyHint,
    autoComplete: p.autoComplete,
    modifiers: [
      ...(p.multiline ? [S.lineLimit(p.rows ?? 2, true)] : []),
      S.textFieldStyle('roundedBorder'),
      ...S.styleModifiers(plainStyle(p.style)),
      ...(p.accessibilityLabel != null ? [S.accessibilityLabel(p.accessibilityLabel)] : []),
      ...S.common(p),
    ],
    onTextChange: (e) => {
      if (p.value == null) setTyped(e.text);
      p.onChangeText?.(e.text);
    },
    onSubmit: p.onSubmitEditing && (() => p.onSubmitEditing({ text })),
    onFocus: p.onFocus && (() => p.onFocus()),
    onBlur: p.onBlur && (() => p.onBlur()),
  });
}
export function TextInput(p) {
  return h(useContext(InHost) ? SwiftTextInput : E.TextInput, p);
}

// On macOS the platform presents the Modal primitive as a sheet.
export function BottomSheet(p) {
  if (mac || !useContext(InHost)) return h(E.BottomSheet, p);
  return h(
    'swiftui-bottomsheet',
    {
      isPresented: p.isPresented,
      fitToContents: true,
      onIsPresentedChange: (event) => p.onIsPresentedChange(event.isPresented),
    },
    h(
      'swiftui-vstack',
      {
        modifiers: [
          ...S.styleModifiers({ padding: 20 }),
          ...(p.accessibilityLabel ? [S.accessibilityLabel(p.accessibilityLabel)] : []),
        ],
      },
      p.children,
    ),
  );
}
