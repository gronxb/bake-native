export * from '@bake-native/core';
export * from './keyboard.js';
import type { KeyboardState, StyleSheetStatic } from '@bake-native/core';

export const StyleSheet: StyleSheetStatic;

/** A new, empty transform (`none`); chain `translate` / `rotate` / `scale` onto it, with numbers or signals. */
export function transform(): import('./style-types.js').OctaneTransform;

export function useAlert(): import('@bake-native/core').AlertStatic;
export function useAppState(): import('@bake-native/core').AppStateStatic;
export function useKeyboardState(): KeyboardState;
export function useWindowDimensions(): {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly fontScale: number;
};

export { List, type ListHandle, type ListProps, type ListRenderItem, type ListScrollEvent } from './list.js';
export {
  Image,
  SafeAreaView,
  Text,
  View,
  type AccessibilityValue,
  type ImageProps,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type SafeAreaEdge,
  type SafeAreaViewProps,
  type TextProps,
  type ViewProps,
} from './view.js';
export {
  ActivityIndicator,
  Chart,
  CustomView,
  defineCustomView,
  ImageBackground,
  KeyboardAvoidingView,
  KeyboardStickyView,
  Modal,
  Overlay,
  type OverlayProps,
  Pressable,
  ScrollView,
  Switch,
  TextInput,
  TouchableHighlight,
  TouchableOpacity,
  type ActivityIndicatorProps,
  type ChartProps,
  type CustomViewEvent,
  type CustomViewProps,
  type DefineCustomViewSpec,
  type DefinedCustomViewComponent,
  type ImageBackgroundProps,
  type KeyboardAvoidingViewProps,
  type KeyboardStickyViewOffset,
  type KeyboardStickyViewProps,
  type ModalProps,
  type PressEvent,
  type PressableProps,
  type PressableStateCallbackType,
  type ScrollViewHandle,
  type ScrollViewProps,
  type SwitchProps,
  type TextInputHandle,
  type TextInputProps,
  type TouchableHighlightProps,
  type TouchableOpacityProps,
} from './components.js';
export { Slider, type SliderProps } from './ui/index.js';
export type WebViewProps = import('@bake-native/core/host').WebViewProps &
  Pick<import('./view.js').ViewProps, 'style' | 'class' | 'className' | 'nativeID' | 'testID' | 'accessibilityLabel'>;
export function WebView(props: WebViewProps): import('octane/jsx-runtime').JSX.Element;
export function Svg(
  props: import('octane/jsx-runtime').JSX.IntrinsicElements['svg'],
): import('octane/jsx-runtime').JSX.Element;
