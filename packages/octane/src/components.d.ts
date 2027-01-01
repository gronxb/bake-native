import type { ScrollMotionEvent } from '@bake-native/core/host';
import type { Ref } from 'octane';
import type { JSX } from 'octane/jsx-runtime';
import type { StyleProp, TextStyle, ViewStyle } from '@bake-native/core';
import type { ViewProps } from './view.js';

type OctaneStyle<T> = StyleProp<T> | JSX.IntrinsicElements['div']['style'];

export interface ImageBackgroundProps extends ViewProps {
  source?: string | { uri: string } | null;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  imageStyle?: OctaneStyle<ViewStyle>;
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
  style?: OctaneStyle<ViewStyle> | ((state: PressableStateCallbackType) => OctaneStyle<ViewStyle>);
  children?: JSX.IntrinsicElements['div']['children'] | ((state: PressableStateCallbackType) => unknown);
  onPress?: (event: PressEvent) => void;
  onLongPress?: (event: PressEvent) => void;
  delayLongPress?: number;
  onPressIn?: (event: unknown) => void;
  onPressOut?: (event: unknown) => void;
  disabled?: boolean;
}

export interface TouchableOpacityProps extends Omit<PressableProps, 'style' | 'children'> {
  style?: OctaneStyle<ViewStyle>;
  children?: JSX.IntrinsicElements['div']['children'];
  activeOpacity?: number;
}

export interface TouchableHighlightProps extends Omit<PressableProps, 'style' | 'children'> {
  style?: OctaneStyle<ViewStyle>;
  children?: JSX.IntrinsicElements['div']['children'];
  underlayColor?: string;
}

export interface ScrollViewHandle {
  scrollTo(options?: { x?: number; y?: number; animated?: boolean }): void;
  scrollToEnd(options?: { animated?: boolean }): void;
  getScrollableNode(): unknown;
}

export interface ScrollViewProps extends ViewProps {
  horizontal?: boolean;
  contentContainerStyle?: OctaneStyle<ViewStyle>;
  onScroll?: (event: unknown) => void;
  pagingEnabled?: boolean;
  snapToInterval?: number;
  onScrollBeginDrag?: (event: ScrollMotionEvent) => void;
  onScrollEndDrag?: (event: ScrollMotionEvent) => void;
  onMomentumScrollEnd?: (event: ScrollMotionEvent) => void;
  showsHorizontalScrollIndicator?: boolean;
  showsVerticalScrollIndicator?: boolean;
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

export interface TextInputHandle {
  focus(): void;
  blur(): void;
}

export interface TextInputProps extends Omit<ViewProps, 'children' | 'ref' | 'aria-hidden' | 'style'> {
  ref?: Ref<TextInputHandle>;
  style?: OctaneStyle<TextStyle>;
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
  /** Browser form group and submission value, independent of the checked state. */
  name?: string;
  formValue?: string;
  value?: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
}

export interface ActivityIndicatorProps extends Omit<ViewProps, 'children' | 'ref' | 'aria-hidden'> {
  animating?: boolean;
  size?: 'small' | 'large' | number;
  color?: string;
}

export interface ModalProps extends Omit<ViewProps, 'ref' | 'aria-hidden' | 'hidden'> {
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
  readonly name: string;
  readonly typeId?: number;
  /** Props copied to the native payload unless serializePayload is provided. */
  readonly props?: readonly (keyof Props & string)[];
  /** Native event names. For example, select calls onSelect(detail) unless onEvent is provided. */
  readonly events?: readonly CustomEventName<keyof Props>[];
  readonly serializePayload?: (props: Props) => unknown;
  readonly onEvent?: (event: CustomViewEvent<Record<string, unknown> | null>, props: Props) => void;
  /** Render the web implementation when running on `web`. It gets every prop: put `hidden` on its element. */
  readonly renderWeb?: (props: Props, ref: unknown) => JSX.Element | string | null;
}

export type DefinedCustomViewComponent<Props extends ViewProps = ViewProps> = ((props: Props) => JSX.Element | null) & {
  displayName?: string;
  readonly customTypeId: number;
};

export interface KeyboardAvoidingViewProps extends ViewProps {
  behavior?: 'height' | 'position' | 'padding';
  keyboardVerticalOffset?: number;
  enabled?: boolean;
  contentContainerStyle?: OctaneStyle<ViewStyle>;
}

export interface KeyboardStickyViewOffset {
  closed?: number;
  opened?: number;
}

export interface KeyboardStickyViewProps extends ViewProps {
  offset?: KeyboardStickyViewOffset;
  enabled?: boolean;
}

export function ImageBackground(props: ImageBackgroundProps): JSX.Element;
export function KeyboardAvoidingView(props: KeyboardAvoidingViewProps): JSX.Element;
export function KeyboardStickyView(props: KeyboardStickyViewProps): JSX.Element;
export function Pressable(props: PressableProps): JSX.Element;
export function TouchableOpacity(props: TouchableOpacityProps): JSX.Element;
export function TouchableHighlight(props: TouchableHighlightProps): JSX.Element;
export function ScrollView(props: ScrollViewProps): JSX.Element;
export function TextInput(props: TextInputProps): JSX.Element;
export function Switch(props: SwitchProps): JSX.Element;
export function ActivityIndicator(props: ActivityIndicatorProps): JSX.Element;
export function Modal(props: ModalProps): JSX.Element;
export type OverlayProps = ModalProps;
export function Overlay(props: OverlayProps): JSX.Element;
export function Chart(props: ChartProps): JSX.Element;
export function CustomView(props: CustomViewProps): JSX.Element;
export function defineCustomView<Props extends ViewProps = ViewProps>(
  spec: DefineCustomViewSpec<Props>,
): DefinedCustomViewComponent<Props>;
