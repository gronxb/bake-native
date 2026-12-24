import * as E from './elements.tsrx';
import * as SwiftUI from './swift-host.tsrx';

// @bake-native/octane/ui: the Universal components, after @expo/ui's Universal layer (`@expo/ui`): the
// same names, props and meaning, one component tree for every target.
//
//   import { Host, Column, Row, Text, Button, Switch, Slider, Picker, TextInput, Header, TabBar } from '@bake-native/octane/ui';
//
//   <Host>
//     <Column spacing={12}>
//       <Text textStyle={{ fontSize: 17, fontWeight: 'bold' }}>Settings</Text>
//       <Switch label="Notifications" value={on} onValueChange={setOn} />
//       <Button label="Save" variant="filled" onPress={save} />
//     </Column>
//   </Host>
//
// State is controlled from JS: every control shows the value you pass (`value`, `selectedValue`)
// and reports a change through its callback (`onValueChange`, `onChangeText`); render the new
// value to apply it.
//
// v0.1 has the controls the repository already draws on every target (Button, Switch, Checkbox,
// Slider, Picker, TextInput), the layout they sit in (Host, Column, Row, Spacer, Text) and the
// navigation chrome (Header, TabBar). Anything else from @expo/ui, and any prop not listed in
// ui/scope.js, is a build error (`bake build`, every target).
//
// Rendering, per target (chosen here at module level, so each bundle has one implementation):
// - iOS: a Host hands its tree to SwiftUI (swift-host.tsrx: the `swiftui-*` nodes of
//   @bake-native/octane/ui/swift-ui). Column is a VStack, Button a Button with a button style, Switch a
//   Toggle, Picker a Picker with a picker style, and so on (docs: Universal UI, "Platform
//   hosts"). The same callbacks fire with the same arguments and values stay controlled from JS;
//   the Host's tree is on the first screen, before JS. Outside a Host the components are elements.
// - Web, macOS, Windows: elements and CSS (elements.tsrx, ui.css), the same pixels on all. Switch,
//   Checkbox, Slider and the Picker's field are drawn with CSS, not as the platform's form
//   controls (whose sizes differ).
// - Android: the same elements for now (Slider there is the platform's range control,
//   slider.tsrx). Its Jetpack Compose host is a later release.
// Header is the platform's navigation bar where there is one and a CSS header on the web; TabBar
// is the platform's tab bar where there is one and a CSS bar on web and Windows.

const SWIFT_UI = import.meta.env.BAKE_TARGET === 'ios';

/**
 * The root of a Universal tree. A block box sized by its CSS (`style`); `matchContents` makes it
 * as large as its content. `colorScheme` ('light' | 'dark') forces the scheme of its content.
 */
export const Host = SWIFT_UI ? SwiftUI.Host : E.Host;
export const BottomSheet = SWIFT_UI ? SwiftUI.BottomSheet : E.BottomSheet;
/** Children top to bottom, `spacing` apart; `alignment` ('start' | 'center' | 'end') is horizontal. */
export const Column = SWIFT_UI ? SwiftUI.Column : E.Column;
/** Children left to right, `spacing` apart; `alignment` ('start' | 'center' | 'end') is vertical. */
export const Row = SWIFT_UI ? SwiftUI.Row : E.Row;
/** Empty space: `size` (fixed, along the stack) or `flexible` (takes the free space). */
export const Spacer = SWIFT_UI ? SwiftUI.Spacer : E.Spacer;
/** Text: `textStyle` { color, fontFamily, fontSize, fontWeight, letterSpacing, lineHeight, textAlign }, `numberOfLines`. */
export const Text = SWIFT_UI ? SwiftUI.Text : E.Text;
/** A button: `label` (or children), `onPress`, `variant` 'filled' (default) | 'outlined' | 'text'. */
export const Button = SWIFT_UI ? SwiftUI.Button : E.Button;
/** An on / off switch with an optional `label`. Controlled: `value` + `onValueChange(value)`. */
export const Switch = SWIFT_UI ? SwiftUI.Switch : E.Switch;
/** A checkbox with an optional `label`. Controlled: `value` + `onValueChange(value)`. */
export const Checkbox = SWIFT_UI ? SwiftUI.Checkbox : E.Checkbox;
/** A value from `min` to `max` (0 to 1 by default) in `step`s. Controlled: `value` + `onValueChange(value)`. */
export const Slider = SWIFT_UI ? SwiftUI.Slider : E.Slider;
/** A choice among `Picker.Item`s. Controlled: `selectedValue` + `onValueChange(value)`; `appearance` 'menu' | 'wheel'. */
export const Picker = SWIFT_UI ? SwiftUI.Picker : E.Picker;
/** One option of a Picker (`label`, `value`). */
export const PickerItem = SWIFT_UI ? SwiftUI.PickerItem : E.PickerItem;
/** A text field. Controlled: `value` + `onChangeText(text)` (or `defaultValue` alone). */
export const TextInput = SWIFT_UI ? SwiftUI.TextInput : E.TextInput;

// ---------------------------------------------------------------- navigation chrome

// Header: the screen's header (ui/header.tsrx): the platform's navigation bar on iOS, macOS,
// Android and Windows, a CSS header on the web.
// TabBar: the screen's tab bar: the platform's tab bar on iOS, macOS and Android
// (ui/native-tab-bar.tsrx), the same CSS bar on web and Windows (ui/tab-bar.tsrx).
export { Header } from './header.tsrx';
export { TabBar } from './tab-bar.tsrx';
export { TAB_ICONS } from '@bake-native/core/host';
