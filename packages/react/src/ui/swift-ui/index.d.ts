import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { TextInputProps } from '../index.js';

type Component<P> = (props: P) => ReactElement;
type ColorScheme = 'dark' | 'light';
type Visibility = 'automatic' | 'visible' | 'hidden';
type Bar = 'navigationBar' | 'tabBar' | 'bottomBar' | 'automatic';
type Shape = 'circle' | 'capsule' | 'rectangle' | { roundedRectangle: number };
type Alignment =
  | 'center'
  | 'topLeading'
  | 'top'
  | 'topTrailing'
  | 'leading'
  | 'trailing'
  | 'bottomLeading'
  | 'bottom'
  | 'bottomTrailing';
type Detent = 'medium' | 'large' | { fraction: number } | { height: number };
type Selection = string | number;
type Dimension = number | 'infinity';

declare const modifierBrand: unique symbol;
export interface Modifier {
  readonly [modifierBrand]: true;
}
interface Styled {
  modifiers?: readonly Modifier[];
}
interface Container extends Styled {
  children?: ReactNode;
}
interface Box {
  class?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export const Host: Component<
  Box & { matchContents?: boolean | { horizontal?: boolean; vertical?: boolean }; colorScheme?: ColorScheme }
>;
export const VStack: Component<Container & { alignment?: 'leading' | 'center' | 'trailing'; spacing?: number }>;
export const HStack: Component<
  Container & { alignment?: 'top' | 'center' | 'bottom' | 'firstTextBaseline' | 'lastTextBaseline'; spacing?: number }
>;
export const ZStack: Component<Container & { alignment?: Alignment }>;
export const ArrangementView: Component<
  Styled & {
    children: [ReactNode, ReactNode];
    arrangement?: 'split' | 'overlay';
    axes?: 'horizontal' | 'vertical' | 'both';
  }
>;
export const Spacer: Component<Styled & { minLength?: number }>;
export const Divider: Component<Styled>;
export const Group: Component<Container>;
export const ScrollView: Component<Container & { axes?: 'vertical' | 'horizontal'; showsIndicators?: boolean }>;
export const GlassEffectContainer: Component<Container & { spacing?: number }>;
export const Text: Component<Container>;
export const Label: Component<Styled & { title: string; systemImage: string }>;
export const ContentUnavailableView: Component<Styled & { title: string; systemImage?: string; description?: string }>;
export const LabeledContent: Component<Container & { label: string }>;
export const Link: Component<Container & { destination: string; label?: string }>;
export const Image: Component<Styled & { systemName: string; size?: number; color?: string }>;
export const ProgressView: Component<Styled & { value?: number; total?: number; label?: string }>;
export const Button: Component<
  Container & { label?: string; systemImage?: string; role?: 'destructive' | 'cancel' | 'close'; onPress?: () => void }
>;
export const Toggle: Component<
  Styled & { label?: string; systemImage?: string; isOn?: boolean; onIsOnChange?: (isOn: boolean) => void }
>;
export const Slider: Component<
  Styled & {
    value?: number;
    min?: number;
    max?: number;
    step?: number;
    label?: string;
    onValueChange?: (value: number) => void;
  }
>;

interface SelectionProps<T extends Selection> extends Container {
  selection?: T;
  onSelectionChange?: (selection: T) => void;
}
/** `selection: null` is no choice. Without `selection` the picker keeps its own value. */
export declare function Picker<T extends Selection>(
  props: Omit<SelectionProps<T>, 'selection'> & { label?: string; selection?: T | null },
): ReactElement;
type FieldProps = Styled &
  Pick<TextInputProps, 'placeholder' | 'autoCapitalize' | 'autoCorrect' | 'inputMode' | 'enterKeyHint'> & {
    text?: string;
    onTextChange?: (text: string) => void;
    onSubmit?: () => void;
  };
export const TextField: Component<FieldProps & { axis?: 'horizontal' | 'vertical' }>;
export const SecureField: Component<FieldProps>;
export const MenuLabel: Component<Container>;
/**
 * With a `Menu.Label`, `label` is what a screen reader reads and nothing shows it. The build requires it then, which
 * the type cannot say.
 */
export const Menu: Component<Container & { label?: string; systemImage?: string }> & { Label: typeof MenuLabel };
export const ContextMenuTrigger: Component<Container>;
export const ContextMenuItems: Component<{ children?: ReactNode }>;
export const ContextMenuPreview: Component<Container>;
export const ContextMenu: Component<Container> & {
  Trigger: typeof ContextMenuTrigger;
  Items: typeof ContextMenuItems;
  Preview: typeof ContextMenuPreview;
};
export const Form: Component<Container>;
export const List: Component<Container>;
export const Section: Component<Container & { title?: string; footer?: string }>;
export const SwipeActions: Component<Container>;
export const SwipeActionGroup: Component<{
  edge?: 'leading' | 'trailing';
  allowsFullSwipe?: boolean;
  children?: ReactNode;
}>;
export const NavigationStack: Component<Container>;
export const ToolbarItem: Component<{
  placement?: 'topBarLeading' | 'topBarTrailing' | 'bottomBar' | 'principal' | 'navigation';
  children?: ReactNode;
}>;
export const BottomSheet: Component<
  Container & {
    isPresented?: boolean;
    fitToContents?: boolean;
    fullScreen?: boolean;
    onIsPresentedChange?: (isPresented: boolean) => void;
    onDismiss?: () => void;
  }
>;
export declare function TabView<T extends Selection>(props: SelectionProps<T>): ReactElement;
export const Tab: Component<{
  value: Selection;
  title?: string;
  systemImage?: string;
  badge?: string | number;
  children?: ReactNode;
}>;
export const BakeView: Component<Box>;

export function padding(args?: {
  all?: number;
  horizontal?: number;
  vertical?: number;
  top?: number;
  bottom?: number;
  leading?: number;
  trailing?: number;
}): Modifier;
export function frame(args: {
  width?: Dimension;
  height?: Dimension;
  minWidth?: Dimension;
  maxWidth?: Dimension;
  minHeight?: Dimension;
  maxHeight?: Dimension;
  alignment?: Alignment;
}): Modifier;
export function background(color: string, shape?: Shape): Modifier;
export function foregroundStyle(color: string): Modifier;
export function listRowBackground(color: string): Modifier;
export function font(args: {
  textStyle?:
    | 'body'
    | 'largeTitle'
    | 'title'
    | 'title2'
    | 'title3'
    | 'headline'
    | 'subheadline'
    | 'callout'
    | 'footnote'
    | 'caption'
    | 'caption2';
  family?: string;
  size?: number;
  weight?: 'ultraLight' | 'thin' | 'light' | 'regular' | 'medium' | 'semibold' | 'bold' | 'heavy' | 'black';
  design?: 'default' | 'rounded' | 'monospaced' | 'serif';
}): Modifier;
export function bold(): Modifier;
export function italic(): Modifier;
export function monospacedDigit(): Modifier;
export function tint(color: string): Modifier;
export function buttonStyle(
  style: 'automatic' | 'bordered' | 'borderedProminent' | 'borderless' | 'plain' | 'glass' | 'glassProminent',
): Modifier;
export function buttonBorderShape(shape: 'automatic' | 'capsule' | 'circle' | 'roundedRectangle'): Modifier;
export function controlSize(size: 'mini' | 'small' | 'regular' | 'large' | 'extraLarge'): Modifier;
export function glassEffect(args?: {
  glass?: { variant?: 'regular' | 'clear'; interactive?: boolean; tint?: string };
  shape?: Shape;
}): Modifier;
export function cornerRadius(radius: number): Modifier;
export function clipShape(shape: Shape): Modifier;
export function contentShape(shape: 'rectangle'): Modifier;
export function opacity(value: number): Modifier;
export function shadow(args: { color?: string; radius: number; x?: number; y?: number }): Modifier;
export function disabled(value?: boolean): Modifier;
export function pickerStyle(style: 'automatic' | 'menu' | 'segmented' | 'wheel' | 'inline' | 'palette'): Modifier;
export function toggleStyle(style: 'automatic' | 'switch' | 'button' | 'checkbox'): Modifier;
export function labelsHidden(): Modifier;
export function labelStyle(style: 'iconOnly'): Modifier;
export function accessibilityLabel(value: string): Modifier;
export function multilineTextAlignment(alignment: 'leading' | 'center' | 'trailing'): Modifier;
export function lineLimit(value: number): Modifier;
export function tag(value: Selection): Modifier;
export function presentationDetents(detents: readonly Detent[]): Modifier;
export function presentationDragIndicator(visibility: Visibility): Modifier;
export function presentationBackgroundInteraction(
  value: 'automatic' | 'enabled' | 'disabled' | { upThrough: 'medium' | 'large' },
): Modifier;
export function interactiveDismissDisabled(value?: boolean): Modifier;
export function navigationTitle(title: string): Modifier;
export function navigationBarTitleDisplayMode(mode: 'automatic' | 'large' | 'inline'): Modifier;
export function toolbarBackground(value: string, bar?: Bar): Modifier;
export function toolbarColorScheme(scheme: ColorScheme, bar?: Bar): Modifier;
export function toolbarVisibility(visibility: Visibility, bar?: Bar): Modifier;
export function environment(key: 'colorScheme', value: ColorScheme): Modifier;
export function ignoresSafeArea(edges?: 'all' | 'top' | 'bottom' | 'horizontal' | 'vertical'): Modifier;
export function listStyle(style: 'automatic' | 'plain' | 'insetGrouped' | 'grouped' | 'inset' | 'sidebar'): Modifier;
export function scrollContentBackground(visibility: Visibility): Modifier;
