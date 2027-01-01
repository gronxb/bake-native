export * from '@bake-native/core';
export * from './keyboard.js';
import type { KeyboardState, StyleSheetStatic } from '@bake-native/core';

export const StyleSheet: StyleSheetStatic;

export function useAlert(): import('@bake-native/core').AlertStatic;
export function useAppState(): import('@bake-native/core').AppStateStatic;
export function useKeyboardState(): KeyboardState;
export function useWindowDimensions(): {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly fontScale: number;
};

export {
  List,
  type ListHandle,
  type ListLayout,
  type ListProps,
  type ListRenderItem,
  type ListScrollEvent,
} from './list.js';
export {
  Image,
  SafeAreaView,
  Text,
  View,
  type AccessibilityValue,
  type ImageLoadEvent,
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
  type KeyboardEventLike,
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

/** Mount first in an overlay window. The desktop host keeps the window controls. */
export type WindowTitleBarProps = Pick<import('./view.js').ViewProps, 'children' | 'style' | 'className' | 'testID'>;
type TitleBarSection = (props: WindowTitleBarProps) => import('octane/jsx-runtime').JSX.Element;
export const Window: {
  TitleBar: TitleBarSection & { Leading: TitleBarSection; Center: TitleBarSection; Trailing: TitleBarSection };
};
