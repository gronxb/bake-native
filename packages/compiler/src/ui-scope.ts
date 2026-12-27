// @bake-native/octane/ui v0.1: what the Universal layer has, after @expo/ui's Universal components
// (`@expo/ui`). One table for the build check (uiIssues), the unit tests and the
// docs: a component or prop that is not here is a build error on every target, never a silent
// no-op. Names and prop names are @expo/ui's; Header and TabBar are BakeNative's navigation chrome.

export interface UiComponentSpec {
  props: string[];
  values?: Record<string, string[]>;
}

const COMMON = ['testID', 'style', 'hidden'];

/**
 * component -> { props: [names], values?: { prop: [allowed string literals] } }.
 * `children` is listed where the component takes children.
 */
export const UI_COMPONENTS: Record<string, UiComponentSpec> = {
  Host: { props: ['children', 'matchContents', 'colorScheme', ...COMMON], values: { colorScheme: ['light', 'dark'] } },
  BottomSheet: { props: ['children', 'isPresented', 'onIsPresentedChange', 'preventDismiss', 'accessibilityLabel'] },
  Column: { props: ['children', 'spacing', 'alignment', ...COMMON], values: { alignment: ['start', 'center', 'end'] } },
  Row: { props: ['children', 'spacing', 'alignment', ...COMMON], values: { alignment: ['start', 'center', 'end'] } },
  Spacer: { props: ['size', 'flexible', 'testID'] },
  Text: { props: ['children', 'textStyle', 'numberOfLines', ...COMMON] },
  Button: {
    props: ['children', 'label', 'onPress', 'variant', 'disabled', ...COMMON],
    values: { variant: ['filled', 'outlined', 'text'] },
  },
  Switch: { props: ['value', 'onValueChange', 'label', 'disabled', 'testID'] },
  Checkbox: { props: ['value', 'onValueChange', 'label', 'disabled', 'testID'] },
  Slider: {
    values: { appearance: ['native'] },
    props: [
      'appearance',
      'value',
      'onValueChange',
      'min',
      'max',
      'step',
      'disabled',
      'accessibilityLabel',
      'aria-hidden',
      'testID',
      'style',
      'class',
      'className',
    ],
  },
  Picker: {
    props: [
      'children',
      'class',
      'selectedValue',
      'onValueChange',
      'appearance',
      'enabled',
      'accessibilityLabel',
      'testID',
    ],
    values: { appearance: ['menu', 'wheel', 'native'] },
  },
  'Picker.Item': { props: ['label', 'value'] },
  TextInput: {
    props: [
      'value',
      'defaultValue',
      'onChangeText',
      'placeholder',
      'secureTextEntry',
      'multiline',
      'rows',
      'maxLength',
      'autoCapitalize',
      'autoCorrect',
      'inputMode',
      'enterKeyHint',
      'autoComplete',
      'onSubmitEditing',
      'onFocus',
      'onBlur',
      'accessibilityLabel',
      ...COMMON,
    ],
    values: {
      autoCapitalize: ['none', 'characters', 'words', 'sentences'],
      inputMode: ['none', 'text', 'decimal', 'numeric', 'tel', 'search', 'email', 'url'],
      enterKeyHint: ['enter', 'done', 'go', 'next', 'previous', 'search', 'send'],
    },
  },
  // Navigation chrome (not in @expo/ui): the screen's header and tab bar (ui/header.tsrx,
  // ui/tab-bar.tsrx).
  Header: {
    props: [
      'title',
      'subtitle',
      'largeTitle',
      'transparent',
      'blurEffect',
      'backgroundColor',
      'tintColor',
      'titleColor',
      'shadowVisible',
      'backTitle',
      'hidden',
      'leftItems',
      'rightItems',
      'onItemPress',
    ],
  },
  TabBar: {
    props: [
      'tabs',
      'selected',
      'onSelect',
      'tintColor',
      'inactiveTintColor',
      'backgroundColor',
      'labeled',
      'hidden',
      'minimizeBehavior',
    ],
    values: { minimizeBehavior: ['automatic', 'never', 'onScrollDown', 'onScrollUp'] },
  },
};

/** `style` keys a component inside a Host takes on iOS, where SwiftUI draws the Host's
 *  tree (ui/swift.js maps them to modifiers): padding, size, opacity, background and corner
 *  radius, lengths in px. Another key, or a style that is not an object literal, is a build error
 *  on ios (ui-style). The Host's own `style` is CSS (it places the Host). */
export const UI_SWIFT_STYLE_KEYS: string[] = [
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'opacity',
  'backgroundColor',
  'borderRadius',
];

/** Other exports of @bake-native/octane/ui (not components). */
export const UI_EXPORTS: string[] = ['TAB_ICONS'];

/** @expo/ui Universal exports that @bake-native/octane/ui does not have yet (a later release): a clear
 *  build error instead of a missing export. */
export const UI_LATER: Record<string, string> = {
  Collapsible: 'a Pressable and conditional content',
  FieldGroup: 'Column with your own section styles',
  Icon: 'an inline <svg>',
  List: 'Column, or List from @bake-native/octane',
  ListItem: 'Row',
  RNHostView: 'plain elements next to the Host (Universal components are elements on web and Windows)',
  OctaneView: 'plain elements next to the Host',
  ScrollView: 'ScrollView from @bake-native/octane',
  useNativeState: 'useState from octane (state is controlled from JS: value + onChangeText)',
};

/** A control that the root of a renderer package exports. */
export interface UiRootSpec extends UiComponentSpec {
  /** Its name as a lowercase tag. */
  tag: string;
  /** It also takes every `aria-*` and `data-*` attribute. */
  attributes?: true;
}

/** Slider is the component of /ui. Switch is another one there: it has no label and takes the props of a primitive. */
export const UI_ROOT: Record<string, UiRootSpec> = {
  Slider: { tag: 'slider', ...UI_COMPONENTS.Slider },
  Switch: {
    tag: 'switch',
    attributes: true,
    props: [
      'value',
      'onValueChange',
      'disabled',
      'hidden',
      'name',
      'formValue',
      'style',
      'class',
      'className',
      'testID',
      'nativeID',
      'role',
      'accessible',
      'accessibilityLabel',
      'accessibilityHint',
      'accessibilityRole',
      'accessibilityState',
      'accessibilityValue',
      'accessibilityLiveRegion',
      'accessibilityElementsHidden',
      'importantForAccessibility',
    ],
  },
};

const SLIDER_COLORS = 'no color prop: each platform draws the slider in its own colors';

/** Props @expo/ui has that @bake-native/octane/ui does not (yet), with what to use instead. */
export const UI_PROPS_LATER: Record<string, string> = {
  modifiers: 'style (platform modifiers are in @bake-native/octane/swift-ui)',
  onAppear: 'useEffect in the component that renders it',
  onDisappear: 'the cleanup of a useEffect',
  editable:
    'render the value as Text (TextInput has no read-only state in v0.1; Button, Switch, Checkbox and Slider take `disabled`, Picker takes `enabled`)',
  readOnly: 'render the value as Text',
  autoFocus: 'nothing yet (focus is not moved on mount on native targets)',
  snapPoints: 'BottomSheet sizes itself to its content',
  'aria-label': 'accessibilityLabel',
  minimumValue: 'min',
  maximumValue: 'max',
  onSlidingComplete: 'onValueChange (it runs for every new value)',
  minimumTrackTintColor: SLIDER_COLORS,
  maximumTrackTintColor: SLIDER_COLORS,
  thumbTintColor: SLIDER_COLORS,
};

// ---------------------------------------------------------------- @bake-native/octane/swift-ui

/** The import paths of the SwiftUI components (one module). */
export const SWIFT_UI_MODULES: string[] = ['@bake-native/octane/ui/swift-ui'];

/** Targets SwiftUI draws on. On the web the components render HTML approximations; on every
 *  other target a SwiftUI component left in the bundle is a build error (ui-swift-ui-target). */
export const SWIFT_UI_TARGETS: string[] = ['ios'];

/** What to use instead of @bake-native/octane/swift-ui on a target SwiftUI does not draw on. */
export const SWIFT_UI_INSTEAD =
  "the Universal components of `@bake-native/octane/ui` (every target), or render the SwiftUI screen only in a branch on import.meta.env.BAKE_TARGET ('ios') and something else on the other targets";

/** Props of @bake-native/octane/swift-ui components that are not drawn on iOS (@expo/ui has
 *  them), with what to use instead: a build error (ui-swift-ui-prop) on every target. */
export const SWIFT_UI_PROPS_LATER: Record<string, Record<string, string>> = {
  Host: {
    ignoreSafeArea:
      "the ignoresSafeArea() modifier on the Host's content (`modifiers={[ignoresSafeArea()]}`); the Host itself is laid out by CSS, so give it the size you want",
  },
};

export const UI_SCOPE = {
  UI_COMPONENTS,
  UI_ROOT,
  UI_SWIFT_STYLE_KEYS,
  UI_EXPORTS,
  UI_LATER,
  UI_PROPS_LATER,
  SWIFT_UI_MODULES,
  SWIFT_UI_TARGETS,
  SWIFT_UI_INSTEAD,
  SWIFT_UI_PROPS_LATER,
};
