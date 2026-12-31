import type { ReactNode } from 'react';

type Children = ReactNode;
type Style = Record<string, string | number | undefined>;
interface Common {
  testID?: string;
  style?: Style;
  hidden?: boolean;
}
type Alignment = 'start' | 'center' | 'end';

export interface HostProps extends Common {
  children?: Children;
  /** The content's own size instead of the CSS box's. */
  matchContents?: boolean;
  colorScheme?: 'light' | 'dark';
}
export declare function Host(props: HostProps): ReactNode;

/** A content-sized modal sheet. Update isPresented when the user dismisses it. */
export interface BottomSheetProps {
  isPresented: boolean;
  onIsPresentedChange: (isPresented: boolean) => void;
  /**
   * While true, a pull, Back, Escape and a press outside leave the sheet open, and `onIsPresentedChange` is not
   * called. Give the sheet a button that sets `isPresented` to false.
   */
  preventDismiss?: boolean;
  accessibilityLabel?: string;
  children?: Children;
}
export declare function BottomSheet(props: BottomSheetProps): ReactNode;

export interface StackProps extends Common {
  children?: Children;
  /** Space between children, in CSS px. */
  spacing?: number;
  /** Cross-axis alignment (default 'start'). */
  alignment?: Alignment;
}
export declare function Column(props: StackProps): ReactNode;
export declare function Row(props: StackProps): ReactNode;

export interface SpacerProps {
  size?: number;
  flexible?: boolean;
  testID?: string;
}
export declare function Spacer(props: SpacerProps): ReactNode;

export interface TextStyle {
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900';
  letterSpacing?: number;
  lineHeight?: number;
  textAlign?: 'left' | 'center' | 'right';
}
export interface TextProps extends Common {
  children?: Children;
  textStyle?: TextStyle;
  /** Lines before the text ends in an ellipsis: 1 is one line, N > 1 a CSS line clamp (`-webkit-line-clamp: N`, drawn as Chrome draws it on every target). */
  numberOfLines?: number;
}
export declare function Text(props: TextProps): ReactNode;

export interface ButtonProps extends Common {
  label?: string;
  children?: Children;
  onPress?: () => void;
  variant?: 'filled' | 'outlined' | 'text';
  disabled?: boolean;
}
export declare function Button(props: ButtonProps): ReactNode;

export interface ToggleProps {
  value?: boolean;
  onValueChange?: (value: boolean) => void;
  label?: string;
  disabled?: boolean;
  testID?: string;
}
export declare function Switch(props: ToggleProps): ReactNode;
export declare function Checkbox(props: ToggleProps): ReactNode;

export interface SliderProps {
  accessibilityLabel?: string;
  /** Hides the slider from screen readers. The Tab key still reaches it. */
  'aria-hidden'?: boolean | 'true' | 'false';
  value?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  testID?: string;
  style?: Style;
  class?: string;
  className?: string;
}
export declare function Slider(props: SliderProps): ReactNode;

export interface PickerProps<T extends string | number = string | number> {
  children?: Children;
  /** CSS classes. A Picker inside a Host on iOS throws with one: SwiftUI draws it. */
  class?: string;
  selectedValue?: T;
  onValueChange?: (value: T) => void;
  appearance?: 'menu' | 'wheel';
  enabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}
export interface PickerItemProps<T extends string | number = string | number> {
  label: string;
  value: T;
}
export declare function PickerItem(props: PickerItemProps): ReactNode;
export declare const Picker: {
  <T extends string | number>(props: PickerProps<T>): ReactNode;
  Item: typeof PickerItem;
};

export interface TextInputProps extends Common {
  value?: string;
  defaultValue?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  multiline?: boolean;
  rows?: number;
  maxLength?: number;
  autoCapitalize?: 'none' | 'characters' | 'words' | 'sentences';
  autoCorrect?: boolean;
  inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
  autoComplete?: string;
  onSubmitEditing?: (event: { text: string }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  accessibilityLabel?: string;
}
export declare function TextInput(props: TextInputProps): ReactNode;

export interface HeaderItem {
  id: string;
  title?: string;
  systemImage?: string;
  badge?: string | number;
  disabled?: boolean;
}
export interface HeaderProps {
  title?: string;
  subtitle?: string;
  largeTitle?: boolean;
  transparent?: boolean;
  blurEffect?: string;
  backgroundColor?: string;
  tintColor?: string;
  titleColor?: string;
  shadowVisible?: boolean;
  backTitle?: string;
  hidden?: boolean;
  leftItems?: HeaderItem[];
  rightItems?: HeaderItem[];
  onItemPress?: (id: string) => void;
}
export declare function Header(props: HeaderProps): ReactNode;

export type TabIcon =
  | keyof typeof TAB_ICONS
  | { sf?: string; sfSelected?: string; path?: string; pathSelected?: string };
export interface Tab {
  id: string;
  title?: string;
  label?: string;
  icon?: TabIcon;
  systemImage?: string;
  badge?: string | number;
  disabled?: boolean;
}
export interface TabBarProps {
  tabs: Tab[];
  selected?: string;
  onSelect?: (id: string, info: { reselect: boolean }) => void;
  tintColor?: string;
  inactiveTintColor?: string;
  backgroundColor?: string;
  labeled?: boolean;
  hidden?: boolean;
  minimizeBehavior?: 'automatic' | 'never' | 'onScrollDown' | 'onScrollUp';
}
export declare function TabBar(props: TabBarProps): ReactNode;

export declare const TAB_ICONS: Record<
  | 'home'
  | 'search'
  | 'person'
  | 'settings'
  | 'bell'
  | 'heart'
  | 'star'
  | 'list'
  | 'chart'
  | 'chat'
  | 'inbox'
  | 'grid'
  | 'box'
  | 'bag',
  [string, string, string, string]
>;
