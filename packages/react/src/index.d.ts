import type { ScrollMotionEvent } from '@bake-native/core/host';
import type { ReactElement, ReactNode, Ref } from 'react';
import type {
  KeyboardState,
  SafeAreaEdge,
  StyleProp,
  StyleSheetStatic,
  TextStyle,
  ViewRef,
  ViewStyle,
} from '@bake-native/core';
export * from './keyboard.js';
export * from './rn-tier1.js';

export * from '@bake-native/core';

export const StyleSheet: StyleSheetStatic;

type AccessibilityRole =
  | 'none'
  | 'presentation'
  | 'button'
  | 'header'
  | 'heading'
  | 'image'
  | 'img'
  | 'link'
  | 'text'
  | 'alert'
  | 'alertdialog'
  | 'dialog'
  | 'status'
  | 'log'
  | 'tooltip'
  | 'checkbox'
  | 'combobox'
  | 'listbox'
  | 'option'
  | 'list'
  | 'listitem'
  | 'menu'
  | 'menuitem'
  | 'menuitemcheckbox'
  | 'menuitemradio'
  | 'progressbar'
  | 'meter'
  | 'radio'
  | 'radiogroup'
  | 'search'
  | 'searchbox'
  | 'spinbutton'
  | 'switch'
  | 'tab'
  | 'tablist'
  | 'tabpanel'
  | 'toolbar'
  | 'adjustable'
  | 'slider'
  | 'textbox'
  | 'navigation'
  | 'main'
  | 'banner'
  | 'contentinfo'
  | 'region'
  | 'complementary'
  | 'form'
  | 'article'
  | 'separator'
  | 'group'
  | 'table'
  | 'grid'
  | 'row'
  | 'cell'
  | 'gridcell'
  | 'columnheader'
  | 'paragraph'
  | 'figure'
  | 'note';

export interface AccessibilityValue {
  min?: number;
  max?: number;
  now?: number;
  text?: string;
}

export interface LayoutRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LayoutChangeEvent {
  readonly type: 'layout';
  readonly nativeEvent: { readonly layout: LayoutRectangle; readonly target: number | null };
}

/** What `onKeyDown` and `onKeyUp` handlers receive. `KeyboardEvent` is the software keyboard event of `Keyboard`. */
export interface KeyboardEventLike {
  readonly key?: string;
  readonly code?: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly isComposing?: boolean;
  readonly repeat?: boolean;
  readonly defaultPrevented?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

interface StandardProps extends Pick<
  import('react').DOMAttributes<Element>,
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onPointerEnter'
  | 'onPointerLeave'
  | 'onAnimationStart'
  | 'onAnimationEnd'
  | 'onTransitionEnd'
  | 'onScroll'
  | 'onWheel'
  | 'onFocus'
  | 'onBlur'
  | 'onClick'
> {
  id?: string;
  tabIndex?: number;
  onKeyDown?: (event: KeyboardEventLike) => void;
  onKeyUp?: (event: KeyboardEventLike) => void;
  [key: `aria-${string}`]: string | number | boolean | undefined;
  [key: `data-${string}`]: string | number | boolean | null | undefined;
}

export interface ViewProps extends StandardProps {
  /** The view's `ViewRef`: `setTransform`, `setOpacity`, and `measureInWindow`. */
  ref?: Ref<ViewRef>;
  onLayout?: (event: LayoutChangeEvent) => void;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
  nativeID?: string;
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: {
    busy?: boolean;
    checked?: boolean | 'mixed';
    disabled?: boolean;
    expanded?: boolean;
    selected?: boolean;
  };
  accessibilityValue?: AccessibilityValue;
  accessibilityLiveRegion?: 'none' | 'polite' | 'assertive';
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: 'auto' | 'yes' | 'no' | 'no-hide-descendants';
  role?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-description'?: string;
  'aria-disabled'?: boolean | 'true' | 'false';
  'aria-checked'?: boolean | 'true' | 'false' | 'mixed';
  'aria-pressed'?: boolean | 'true' | 'false' | 'mixed';
  'aria-expanded'?: boolean | 'true' | 'false';
  'aria-selected'?: boolean | 'true' | 'false';
  'aria-current'?: boolean | 'true' | 'false' | 'page' | 'step' | 'location' | 'date' | 'time';
  'aria-busy'?: boolean | 'true' | 'false';
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling';
  'aria-required'?: boolean | 'true' | 'false';
  'aria-haspopup'?: boolean | 'false' | 'true' | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog';
  'aria-live'?: 'off' | 'none' | 'polite' | 'assertive';
  'aria-modal'?: boolean | 'true' | 'false';
  'aria-level'?: number;
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
  /** Hides the view and its subtree from VoiceOver, TalkBack and other assistive technology, as on a `div`. */
  'aria-hidden'?: boolean | 'true' | 'false';
  /** Takes the element out of the page, as in HTML. A `display` of the app wins over it. */
  hidden?: boolean | '' | 'hidden';
}

export interface TextProps extends Omit<ViewProps, 'onLayout'> {
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  onPress?: (event: PressEvent) => void;
}

/** The event of `onLoad` and `onError` of an `<Image>`. As in HTML, the size of the file belongs to the image. */
export interface ImageLoadEvent {
  readonly type: 'load' | 'error';
  /** The size of the file in CSS px. It is 0 when the image failed or its size is not known. */
  readonly target: { readonly naturalWidth: number; readonly naturalHeight: number };
}

export interface ImageProps extends Omit<ViewProps, 'children' | 'onLayout' | 'onKeyDown' | 'ref' | 'aria-hidden'> {
  source?: string | { uri: string } | null;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  alt?: string;
  onLoad?: (event: ImageLoadEvent) => void;
  onError?: (event: ImageLoadEvent) => void;
}

export interface ImageBackgroundProps extends ViewProps {
  source?: string | { uri: string } | null;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  imageStyle?: StyleProp<ViewStyle>;
  alt?: string;
}

export interface PressEvent {
  readonly type: 'press';
  readonly nativeEvent: {
    readonly locationX?: number;
    readonly locationY?: number;
    readonly pageX?: number;
    readonly pageY?: number;
    readonly timestamp?: number;
  };
  /** Keeps the press, or the long press, from the elements around this one. */
  stopPropagation(): void;
}

export interface PressableStateCallbackType {
  readonly pressed: boolean;
}

export interface PressableProps extends Omit<ViewProps, 'style' | 'children'> {
  style?: StyleProp<ViewStyle> | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>);
  children?: ReactNode | ((state: PressableStateCallbackType) => ReactNode);
  onPress?: (event: PressEvent) => void;
  onLongPress?: (event: PressEvent) => void;
  delayLongPress?: number;
  onPressIn?: (event: unknown) => void;
  onPressOut?: (event: unknown) => void;
  disabled?: boolean;
}

export interface TouchableOpacityProps extends Omit<PressableProps, 'ref' | 'style' | 'children'> {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  activeOpacity?: number;
}

export interface TouchableHighlightProps extends Omit<PressableProps, 'ref' | 'style' | 'children'> {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  underlayColor?: string;
}

export interface ScrollViewHandle {
  scrollTo(options?: { x?: number; y?: number; animated?: boolean }): void;
  scrollToEnd(options?: { animated?: boolean }): void;
  getScrollableNode(): unknown;
}

export interface ScrollViewProps extends Omit<ViewProps, 'ref'> {
  ref?: Ref<ScrollViewHandle>;
  horizontal?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  onScroll?: (event: unknown) => void;
  pagingEnabled?: boolean;
  snapToInterval?: number;
  onScrollBeginDrag?: (event: ScrollMotionEvent) => void;
  onScrollEndDrag?: (event: ScrollMotionEvent) => void;
  onMomentumScrollEnd?: (event: ScrollMotionEvent) => void;
  showsHorizontalScrollIndicator?: boolean;
  showsVerticalScrollIndicator?: boolean;
}

export interface TextInputHandle {
  focus(): void;
  blur(): void;
}

export interface TextInputProps extends Omit<ViewProps, 'children' | 'ref' | 'aria-hidden'> {
  ref?: Ref<TextInputHandle>;
  style?: StyleProp<TextStyle>;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  placeholderTextColor?: string;
  editable?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  multiline?: boolean;
  numberOfLines?: number;
  secureTextEntry?: boolean;
  keyboardType?: string;
  returnKeyType?: string;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  maxLength?: number;
  /** Default width of a single-line field, in characters (HTML `size`, 20 when omitted). */
  size?: number;
  /** Receives the whole value after each edit, before onChange. */
  onChangeText?: (text: string) => void;
  /** Fires once per edit. Use onSubmitEditing for Return and onBlur for loss of focus. */
  onChange?: (event: { target: { value: string } }) => void;
  onKeyDown?: (event: KeyboardEventLike) => void;
  onSubmitEditing?: (event: { nativeEvent: { text: string } }) => void;
  onFocus?: (event: unknown) => void;
  onBlur?: (event: unknown) => void;
}

export interface SwitchProps extends Omit<ViewProps, 'children' | 'ref' | 'aria-hidden'> {
  value?: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
}

export interface ActivityIndicatorProps extends Omit<ViewProps, 'children' | 'ref' | 'aria-hidden'> {
  animating?: boolean;
  size?: 'small' | 'large' | number;
  color?: string;
}

export interface ModalProps extends Omit<ViewProps, 'ref' | 'aria-hidden' | 'hidden' | 'onLayout'> {
  level?: number;
  passThrough?: boolean;
  trapFocus?: boolean;
  onPressOutside?: () => void;
  backdropColor?: string;
  visible?: boolean;
  transparent?: boolean;
  onRequestClose?: () => void;
  onDismiss?: () => void;
  onKeyDown?: (event: KeyboardEventLike) => void;
}

export interface ChartProps extends Omit<ViewProps, 'hidden'> {
  points?: Float32Array | readonly number[];
  lineColor?: string;
}

export interface CustomViewEvent<Detail = unknown> {
  readonly type: string;
  readonly detail: Detail;
  readonly nativeEvent: unknown;
}

export interface CustomViewProps extends ViewProps {
  customTypeId?: number | string;
  customPayload?: unknown;
  onCustomEvent?: (event: CustomViewEvent) => void;
  [key: string]: unknown;
}

type CustomEventName<Key> = Key extends `on${infer Name}` ? Uncapitalize<Name> : never;

export interface DefineCustomViewSpec<Props extends ViewProps = ViewProps> {
  /** View name matching `BakeNativeCustomViewRegistry.register(name:)` on native hosts. */
  readonly name: string;
  /** Optional explicit numeric typeId override (defaults to `customViewTypeId(name)`). */
  readonly typeId?: number;
  /** Props copied to the native payload unless serializePayload is provided. */
  readonly props?: readonly (keyof Props & string)[];
  /** Native event names. For example, select calls onSelect(detail) unless onEvent is provided. */
  readonly events?: readonly CustomEventName<keyof Props>[];
  /** Convert typed component props into the JSON-serializable payload sent to `applyCustomPayload`. */
  readonly serializePayload?: (props: Props) => unknown;
  /** Handle typed native events emitted by `onCustomEvent` / `setCustomEventEmitter`. */
  readonly onEvent?: (event: CustomViewEvent<Record<string, unknown> | null>, props: Props) => void;
  /** Render the web implementation when running on `web`. It gets every prop: put `hidden` on its element. */
  readonly renderWeb?: (props: Props, ref: unknown) => ReactElement | string | null;
}

export type DefinedCustomViewComponent<Props extends ViewProps = ViewProps> = ((
  props: Props,
) => ReactElement | null) & {
  displayName?: string;
  readonly customTypeId: number;
};

export function View(props: ViewProps): ReactElement;
export interface SafeAreaViewProps extends ViewProps {
  /** Physical edges to pad. Defaults to all four. */
  edges?: readonly SafeAreaEdge[];
}
export function SafeAreaView(props: SafeAreaViewProps): ReactElement;
export interface KeyboardAvoidingViewProps extends ViewProps {
  behavior?: 'height' | 'position' | 'padding';
  keyboardVerticalOffset?: number;
  enabled?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
}
export function KeyboardAvoidingView(props: KeyboardAvoidingViewProps): ReactElement;
export interface KeyboardStickyViewOffset {
  closed?: number;
  opened?: number;
}
export interface KeyboardStickyViewProps extends ViewProps {
  offset?: KeyboardStickyViewOffset;
  enabled?: boolean;
}
export function KeyboardStickyView(props: KeyboardStickyViewProps): ReactElement;
export function Text(props: TextProps): ReactElement;
export function Image(props: ImageProps): ReactElement;
export function ImageBackground(props: ImageBackgroundProps): ReactElement;
export function Pressable(props: PressableProps): ReactElement;
export function TouchableOpacity(props: TouchableOpacityProps): ReactElement;
export function TouchableHighlight(props: TouchableHighlightProps): ReactElement;
export function ScrollView(props: ScrollViewProps): ReactElement;
export function TextInput(props: TextInputProps): ReactElement;
export function Switch(props: SwitchProps): ReactElement;
export function ActivityIndicator(props: ActivityIndicatorProps): ReactElement | null;
export function Modal(props: ModalProps): ReactElement | null;
export type OverlayProps = ModalProps;
export function Overlay(props: OverlayProps): ReactElement | null;
export function Chart(props: ChartProps): ReactElement;
export function CustomView(props: CustomViewProps): ReactElement;
export function defineCustomView<Props extends ViewProps = ViewProps>(
  spec: DefineCustomViewSpec<Props>,
): DefinedCustomViewComponent<Props>;
export function useAlert(): import('@bake-native/core').AlertStatic;
export function useAppState(): import('@bake-native/core').AppStateStatic;
export function useKeyboardState(): KeyboardState;
export function useWindowDimensions(): {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly fontScale: number;
};
export { List } from './list.js';
export type {
  ListHandle,
  ListLayout,
  ListProps,
  ListRenderItem,
  ListScrollEvent,
} from './list.js';
export { Slider, type SliderProps } from './ui/index.js';
export const Svg: 'svg';
export type WebViewProps = import('@bake-native/core/host').WebViewProps &
  Pick<ViewProps, 'style' | 'className' | 'nativeID' | 'testID' | 'accessibilityLabel'>;
export function WebView(props: WebViewProps): ReactElement;

/** Mount first in an overlay window. The desktop host keeps the window controls. */
export type WindowTitleBarProps = Pick<ViewProps, 'children' | 'style' | 'className' | 'testID'>;
type TitleBarSection = (props: WindowTitleBarProps) => ReactElement;
export const Window: {
  TitleBar: TitleBarSection & { Leading: TitleBarSection; Center: TitleBarSection; Trailing: TitleBarSection };
};
