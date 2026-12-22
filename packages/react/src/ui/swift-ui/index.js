import { createElement, useContext } from 'react';
import { Slider as UniversalSlider } from '../elements.js';
import { InSwiftHost } from '../swift-context.js';

const mac = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ === 'mac';

export {
  accessibilityLabel,
  background,
  bold,
  buttonBorderShape,
  buttonStyle,
  clipShape,
  contentShape,
  controlSize,
  cornerRadius,
  disabled,
  environment,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  ignoresSafeArea,
  interactiveDismissDisabled,
  italic,
  labelsHidden,
  labelStyle,
  lineLimit,
  listRowBackground,
  listStyle,
  monospacedDigit,
  multilineTextAlignment,
  navigationBarTitleDisplayMode,
  navigationTitle,
  opacity,
  padding,
  pickerStyle,
  presentationBackgroundInteraction,
  presentationDetents,
  presentationDragIndicator,
  scrollContentBackground,
  shadow,
  tag,
  tint,
  toggleStyle,
  toolbarBackground,
  toolbarColorScheme,
  toolbarVisibility,
} from '@bake-native/core/host';

function useSwiftElement(tag, props) {
  if (!useContext(InSwiftHost)) {
    throw new Error(
      `[ui-swift-ui-host] <${tag}> needs a SwiftUI Host. Wrap this screen's SwiftUI content in <Host> from @bake-native/react/ui/swift-ui.`,
    );
  }
  return createElement(tag, props);
}

function element(tag) {
  return function SwiftUIElement(props) {
    return useSwiftElement(tag, props);
  };
}

export function Host({ class: cssClass, className = cssClass, matchContents = false, children, ...props }) {
  return createElement(
    'swiftui-host',
    { ...props, className, matchContents },
    createElement(InSwiftHost.Provider, { value: true }, children),
  );
}

export const VStack = element('swiftui-vstack');
export const HStack = element('swiftui-hstack');
export const ZStack = element('swiftui-zstack');
export const ArrangementView = element('swiftui-arrangementview');
export const Spacer = element('swiftui-spacer');
export const Divider = element('swiftui-divider');
export const Group = element('swiftui-group');
export const ScrollView = element('swiftui-scrollview');
export const GlassEffectContainer = element('swiftui-glasseffectcontainer');
export const Text = element('swiftui-text');
export const Label = element('swiftui-label');
export const ContentUnavailableView = element('swiftui-contentunavailableview');
export const LabeledContent = element('swiftui-labeledcontent');
export const Link = element('swiftui-link');
export const Image = element('swiftui-image');
export const ProgressView = element('swiftui-progressview');
export const Menu = element('swiftui-menu');
export const ContextMenuTrigger = element('swiftui-contextmenutrigger');
export const ContextMenuItems = element('swiftui-contextmenuitems');
export const ContextMenuPreview = element('swiftui-contextmenupreview');
export const ContextMenu = Object.assign(element('swiftui-contextmenu'), {
  Trigger: ContextMenuTrigger,
  Items: ContextMenuItems,
  Preview: ContextMenuPreview,
});
export const Form = element('swiftui-form');
export const List = element('swiftui-list');
export const Section = element('swiftui-section');
export const SwipeActions = element('swiftui-swipeactions');
export const SwipeActionGroup = element('swiftui-swipeactiongroup');
export const NavigationStack = element('swiftui-navigationstack');
export const ToolbarItem = element('swiftui-toolbaritem');
export const Tab = element('swiftui-tab');

const field = (callback, name) => callback && ((event) => callback(event[name]));
const action = (callback) => callback && (() => callback());

export function Button({ onPress, ...props }) {
  return useSwiftElement('swiftui-button', { ...props, onPress: action(onPress) });
}

export function Toggle({ isOn = false, onIsOnChange, ...props }) {
  return useSwiftElement('swiftui-toggle', { ...props, isOn, onIsOnChange: field(onIsOnChange, 'isOn') });
}

export function Slider({ value = 0, min = 0, max = 1, onValueChange, ...props }) {
  if (mac) {
    return createElement(UniversalSlider, {
      value,
      min,
      max,
      step: props.step,
      accessibilityLabel: props.label,
      onValueChange,
    });
  }
  return useSwiftElement('swiftui-slider', { ...props, value, min, max, onValueChange: field(onValueChange, 'value') });
}

export function Picker({ onSelectionChange, ...props }) {
  return useSwiftElement('swiftui-picker', { ...props, onSelectionChange: field(onSelectionChange, 'selection') });
}

function useTextField(tag, { text = '', onTextChange, onSubmit, ...props }) {
  return useSwiftElement(tag, {
    ...props,
    text,
    onTextChange: field(onTextChange, 'text'),
    onSubmit: action(onSubmit),
  });
}
export function TextField(props) {
  return useTextField('swiftui-textfield', props);
}
export function SecureField(props) {
  return useTextField('swiftui-securefield', props);
}

export function BottomSheet({ isPresented = false, fitToContents = false, onIsPresentedChange, onDismiss, ...props }) {
  return useSwiftElement('swiftui-bottomsheet', {
    ...props,
    isPresented,
    fitToContents,
    onIsPresentedChange: field(onIsPresentedChange, 'isPresented'),
    onDismiss: action(onDismiss),
  });
}

export function TabView({ onSelectionChange, ...props }) {
  return useSwiftElement('swiftui-tabview', { ...props, onSelectionChange: field(onSelectionChange, 'selection') });
}

export function BakeView({ children, class: cssClass, className = cssClass, style }) {
  return useSwiftElement('swiftui-bakeview', {
    children: createElement(
      InSwiftHost.Provider,
      { value: false },
      createElement('bake-container', { className, style }, children),
    ),
  });
}
