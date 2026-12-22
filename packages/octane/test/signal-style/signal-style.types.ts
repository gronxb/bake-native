import type { SignalHandle } from 'octane/signals';
import type { TextStyle, ViewStyle } from '@bake-native/core';
import type { Image, KeyboardToolbar, List, Pressable, Text, View } from '@bake-native/octane';
import type { Column } from '@bake-native/octane/ui';

type Style<C extends (props: any) => unknown> = NonNullable<Parameters<C>[0]>['style'];
declare const view$: SignalHandle<ViewStyle | null>;
declare const text$: SignalHandle<TextStyle>;
declare const css$: SignalHandle<{ width: string; opacity: number }>;
declare const number$: SignalHandle<number>;
declare const string$: SignalHandle<string>;

// A whole style, one property, and both inside an array.
export const views: Style<typeof View>[] = [
  view$,
  css$,
  [{ width: 1 }, view$, [view$], false],
  { opacity: number$, '--x': number$ },
  [{ opacity: number$, '--x': string$, paddingHorizontal: number$ }],
];
export const texts: Style<typeof Text>[] = [text$, [text$, { color: string$, fontSize: number$ }]];
export const image: Style<typeof Image> = [view$];
export const list: Style<typeof List> = [view$, { flex: number$ }];
export const pressable: Style<typeof Pressable> = () => [view$];

// @ts-expect-error A signal in an array holds a style.
export const number: Style<typeof View> = [number$];
// @ts-expect-error The signal of a property holds a value of that property.
export const value: Style<typeof View> = [{ opacity: string$ }];
// @ts-expect-error An unknown property in an array.
export const unknown: Style<typeof View> = [{ bogus: 1 }];
// @ts-expect-error The ui components take no signal in style.
export const column: Style<typeof Column> = view$;
// @ts-expect-error The keyboard toolbar takes no signal in style.
export const toolbar: Style<typeof KeyboardToolbar> = { height: number$ };
