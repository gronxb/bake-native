import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import type { StyleProp, TextStyle, ViewRef, ViewStyle } from '@bake-native/core';
import type { ViewProps, TextProps, ImageProps } from './index.js';
import type { ListHandle, ListRenderItem } from './list.js';

export namespace Animated {
  type EasingFunction = (t: number) => number;
  const Easing: {
    linear: EasingFunction;
    ease: EasingFunction;
    quad: EasingFunction;
    cubic: EasingFunction;
    in(fn: EasingFunction): EasingFunction;
    out(fn: EasingFunction): EasingFunction;
    inOut(fn: EasingFunction): EasingFunction;
    bezier(x1: number, y1: number, x2: number, y2: number): EasingFunction;
  };
  type Extrapolation = 'extend' | 'clamp' | 'identity';
  interface InterpolationConfig<T> {
    inputRange: readonly number[];
    outputRange: readonly T[];
    extrapolate?: Extrapolation;
    extrapolateLeft?: Extrapolation;
    extrapolateRight?: Extrapolation;
  }
  interface AnimatedInterpolation<T extends number | string> {
    __getValue(): T;
    addListener(callback: (event: { value: T }) => void): string;
    removeListener(id: string): void;
    removeAllListeners(): void;
    interpolate(config: InterpolationConfig<number>): AnimatedInterpolation<number>;
    interpolate(config: InterpolationConfig<string>): AnimatedInterpolation<string>;
  }
  const Value: { new (initial: number): Value };
  interface Value extends AnimatedInterpolation<number> {
    setValue(value: number): void;
    setOffset(offset: number): void;
    flattenOffset(): void;
    extractOffset(): void;
    stopAnimation(callback?: (value: number) => void): void;
  }
  interface CompositeAnimation {
    start(callback?: (result: { finished: boolean }) => void): void;
    stop(): void;
    reset(): void;
  }
  interface TimingAnimationConfig {
    toValue: number;
    duration?: number;
    delay?: number;
    easing?: EasingFunction;
    useNativeDriver?: boolean;
  }
  interface SpringAnimationConfig {
    toValue: number;
    stiffness?: number;
    damping?: number;
    mass?: number;
    tension?: number;
    friction?: number;
    velocity?: number;
    restDisplacementThreshold?: number;
    restSpeedThreshold?: number;
    useNativeDriver?: boolean;
  }
  function timing(value: Value, config: TimingAnimationConfig): CompositeAnimation;
  function spring(value: Value, config: SpringAnimationConfig): CompositeAnimation;
  function decay(
    value: Value,
    config: { velocity: number; deceleration?: number; useNativeDriver?: boolean },
  ): CompositeAnimation;
  function parallel(
    animations: readonly CompositeAnimation[],
    options?: { stopTogether?: boolean },
  ): CompositeAnimation;
  function sequence(animations: readonly CompositeAnimation[]): CompositeAnimation;
  function stagger(time: number, animations: readonly CompositeAnimation[]): CompositeAnimation;
  function delay(time: number): CompositeAnimation;
  function loop(
    animation: CompositeAnimation,
    options?: { iterations?: number; resetBeforeIteration?: boolean },
  ): CompositeAnimation;

  type Scalar = number | AnimatedInterpolation<number>;
  type Translation = Scalar | `${number}px` | `${number}%` | AnimatedInterpolation<string>;
  type Angle = Scalar | `${number}${'deg' | 'rad' | 'turn'}` | AnimatedInterpolation<string>;
  type TransformOperation =
    | { translateX: Translation }
    | { translateY: Translation }
    | { scale: Scalar }
    | { scaleX: Scalar }
    | { scaleY: Scalar }
    | { rotate: Angle }
    | { rotateZ: Angle };
  type AnimatedProp<T> =
    | T
    | (number extends T ? AnimatedInterpolation<number> : never)
    | (Extract<T, string> extends never ? never : AnimatedInterpolation<string>);
  type AnimatedStyle<S> = {
    [K in keyof S]: K extends 'transform' ? S[K] | readonly TransformOperation[] : AnimatedProp<S[K]>;
  };
  type AnimatedProps<P, S = ViewStyle> = {
    [K in keyof P]: K extends 'style' ? StyleProp<AnimatedStyle<S>> : AnimatedProp<P[K]>;
  } & { ref?: Ref<ViewRef> };
  function View(props: AnimatedProps<ViewProps>): ReactElement;
  function Text(props: AnimatedProps<TextProps, TextStyle>): ReactElement;
  function Image(props: AnimatedProps<ImageProps>): ReactElement;
  function createAnimatedComponent<P>(component: ComponentType<P>): ComponentType<AnimatedProps<P, TextStyle>>;
}

type Decoration = ComponentType | ReactElement | null;
interface CommonListProps<Item> {
  keyExtractor?: (item: Item, index: number) => string;
  horizontal?: boolean;
  inverted?: boolean;
  ItemSeparatorComponent?: ComponentType<{ leadingItem: Item }> | ReactElement | null;
  ListHeaderComponent?: Decoration;
  ListFooterComponent?: Decoration;
  ListEmptyComponent?: Decoration;
  estimatedItemSize?: number;
  onEndReached?: (info: { distanceFromEnd: number }) => void;
  onEndReachedThreshold?: number;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}
export type FlatListHandle = ListHandle;
export interface FlatListProps<Item> extends CommonListProps<Item> {
  ref?: Ref<FlatListHandle>;
  numColumns?: number;
  columnWrapperStyle?: ViewStyle;
  data: readonly Item[] | null;
  renderItem: ListRenderItem<Item>;
  getItemLayout?: (data: readonly Item[], index: number) => { length: number; offset: number; index: number };
}
export function FlatList<Item>(props: FlatListProps<Item>): ReactElement;

export interface SectionListHandle extends Pick<ListHandle, 'scrollToOffset'> {
  scrollToLocation(options: { sectionIndex: number; itemIndex: number; animated?: boolean }): void;
}
export type SectionListData<Item, Section = object> = Section & {
  key?: string;
  data: readonly Item[];
  keyExtractor?: CommonListProps<Item>['keyExtractor'];
  ItemSeparatorComponent?: CommonListProps<Item>['ItemSeparatorComponent'];
  renderItem?: SectionListRenderItem<Item, Section>;
};
export type SectionListRenderItem<Item, Section = object> = (info: {
  item: Item;
  index: number;
  section: SectionListData<Item, Section>;
}) => ReactNode;
export interface SectionListProps<Item, Section = object> extends CommonListProps<Item> {
  ref?: Ref<SectionListHandle>;
  sections: readonly SectionListData<Item, Section>[];
  renderItem: SectionListRenderItem<Item, Section>;
  renderSectionHeader?: (info: { section: SectionListData<Item, Section> }) => ReactNode;
  renderSectionFooter?: (info: { section: SectionListData<Item, Section> }) => ReactNode;
  SectionSeparatorComponent?:
    | ComponentType<{
        section: SectionListData<Item, Section>;
        leadingItem?: Item;
        trailingItem?: Item;
      }>
    | ReactElement
    | null;
}
export function SectionList<Item, Section = object>(props: SectionListProps<Item, Section>): ReactElement;

export type ColorSchemeName = 'light' | 'dark';
export const Appearance: {
  getColorScheme(): ColorSchemeName;
  setColorScheme(scheme: ColorSchemeName | null | 'unspecified'): void;
  addChangeListener(callback: (event: { colorScheme: ColorSchemeName }) => void): { remove(): void };
};
export function useColorScheme(): ColorSchemeName;
export type StatusBarStyle = 'default' | 'light-content' | 'dark-content';
export interface StatusBarProps {
  barStyle?: StatusBarStyle;
  hidden?: boolean;
  backgroundColor?: string;
  translucent?: boolean;
  animated?: boolean;
}
export function StatusBar(props: StatusBarProps): null;
export namespace StatusBar {
  function setBarStyle(style: StatusBarStyle, animated?: boolean): void;
  function setHidden(hidden: boolean, animation?: 'none' | 'fade' | 'slide'): void;
  function setBackgroundColor(color: string, animated?: boolean): void;
  function pushStackEntry(props: StatusBarProps): StatusBarProps;
  function popStackEntry(entry: StatusBarProps): void;
  function replaceStackEntry(entry: StatusBarProps, props: StatusBarProps): StatusBarProps;
}
