import { createContext, useContext, useState } from 'octane';
import { swiftHost as S } from '@bake-native/core/host';
import * as E from './elements.tsrx';
import { plainStyle } from '../style-binding.js';

// @bake-native/octane/ui on iOS and macOS. A Host's tree is SwiftUI: inside a Host each Universal
// component renders its SwiftUI node (the `swiftui-*` elements @bake-native/octane/ui/swift-ui renders);
// outside one it is the element version (elements.tsrx). ui/index.tsrx exports these on iOS and
// macOS only (decided on BAKE_TARGET at module level), so other bundles drop this module (no side
// effects, src/build.ts PURE_MODULES). The Swift* components take the Universal props as `props`.

const MAC = import.meta.env.BAKE_TARGET === 'mac';

/** Inside a Host (its Universal components render `swiftui-*` nodes): 'block' for the Host's
 *  own children (block boxes in CSS: as wide as the Host), true deeper down. */
const InHost = createContext(false);
/** A Picker's items: String(value) -> value, so onValueChange gets the item's own value. */
const PickerValues = createContext(null);

/** The Host's SwiftUI tree. The `swiftui-host` has no CSS size: it is as tall as its content (as
 *  wide too with `matchContents`), measured by SwiftUI on the first screen and after changes.
 *  Its children stack top to bottom from the top leading corner, as blocks in the Host's box. */
function SwiftHost(p) @{
  <swiftui-host colorScheme={p.props.colorScheme}>
    <swiftui-vstack alignment="leading" spacing={0} modifiers={[S.frame({ maxWidth: 'infinity', maxHeight: 'infinity', alignment: 'topLeading' })]}>
      <InHost value="block">{p.props.children}</InHost>
    </swiftui-vstack>
  </swiftui-host>
}

/** A Host's own child is a block (CSS): as wide as the Host, its content placed by `alignment`. */
const block = (p, alignment) => (p.block ? [S.frame({ maxWidth: 'infinity', alignment })] : []);

/** Column -> VStack(alignment: leading | center | trailing, spacing:). */
function SwiftColumn(p) @{
  const props = p.props;
  @if (!props.hidden) {
    <swiftui-vstack
      alignment={S.COLUMN_ALIGN[props.alignment ?? 'start']}
      spacing={props.spacing ?? 0}
      modifiers={[...S.styleModifiers(plainStyle(props.style, 'Column')), ...block(p, S.COLUMN_ALIGN[props.alignment ?? 'start']), ...S.common(props)]}
    >
      <InHost value={true}>{props.children}</InHost>
    </swiftui-vstack>
  }
}

/** Row -> HStack(alignment: top | center | bottom, spacing:). */
function SwiftRow(p) @{
  const props = p.props;
  @if (!props.hidden) {
    <swiftui-hstack
      alignment={S.ROW_ALIGN[props.alignment ?? 'start']}
      spacing={props.spacing ?? 0}
      modifiers={[...S.styleModifiers(plainStyle(props.style, 'Row')), ...block(p, 'leading'), ...S.common(props)]}
    >
      <InHost value={true}>{props.children}</InHost>
    </swiftui-hstack>
  }
}

/** Spacer -> Spacer(minLength: 0) when `flexible`, else a fixed `size` square. */
function SwiftSpacer(p) @{
  const props = p.props;
  @if (props.flexible) {
    <swiftui-spacer minLength={0} modifiers={S.common(props)}></swiftui-spacer>
  } @else {
    <swiftui-spacer
      minLength={props.size ?? 0}
      modifiers={[S.frame({ width: props.size ?? 0, height: props.size ?? 0 }), ...S.common(props)]}
    ></swiftui-spacer>
  }
}

/** Text -> Text with font, foregroundStyle, kerning, line height, alignment and lineLimit. */
function SwiftText(p) @{
  const props = p.props;
  @if (!props.hidden) {
    <swiftui-text modifiers={[...S.textModifiers(props.textStyle, props.numberOfLines), ...S.styleModifiers(plainStyle(props.style, 'Text')), ...block(p, S.TEXT_FRAME_ALIGN[props.textStyle?.textAlign] ?? 'leading'), ...S.common(props)]}>
      {props.children}
    </swiftui-text>
  }
}

/** Button -> Button with buttonStyle borderedProminent (filled), bordered (outlined), borderless (text). */
function SwiftButton(p) @{
  const props = p.props;
  const label = props.label ?? (typeof props.children === 'string' || typeof props.children === 'number' ? String(props.children) : undefined);
  @if (!props.hidden) {
    <swiftui-button
      label={label}
      modifiers={[S.buttonStyle(S.BUTTON_STYLE[props.variant ?? 'filled']), ...S.styleModifiers(plainStyle(props.style, 'Button')), ...S.common(props, props.disabled)]}
      onPress={() => props.onPress?.()}
    >
      @if (label == null) {
        <>{props.children}</>
      }
    </swiftui-button>
  }
}

/** Switch -> Toggle with toggleStyle(.switch) (macOS' default toggle is a checkbox); Checkbox ->
 *  Toggle with toggleStyle(.checkbox) on macOS, a switch on iOS (iOS has no checkbox toggle
 *  style, as @expo/ui). */
function SwiftToggle(p) @{
  const props = p.props;
  <swiftui-toggle
    label={props.label ?? ''}
    isOn={props.value ?? false}
    modifiers={[S.toggleStyle(p.checkbox && MAC ? 'checkbox' : 'switch'), ...(props.label == null ? [S.labelsHidden()] : []), ...S.common(props, props.disabled)]}
    onIsOnChange={(e) => props.onValueChange?.(e.isOn)}
  ></swiftui-toggle>
}

/** Slider -> Slider(value:in:step:). */
function SwiftSlider(p) @{
  const props = p.props;
  <swiftui-slider
    value={props.value ?? props.min ?? 0}
    min={props.min ?? 0}
    max={props.max ?? 1}
    step={props.step}
    modifiers={[...S.styleModifiers(plainStyle(props.style, 'Slider')), ...S.common(props, props.disabled), ...(props.accessibilityLabel != null ? [S.accessibilityLabel(props.accessibilityLabel)] : [])]}
    onValueChange={(e) => props.onValueChange?.(e.value)}
  ></swiftui-slider>
}

/** Picker -> Picker with pickerStyle(.menu) or (.wheel); macOS has no wheel picker: a menu there
 *  (as on Android and the web). The accessibility label is the Picker's (hidden) label. */
function SwiftPicker(p) @{
  const props = p.props;
  const values = new Map();
  <swiftui-picker
    label={props.accessibilityLabel ?? ''}
    selection={props.selectedValue}
    modifiers={[S.pickerStyle(props.appearance === 'wheel' && !MAC ? 'wheel' : 'menu'), S.labelsHidden(), ...S.common(props, props.enabled === false)]}
    onSelectionChange={(e) => {
      const v = e.selection;
      props.onValueChange?.(values.has(String(v)) ? values.get(String(v)) : v);
    }}
  >
    <PickerValues value={values}>{props.children}</PickerValues>
  </swiftui-picker>
}

/** Picker.Item -> a Text tagged with its value. */
function SwiftPickerItem(p) @{
  const values = useContext(PickerValues);
  values?.set(String(p.props.value), p.props.value);
  <swiftui-text modifiers={[S.tag(p.props.value)]}>{p.props.label}</swiftui-text>
}

/** TextInput -> TextField (vertical, `rows` lines tall, with `multiline`) or SecureField, with
 *  the TextInput hints as node props. `text` is what it shows; `onText` gets each change. */
function SwiftTextInput(p) @{
  const props = p.props;
  const mods = [
    ...(props.multiline ? [S.lineLimit(props.rows ?? 2, true)] : []),
    S.textFieldStyle('roundedBorder'),
    ...S.styleModifiers(plainStyle(props.style, 'TextInput')),
    ...(props.accessibilityLabel != null ? [S.accessibilityLabel(props.accessibilityLabel)] : []),
    ...S.common(props),
  ];
  @if (props.hidden) {
  } @else if (props.secureTextEntry) {
    <swiftui-securefield
      placeholder={props.placeholder ?? ''}
      text={p.text}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      inputMode={props.inputMode}
      enterKeyHint={props.enterKeyHint}
      autoComplete={props.autoComplete}
      modifiers={mods}
      onTextChange={(e) => p.onText(e.text)}
      onSubmit={() => props.onSubmitEditing?.({ text: p.text })}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
    ></swiftui-securefield>
  } @else {
    <swiftui-textfield
      placeholder={props.placeholder ?? ''}
      text={p.text}
      axis={props.multiline ? 'vertical' : undefined}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      inputMode={props.inputMode}
      enterKeyHint={props.enterKeyHint}
      autoComplete={props.autoComplete}
      modifiers={mods}
      onTextChange={(e) => p.onText(e.text)}
      onSubmit={() => props.onSubmitEditing?.({ text: p.text })}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
    ></swiftui-textfield>
  }
}

// ---------------------------------------------------------------- the Universal components

export function Host(props) @{
  <E.Host {...props}>
    <SwiftHost props={props} />
  </E.Host>
}

export function Column(props) @{
  const host = useContext(InHost);
  @if (host) {
    <SwiftColumn props={props} block={host === 'block'} />
  } @else {
    <E.Column {...props} />
  }
}

export function Row(props) @{
  const host = useContext(InHost);
  @if (host) {
    <SwiftRow props={props} block={host === 'block'} />
  } @else {
    <E.Row {...props} />
  }
}

export function Spacer(props) @{
  @if (useContext(InHost)) {
    <SwiftSpacer props={props} />
  } @else {
    <E.Spacer {...props} />
  }
}

export function Text(props) @{
  const host = useContext(InHost);
  @if (host) {
    <SwiftText props={props} block={host === 'block'} />
  } @else {
    <E.Text {...props} />
  }
}

export function Button(props) @{
  @if (useContext(InHost)) {
    <SwiftButton props={props} />
  } @else {
    <E.Button {...props} />
  }
}

export function Switch(props) @{
  @if (useContext(InHost)) {
    <SwiftToggle props={props} />
  } @else {
    <E.Switch {...props} />
  }
}

export function Checkbox(props) @{
  @if (useContext(InHost)) {
    <SwiftToggle props={props} checkbox={true} />
  } @else {
    <E.Checkbox {...props} />
  }
}

// macOS GPUI draws no AppKit NSSlider; share CssSlider with Web and Windows.
export function Slider(props) @{
  @if (!MAC && useContext(InHost)) {
    <SwiftSlider props={props} />
  } @else {
    <E.Slider {...props} />
  }
}

export function Picker(props) @{
  @if (useContext(InHost)) {
    <SwiftPicker props={props} />
  } @else {
    <E.Picker {...props} />
  }
}

export function PickerItem(props) @{
  @if (useContext(InHost)) {
    <SwiftPickerItem props={props} />
  } @else {
    <E.PickerItem {...props} />
  }
}

Picker.Item = PickerItem;

/** A field without `value` shows `defaultValue`, then what was typed (SwiftUI). */
export function TextInput(props) @{
  const [typed, setTyped] = useState(props.defaultValue ?? '');
  @if (useContext(InHost)) {
    <SwiftTextInput
      props={props}
      text={props.value ?? typed}
      onText={(t) => {
        if (props.value == null) setTyped(t);
        props.onChangeText?.(t);
      }}
    />
  } @else {
    <E.TextInput {...props} />
  }
}

// On macOS the platform presents the Modal primitive as a sheet.
export function BottomSheet(props) @{
  @if (!MAC && useContext(InHost)) {
    <swiftui-bottomsheet isPresented={props.isPresented} fitToContents={true}
      onIsPresentedChange={(event) => props.onIsPresentedChange(event.isPresented)}>
      <swiftui-vstack modifiers={[...S.styleModifiers({ padding: 20 }), ...(props.accessibilityLabel ? [S.accessibilityLabel(props.accessibilityLabel)] : [])]}>
        {props.children}
      </swiftui-vstack>
    </swiftui-bottomsheet>
  } @else {
    <E.BottomSheet {...props} />
  }
}
