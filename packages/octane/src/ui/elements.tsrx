import { Modal } from '../components.tsrx';
import { Box, BlockText, Label, Action } from './bindings.tsrx';
import { createContext, useContext } from 'octane';
import { CUSTOM_TYPE, submitOnKey } from '@bake-native/core/host';
import '@bake-native/core/ui.css';
import { plainStyle } from '../style-binding.js';

// @bake-native/octane/ui as elements and CSS (ui.css): every component on web, Windows and Android, and
// outside a Host on iOS and macOS (inside one, swift-host.tsrx draws it with SwiftUI). The
// public module is ui/index.tsrx.

/** Picker -> its items: where they render ('label': the field, 'option': the menu), the selected
 *  key, and String(value) -> value so onValueChange gets the item's own value. */
const WEB = import.meta.env.BAKE_TARGET === 'web';
const PickerContext = createContext(null);

const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end' };
const px = (n) => (typeof n === 'number' ? n + 'px' : n);
// Font sizes in numbers follow the system text size as React Native's do: 16 is 1rem, which the
// user's text size setting scales on native targets (and the browser's font size on the web).
const rem = (n) => (typeof n === 'number' ? n / 16 + 'rem' : n);
// A textStyle that sets only fontSize gets a line 4/3 of that size, as the default label has (15px
// on a 20px line), not the default's fixed 20px: a large label's box then fits its text, and a Row
// can line it up with its siblings.
const lineHeight = (t) => rem(t.lineHeight ?? (t.fontSize != null ? (t.fontSize * 4) / 3 : undefined));
const cls = (...names) => names.filter(Boolean).join(' ');

// ---------------------------------------------------------------- layout

/**
 * The root of a Universal tree. A block box sized by its CSS (`style`); `matchContents` makes it
 * as large as its content. `colorScheme` ('light' | 'dark') forces the scheme of its content.
 */
export function Host(props) @{
  <Box
    class={cls('bake-ui-host', props.matchContents ? 'bake-ui-fit' : '', props.colorScheme ? 'bake-ui-' + props.colorScheme : '')}
    style={plainStyle(props.style, 'Host')}
    hidden={props.hidden}
    data-testid={props.testID}
  >
    {props.children}
  </Box>
}

/** Children top to bottom, `spacing` apart; `alignment` ('start' | 'center' | 'end') is horizontal. */
export function Column(props) @{
  <Box
    class="bake-ui-column"
    style={{ gap: px(props.spacing ?? 0), alignItems: ALIGN[props.alignment ?? 'start'], ...plainStyle(props.style, 'Column') /* bake-allow aot-static-style -- the app's style prop passes through; its keys are checked where the app writes it */ }}
    hidden={props.hidden}
    data-testid={props.testID}
  >
    {props.children}
  </Box>
}

/** Children left to right, `spacing` apart; `alignment` ('start' | 'center' | 'end') is vertical. */
export function Row(props) @{
  <Box
    class="bake-ui-row"
    style={{ gap: px(props.spacing ?? 0), alignItems: ALIGN[props.alignment ?? 'start'], ...plainStyle(props.style, 'Row') /* bake-allow aot-static-style -- the app's style prop passes through; its keys are checked where the app writes it */ }}
    hidden={props.hidden}
    data-testid={props.testID}
  >
    {props.children}
  </Box>
}

/** Empty space: `size` (fixed, along the stack) or `flexible` (takes the free space). */
export function Spacer(props) @{
  <Box
    class="bake-ui-spacer"
    style={{ flex: props.flexible ? '1 1 0px' : '0 0 ' + px(props.size ?? 0) }}
    data-testid={props.testID}
  ></Box>
}

/**
 * Text. `textStyle`: { color, fontFamily, fontSize, fontWeight, letterSpacing, lineHeight,
 * textAlign }; `numberOfLines` ends longer text with an ellipsis: 1 is one line (`white-space:
 * nowrap; text-overflow: ellipsis`), N > 1 is a CSS line clamp (`display: -webkit-box;
 * -webkit-box-orient: vertical; -webkit-line-clamp: N; overflow: hidden`), drawn by the core on
 * native targets as Chrome draws it. A clamped Text keeps `textAlign` at start (the native check
 * rejects another alignment with a line clamp).
 */
export function Text(props) @{
  const t = props.textStyle ?? {};
  const lines = props.numberOfLines;
  <BlockText
    class={cls('bake-ui-text', lines === 1 ? 'bake-ui-line' : '')}
    style={{
      color: t.color, fontFamily: t.fontFamily, fontSize: rem(t.fontSize), fontWeight: t.fontWeight,
      letterSpacing: px(t.letterSpacing), lineHeight: lineHeight(t), textAlign: t.textAlign,
      ...(lines > 1 ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' } : null), /* bake-allow aot-static-style -- the line clamp keys are literal; numberOfLines picks them */
      ...plainStyle(props.style, 'Text'),
    }}
    hidden={props.hidden}
    data-testid={props.testID}
  >
    {props.children}
  </BlockText>
}

// ---------------------------------------------------------------- controls

/** A button: `label` (or children), `onPress`, `variant` 'filled' (default) | 'outlined' | 'text'. */
export function Button(props) @{
  <Action
    class={cls('bake-ui-button', 'bake-ui-button-' + (props.variant ?? 'filled'), props.disabled ? 'bake-ui-disabled' : '')}
    disabled={props.disabled ?? false}
    style={plainStyle(props.style, 'Button')}
    hidden={props.hidden}
    data-testid={props.testID}
    onClick={() => props.onPress?.()}
  >
    {props.children ?? props.label}
  </Action>
}

/** An on / off switch with an optional `label`. Controlled: `value` + `onValueChange(value)`. */
export function Switch(props) @{
  const on = props.value ?? false;
  <Box class={cls('bake-ui-toggle', props.disabled ? 'bake-ui-disabled' : '')} data-testid={props.testID}>
    @if (props.label != null) {
      <Label class="bake-ui-label">{props.label}</Label>
    }
    <Box
      class={cls('bake-ui-switch', on ? 'bake-ui-on' : '')}
      role="switch"
      aria-checked={on ? 'true' : 'false'}
      aria-disabled={props.disabled ? 'true' : 'false'}
      aria-label={props.label}
      onClick={() => {
        if (!props.disabled) props.onValueChange?.(!on);
      }}
    >
      <Box class="bake-ui-thumb"></Box>
    </Box>
  </Box>
}

/** A checkbox with an optional `label`. Controlled: `value` + `onValueChange(value)`. */
export function Checkbox(props) @{
  const on = props.value ?? false;
  <Box class={cls('bake-ui-toggle', props.disabled ? 'bake-ui-disabled' : '')} data-testid={props.testID}>
    <Box
      class={cls('bake-ui-checkbox', on ? 'bake-ui-on' : '')}
      role="checkbox"
      aria-checked={on ? 'true' : 'false'}
      aria-disabled={props.disabled ? 'true' : 'false'}
      aria-label={props.label}
      onClick={() => {
        if (!props.disabled) props.onValueChange?.(!on);
      }}
    >
      @if (on) {
        <svg class="bake-ui-check" width="14" height="14" viewBox="0 0 14 14">
          <path d="M2.5 7.5 5.5 10.5 11.5 3.5" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
      }
    </Box>
    @if (props.label != null) {
      <Label class="bake-ui-label">{props.label}</Label>
    }
  </Box>
}

export { Slider } from './slider.tsrx';

/**
 * A choice among `Picker.Item`s (`label`, `value`: a string or a number). Controlled:
 * `selectedValue` + `onValueChange(value)`. `appearance` 'menu' (default) | 'wheel': both are a
 * drop-down menu on web and Windows (as @expo/ui on Android and the web). The field (the
 * selected item's label and a chevron) is drawn with CSS, so it is the same size everywhere; a
 * transparent <select> over it opens the platform's menu.
 */
export function Picker(props) @{
  const selected = props.selectedValue == null ? '' : String(props.selectedValue);
  const values = new Map();
  const change = (e) => {
    const v = e.target.value;
    props.onValueChange?.(values.has(v) ? values.get(v) : v);
  };
  @if (WEB && props.appearance === 'native') {
    <select
      class={props.class}
      value={selected}
      disabled={props.enabled === false}
      aria-label={props.accessibilityLabel}
      data-testid={props.testID}
      onChange={change}
    >
      <PickerContext value={{ mode: 'option', selected, values }}>{props.children}</PickerContext>
    </select>
  } @else {
    <Box class={cls('bake-ui-picker', props.enabled === false ? 'bake-ui-disabled' : '', props.class)} data-testid={props.testID}>
      <PickerContext value={{ mode: 'label', selected, values }}>
        <Label class="bake-ui-picker-label">{props.children}</Label>
      </PickerContext>
      <svg class="bake-ui-chevron" width="10" height="6" viewBox="0 0 10 6">
        <path d="M1 1 5 5 9 1" fill="none" stroke="#8e8e93" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path>
      </svg>
      @if (WEB) {
        <select
          class="bake-ui-picker-menu"
          value={selected}
          disabled={props.enabled === false}
          aria-label={props.accessibilityLabel}
          onChange={change}
        >
          <PickerContext value={{ mode: 'option', selected, values }}>{props.children}</PickerContext>
        </select>
      } @else {
        <bake-custom customTypeId={CUSTOM_TYPE.Select}
          class="bake-ui-picker-menu"
          value={selected}
          disabled={props.enabled === false}
          aria-label={props.accessibilityLabel}
          onChange={change}
        >
          <PickerContext value={{ mode: 'option', selected, values }}>{props.children}</PickerContext>
        </bake-custom>
      }
    </Box>
  }
}

/** One option of a Picker: its <option> in the menu, its label in the field when selected. */
export function PickerItem(props) @{
  const ctx = useContext(PickerContext);
  const key = String(props.value);
  ctx?.values.set(key, props.value);
  @if (ctx?.mode === 'label') {
    @if (ctx.selected === key) {
      <>{props.label}</>
    }
  } @else if (WEB) {
    <option value={key}>{props.label}</option>
  } @else {
    <bake-text data-value={key}>{props.label}</bake-text>
  }
}

Picker.Item = PickerItem;

/**
 * A text field. Controlled: `value` + `onChangeText(text)` (or `defaultValue` alone);
 * `onSubmitEditing` on Return (single line). `multiline` (with `rows`) is a text area,
 * `secureTextEntry` hides the text.
 */
export function TextInput(props) @{
  // Native hosts send `submit` for the keyboard's return key and a hardware Enter, also while an
  // IME word is unfinished (Android sends keydown as `Process` then); the web has keydown.
  const submit = (e) => {
    if (props.onSubmitEditing) submitOnKey(e, (text) => props.onSubmitEditing({ text }));
  };
  const nativeSubmit = (e) => props.onSubmitEditing?.({ text: e?.target?.value ?? e?.nativeEvent?.text ?? '' });
  @if (WEB && props.multiline) {
    <textarea
      class="bake-ui-textinput"
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      rows={props.rows}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect == null ? undefined : props.autoCorrect ? 'on' : 'off'}
      inputMode={props.inputMode}
      enterKeyHint={props.enterKeyHint}
      autoComplete={props.autoComplete}
      aria-label={props.accessibilityLabel}
      style={plainStyle(props.style, 'TextInput')}
      hidden={props.hidden}
      data-testid={props.testID}
      onInput={(e) => props.onChangeText?.(e.target.value)}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
    ></textarea>
  } @else if (WEB) {
    <input
      class="bake-ui-textinput"
      type={props.secureTextEntry ? 'password' : 'text'}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect == null ? undefined : props.autoCorrect ? 'on' : 'off'}
      inputMode={props.inputMode}
      enterKeyHint={props.enterKeyHint}
      autoComplete={props.autoComplete}
      aria-label={props.accessibilityLabel}
      style={plainStyle(props.style, 'TextInput')}
      hidden={props.hidden}
      data-testid={props.testID}
      onInput={(e) => props.onChangeText?.(e.target.value)}
      onKeyDown={submit}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
    />
  } @else {
    <bake-textinput
      multiline={props.multiline === true}
      numberOfLines={props.rows}
      class="bake-ui-textinput"
      secureTextEntry={!props.multiline && props.secureTextEntry}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect == null ? undefined : props.autoCorrect ? 'on' : 'off'}
      inputMode={props.inputMode}
      enterKeyHint={props.enterKeyHint}
      autoComplete={props.autoComplete}
      aria-label={props.accessibilityLabel}
      style={plainStyle(props.style, 'TextInput')}
      hidden={props.hidden}
      data-testid={props.testID}
      onInput={(e) => props.onChangeText?.(e.target.value)}
      onSubmit={props.multiline || !props.onSubmitEditing ? undefined : nativeSubmit}
      onFocus={() => props.onFocus?.()}
      onBlur={() => props.onBlur?.()}
    />
  }
}

export function BottomSheet(props) @{
  const dismiss = () => props.onIsPresentedChange(false);
  <Modal visible={props.isPresented}
    backdropColor={WEB ? 'rgba(0, 0, 0, 0.1)' : 'rgba(0, 0, 0, 0.2)'}
    onRequestClose={dismiss} onPressOutside={dismiss}
    style={{ justifyContent: 'flex-end' }}>
    @if (WEB) {
      <div role="dialog" class="bake-ui-sheet" aria-label={props.accessibilityLabel} style={{ backgroundColor: 'Canvas' }}>{props.children}</div>
    } @else {
      <bake-container role="dialog" class="bake-ui-sheet" aria-modal="true" aria-label={props.accessibilityLabel}>
        <bake-scroll class="bake-ui-sheet-body">{props.children}</bake-scroll>
      </bake-container>
    }
  </Modal>
}
